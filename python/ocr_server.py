"""
EasyOCR HTTP 服务 — 搜题截图文字识别
预处理流水线：autocrop → 加边距 → 多级放大(2-8x) → 锐化 → 多结果择优 + 去重
"""
from flask import Flask, request, jsonify
from PIL import Image, ImageFilter
import easyocr
import numpy as np
import base64
import binascii
import io
import threading
import time
import difflib
import unicodedata
import os
import hmac

app = Flask(__name__)
app.config['MAX_CONTENT_LENGTH'] = 50 * 1024 * 1024
MAX_INPUT_PIXELS = 40_000_000
Image.MAX_IMAGE_PIXELS = MAX_INPUT_PIXELS
_reader = None
_ocr_lock = threading.Lock()
MAX_OCR_EDGE = 1600
MAX_OCR_PIXELS = MAX_OCR_EDGE * MAX_OCR_EDGE
MAX_OCR_BLOCKS = 20_000
MAX_DEDUP_BLOCKS = 4_000
try:
    OCR_PORT = int(os.environ.get('SCREEN_SOLVER_EASY_OCR_PORT', '5001'))
    if not 1024 <= OCR_PORT <= 65535:
        raise ValueError
except (TypeError, ValueError):
    OCR_PORT = 5001
OCR_TOKEN = os.environ.get('SCREEN_SOLVER_OCR_TOKEN', '')


def is_authorized_request():
    """校验主进程为本次 OCR 子进程生成的回环鉴权 token。"""
    provided = request.headers.get('X-Screen-Solver-Token', '')
    return bool(OCR_TOKEN) and bool(provided) and hmac.compare_digest(provided, OCR_TOKEN)


def unauthorized_response():
    """返回统一的未授权响应，不泄露本地 OCR 服务的内部信息。"""
    return jsonify({'text': '', 'blocks': [], 'error': 'unauthorized'}), 403


def get_reader():
    """按需创建 EasyOCR Reader，后续请求复用已加载的模型。"""
    global _reader
    if _reader is None:
        _reader = easyocr.Reader(['ch_sim', 'en'], gpu=False)
    return _reader


def autocrop(image, bg_threshold=240):
    """裁去留白区域：非白色像素的行/列范围 + 5px 余量"""
    gray = image.convert('L')
    arr = np.array(gray)
    # np.where(arr < threshold) 会为每个像素生成坐标数组，40 MP 截图可能
    # 瞬间占用数百 MB。布尔 mask 加按轴归约可以得到相同边界，同时降低峰值内存。
    mask = arr < bg_threshold
    rows = np.flatnonzero(mask.any(axis=1))
    cols = np.flatnonzero(mask.any(axis=0))
    del mask
    if len(rows) == 0 or len(cols) == 0:
        return image
    top = max(0, rows[0] - 5)
    left = max(0, cols[0] - 5)
    bottom = min(image.height, rows[-1] + 6)
    right = min(image.width, cols[-1] + 6)
    del arr, gray, rows, cols
    return image.crop((left, top, right, bottom))


def normalize_text(t):
    """标准化文本：转小写、去空格和去换行，用于近似结果比较。"""
    return t.lower().replace(' ', '').replace('\n', '')


def dedup(texts_with_conf):
    """
    对多次放大识别出的纯文本结果去重。

    1. 标准化后相同：保留置信度更高的结果；
    2. 存在包含关系：保留置信度更高的结果；
    3. 编辑相似度超过 80%：保留置信度更高的结果。
    """
    deduped = {}
    for text, conf in texts_with_conf:
        norm = normalize_text(text)
        if not norm:
            continue
        merged = False
        for exist_norm in list(deduped.keys()):
            if (norm == exist_norm or norm in exist_norm or
                    exist_norm in norm):
                if conf > deduped[exist_norm][1]:
                    deduped[exist_norm] = (text, conf)
                merged = True
                break
            ratio = difflib.SequenceMatcher(None, norm, exist_norm).ratio()
            if ratio > 0.8:
                if conf > deduped[exist_norm][1]:
                    deduped[exist_norm] = (text, conf)
                merged = True
                break
        if not merged:
            deduped[norm] = (text, conf)
    return sorted(deduped.values(), key=lambda x: x[1], reverse=True)


def box_to_block(box, text, confidence, scale_x, scale_y, pad):
    """把放大图上的识别框映射回裁剪前图片的坐标。"""
    points = np.asarray(box, dtype=float)
    xs = points[:, 0] / scale_x - pad
    ys = points[:, 1] / scale_y - pad
    left, top = float(xs.min()), float(ys.min())
    return {
        'text': text,
        'confidence': round(float(confidence), 2),
        'left': round(left, 2),
        'top': round(top, 2),
        'width': round(float(xs.max() - left), 2),
        'height': round(float(ys.max() - top), 2),
    }


def scaled_size(width, height, scale):
    """计算整数缩放尺寸，并确保宽高不会因为取整变成 0。"""
    return max(1, int(width * scale)), max(1, int(height * scale))


def is_valid_ocr_size(width, height):
    return (
        width <= MAX_OCR_EDGE
        and height <= MAX_OCR_EDGE
        and width * height <= MAX_OCR_PIXELS
    )


def get_ocr_variants(width, height):
    """优先保留 6x/8x 放大，否则按像素预算生成一次等比缩放方案。"""
    variants = []
    for scale in (6, 8):
        scaled_width, scaled_height = scaled_size(width, height, scale)
        if is_valid_ocr_size(scaled_width, scaled_height):
            variants.append((
                scaled_width,
                scaled_height,
                scaled_width / width,
                scaled_height / height,
            ))

    if variants:
        return variants

    # 大选区如果同时跳过 6x/8x，会直接得到空 OCR 结果。这里把加边距后的
    # 原图等比缩进同一边长/像素预算，保证每个合法输入至少识别一次。
    fit_scale = min(
        MAX_OCR_EDGE / width,
        MAX_OCR_EDGE / height,
        (MAX_OCR_PIXELS / (width * height)) ** 0.5,
    )
    scaled_width, scaled_height = scaled_size(width, height, fit_scale)
    return [(
        scaled_width,
        scaled_height,
        scaled_width / width,
        scaled_height / height,
    )]


def compact_text(text):
    """去除所有空白并转小写，用于布局区域内的文本比较。"""
    return ''.join(char for char in text.lower() if not char.isspace())


def content_without_punctuation(text):
    """去除标点后的文本，用于判断两个识别结果是否只差标点。"""
    return ''.join(
        char for char in compact_text(text)
        if not unicodedata.category(char).startswith('P')
    )


def punctuation_count(text):
    """统计文本中的 Unicode 标点数量。"""
    return sum(unicodedata.category(char).startswith('P') for char in text)


def overlap_ratio(first, second):
    """计算两个识别框的 IoU，判断它们是否来自同一视觉区域。"""
    left = max(first['left'], second['left'])
    top = max(first['top'], second['top'])
    right = min(first['left'] + first['width'], second['left'] + second['width'])
    bottom = min(first['top'] + first['height'], second['top'] + second['height'])
    intersection = max(0, right - left) * max(0, bottom - top)
    if intersection == 0:
        return 0
    first_area = first['width'] * first['height']
    second_area = second['width'] * second['height']
    return intersection / max(1, first_area + second_area - intersection)


def preferred_block(first, second):
    """相同区域下优先保留标点更多的结果，再比较置信度。"""
    first_base = content_without_punctuation(first['text'])
    second_base = content_without_punctuation(second['text'])
    if first_base == second_base:
        first_punctuation = punctuation_count(first['text'])
        second_punctuation = punctuation_count(second['text'])
        if first_punctuation != second_punctuation:
            return first if first_punctuation > second_punctuation else second
    return first if first['confidence'] >= second['confidence'] else second


def dedup_blocks(blocks):
    """只合并同一版面区域的重复结果，不按模糊文本跨区域合并。"""
    # 正常 OCR 结果很少，但异常/密集输出会让下面的两两比较变成 O(n²)。
    # 超过上限时保留阅读顺序并截断，避免本地 OCR 服务无界占用 CPU。
    if len(blocks) > MAX_DEDUP_BLOCKS:
        return sorted(
            blocks,
            key=lambda block: (block['top'], block['left']),
        )[:MAX_OCR_BLOCKS]

    deduped = []
    for candidate in blocks:
        for index, existing in enumerate(deduped):
            if overlap_ratio(candidate, existing) < 0.55:
                continue
            if (
                compact_text(candidate['text']) == compact_text(existing['text'])
                or content_without_punctuation(candidate['text'])
                == content_without_punctuation(existing['text'])
            ):
                deduped[index] = preferred_block(existing, candidate)
                break
        else:
            deduped.append(candidate)
    return sorted(deduped, key=lambda block: (block['top'], block['left']))


@app.route('/ocr', methods=['POST'])
def ocr_endpoint():
    """接收 Base64 图片，完成预处理、EasyOCR 识别、去重并返回统一结构。"""
    if not is_authorized_request():
        return unauthorized_response()
    try:
        data = request.get_json(silent=True)
        image_b64 = data.get('image', '') if isinstance(data, dict) else ''
        if not isinstance(image_b64, str) or not image_b64:
            return jsonify({'text': '', 'blocks': [], 'error': 'no image data'}), 400
        if len(image_b64) > 50_000_000:
            return jsonify({'text': '', 'blocks': [], 'error': 'image data is too large'}), 413

        try:
            image_bytes = base64.b64decode(image_b64, validate=True)
        except (binascii.Error, ValueError):
            return jsonify({'text': '', 'blocks': [], 'error': 'invalid image data'}), 400
        try:
            # 先读取图片头，不立即解码像素。高度压缩的大图如果直接 convert，
            # 可能在尺寸检查前就分配几十甚至几百 MB 内存。
            with Image.open(io.BytesIO(image_bytes)) as opened:
                width, height = opened.size
                if width * height > MAX_INPUT_PIXELS:
                    return jsonify({'text': '', 'blocks': [], 'error': 'image is too large'}), 413
                image = opened.convert('RGB')
        except Exception:
            return jsonify({'text': '', 'blocks': [], 'error': 'invalid image'}), 400
        # 图片已经解码后不再需要压缩字节串，先释放它，再分配灰度图、裁白和
        # OCR 缩放所需的缓冲区，降低峰值内存。
        del image_bytes

        # 第一步：裁掉大片留白，减少 OCR 需要处理的无效区域。
        cropped = autocrop(image)
        del image
        w, h = cropped.size

        # 第二步：增加内边距，防止文字紧贴边缘影响检测。
        pad = max(10, min(w, h) // 8)
        padded = Image.new('RGB', (w + pad * 2, h + pad * 2), 'white')
        padded.paste(cropped, (pad, pad))
        del cropped

        # 第三步：优先 6x/8x 放大；大选区改为等比缩小至固定预算，不能因为
        # 两个高倍率都超限而跳过整张图。
        raw_blocks = []
        variants = get_ocr_variants(padded.width, padded.height)

        # Flask 开发服务器默认可能并发处理请求。EasyOCR Reader 及其 torch
        # 模型不保证可重入，因此串行化推理，但不影响另一个线程处理 /health。
        with _ocr_lock:
            reader = get_reader()
            for sw, sh, scale_x, scale_y in variants:
                up = padded.resize((sw, sh), Image.LANCZOS)
                sharp = up.filter(ImageFilter.SHARPEN)
                recognized = reader.readtext(np.array(sharp))

                for item in recognized:
                    if len(raw_blocks) >= MAX_OCR_BLOCKS:
                        break
                    text = item[1].strip()
                    conf = item[2]
                    if text:
                        raw_blocks.append(
                            box_to_block(
                                item[0], text, conf, scale_x, scale_y, pad,
                            ),
                        )
                del recognized
                if len(raw_blocks) >= MAX_OCR_BLOCKS:
                    break
                del up, sharp
        del padded

        # 第四步：合并不同放大倍率产生的重复识别框。
        final = dedup_blocks(raw_blocks)

        # 输出日志
        print(
            f'[OCR] size={w}x{h} inputs={[f"{sw}x{sh}" for sw, sh, _, _ in variants]} '
            f'raw={len(raw_blocks)} final={len(final)}',
            flush=True,
        )
        # 不把识别出的屏幕文字写入进程日志；截图可能包含密码等隐私。
        # 只保留上面的尺寸、数量等聚合诊断信息。

        return jsonify({
            'text': '\n'.join(block['text'] for block in final),
            'blocks': final,
        })
    except Exception as e:
        if os.environ.get('SCREEN_SOLVER_OCR_DEBUG') == '1':
            import traceback
            traceback.print_exc()
        else:
            print(f'[OCR] request failed: {type(e).__name__}', flush=True)
        return jsonify({
            'text': '',
            'blocks': [],
            'error': f'{type(e).__name__}: {str(e)[:2000]}',
        }), 500


@app.route('/health', methods=['GET'])
def health():
    """提供本地服务健康检查，和 OCR 接口使用同一鉴权方式。"""
    if not is_authorized_request():
        return unauthorized_response()
    return jsonify({'status': 'ok'})


if __name__ == '__main__':
    print('Loading EasyOCR models...', flush=True)
    get_reader()
    print('EasyOCR ready', flush=True)
    app.run(host='127.0.0.1', port=OCR_PORT)
