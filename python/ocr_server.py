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


@app.route('/ocr', methods=['POST'])
def ocr_endpoint():
    try:
        data = request.get_json()
        image_b64 = data.get('image', '')
        if not image_b64:
            return jsonify({'text': '', 'error': 'no image data'})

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
        all_results = {}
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
                if text and conf > 0.3:
                    key = normalize_text(text)
                    if key not in all_results or conf > all_results[key][1]:
                        all_results[key] = (text, conf)

        # Step 4: 去重
        raw = [(t, c) for t, c in all_results.values()]
        final = dedup(raw)

        # 输出日志
        print(
            f'[OCR] size={w}x{h} scales={len([s for s in [2,3,4,6,8] if padded.width*s<=1600])} '
            f'raw={len(raw)} final={len(final)}',
            flush=True,
        )
        for text, conf in final[:5]:
            print(f'[OCR]   [{conf:.2f}] {text[:80]}', flush=True)

        return jsonify({
            'text': '\n'.join(t for t, _ in final),
            'details': [{'text': t, 'confidence': round(c, 2)} for t, c in final],
        })
    except Exception as e:
        import traceback
        traceback.print_exc()
        return jsonify({'text': '', 'error': str(e)})


@app.route('/health', methods=['GET'])
def health():
    return jsonify({'status': 'ok'})


if __name__ == '__main__':
    print('Loading EasyOCR models...', flush=True)
    get_reader()
    print('PaddleOCR ready', flush=True)
    app.run(host='127.0.0.1', port=5001)
