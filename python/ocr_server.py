"""
EasyOCR HTTP 服务 — 搜题截图文字识别
预处理流水线：autocrop → 加边距 → 多级放大(2-8x) → 锐化 → 多结果择优 + 去重
"""
from flask import Flask, request, jsonify
from PIL import Image, ImageFilter
import easyocr
import numpy as np
import base64
import io
import threading
import time
import difflib
import unicodedata

app = Flask(__name__)
_reader = None


_reader = None

def get_reader():
    global _reader
    if _reader is None:
        _reader = easyocr.Reader(['ch_sim', 'en'], gpu=False)
    return _reader


def autocrop(image, bg_threshold=240):
    """裁去留白区域：非白色像素的行/列范围 + 5px 余量"""
    gray = image.convert('L')
    arr = np.array(gray)
    rows = np.where(arr < bg_threshold)[0]
    cols = np.where(arr < bg_threshold)[1]
    if len(rows) == 0 or len(cols) == 0:
        return image
    top = max(0, rows[0] - 5)
    left = max(0, cols[0] - 5)
    bottom = min(image.height, rows[-1] + 6)
    right = min(image.width, cols[-1] + 6)
    return image.crop((left, top, right, bottom))


def normalize_text(t):
    """标准化文本：小写 + 去空格 + 去换行"""
    return t.lower().replace(' ', '').replace('\n', '')


def dedup(texts_with_conf):
    """
    去重策略：
    1. 标准化后相同 → 保留置信度更高的
    2. 包含关系 → 保留置信度更高的
    3. 编辑距离 > 80% → 保留置信度更高的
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


def box_to_block(box, text, confidence, scale, pad):
    points = np.asarray(box, dtype=float)
    xs = points[:, 0] / scale - pad
    ys = points[:, 1] / scale - pad
    left, top = float(xs.min()), float(ys.min())
    return {
        'text': text,
        'confidence': round(float(confidence), 2),
        'left': round(left, 2),
        'top': round(top, 2),
        'width': round(float(xs.max() - left), 2),
        'height': round(float(ys.max() - top), 2),
    }


def compact_text(text):
    return ''.join(char for char in text.lower() if not char.isspace())


def content_without_punctuation(text):
    return ''.join(
        char for char in compact_text(text)
        if not unicodedata.category(char).startswith('P')
    )


def punctuation_count(text):
    return sum(unicodedata.category(char).startswith('P') for char in text)


def overlap_ratio(first, second):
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
    """Do not let a punctuation-free variant overwrite recognized punctuation."""
    first_base = content_without_punctuation(first['text'])
    second_base = content_without_punctuation(second['text'])
    if first_base == second_base:
        first_punctuation = punctuation_count(first['text'])
        second_punctuation = punctuation_count(second['text'])
        if first_punctuation != second_punctuation:
            return first if first_punctuation > second_punctuation else second
    return first if first['confidence'] >= second['confidence'] else second


def dedup_blocks(blocks):
    """Only deduplicate variants from the same layout region, never by fuzzy text."""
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
    try:
        data = request.get_json()
        image_b64 = data.get('image', '')
        if not image_b64:
            return jsonify({'text': '', 'blocks': [], 'error': 'no image data'})

        image_bytes = base64.b64decode(image_b64)
        image = Image.open(io.BytesIO(image_bytes)).convert('RGB')

        # Step 1: autocrop 去掉大片留白
        cropped = autocrop(image)
        w, h = cropped.size

        # Step 2: 加内边距，防止文字贴边
        pad = max(10, min(w, h) // 8)
        padded = Image.new('RGB', (w + pad * 2, h + pad * 2), 'white')
        padded.paste(cropped, (pad, pad))

        # Step 3: OCR — 6x/8x 放大 + 锐化。低倍数产生噪音，不加 en only 避免干扰中文
        raw_blocks = []
        reader = get_reader()

        for scale in [6, 8]:
            sw, sh = padded.width * scale, padded.height * scale
            if sw > 1600 or sh > 1600:
                continue
            up = padded.resize((sw, sh), Image.LANCZOS)
            sharp = up.filter(ImageFilter.SHARPEN)

            for item in reader.readtext(np.array(sharp)):
                text = item[1].strip()
                conf = item[2]
                if text:
                    raw_blocks.append(box_to_block(item[0], text, conf, scale, pad))

        # Step 4: 去重
        final = dedup_blocks(raw_blocks)

        # 输出日志
        print(
            f'[OCR] size={w}x{h} scales={len([s for s in [2,3,4,6,8] if padded.width*s<=1600])} '
            f'raw={len(raw_blocks)} final={len(final)}',
            flush=True,
        )
        for block in final[:5]:
            print(f'[OCR]   [{block["confidence"]:.2f}] {block["text"][:80]}', flush=True)

        return jsonify({
            'text': '\n'.join(block['text'] for block in final),
            'blocks': final,
        })
    except Exception as e:
        import traceback
        traceback.print_exc()
        return jsonify({'text': '', 'blocks': [], 'error': str(e)})


@app.route('/health', methods=['GET'])
def health():
    return jsonify({'status': 'ok'})


if __name__ == '__main__':
    print('Loading EasyOCR models...', flush=True)
    get_reader()
    print('EasyOCR ready', flush=True)
    app.run(host='127.0.0.1', port=5001)
