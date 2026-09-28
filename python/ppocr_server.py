"""
PaddleOCR HTTP 服务 (Python 3.11, Tier 2 本地高精度引擎)
端口 5002 — 与 EasyOCR (5001) 独立运行
"""
from flask import Flask, request, jsonify
from paddleocr import PaddleOCR
import cv2, numpy as np, base64, io, threading, time, json

app = Flask(__name__)
_ocr = None

def get_ocr():
    global _ocr
    if _ocr is None:
        # lang='ch' = 中文 + 英文混合（不同于 easyocr 的 ['ch_sim', 'en']）
        _ocr = PaddleOCR(lang='ch')
    return _ocr


def result_mapping(item):
    if isinstance(item, dict):
        return item
    raw = getattr(item, 'json', None)
    if callable(raw):
        raw = raw()
    if isinstance(raw, str):
        try:
            return json.loads(raw)
        except json.JSONDecodeError:
            return {}
    return raw if isinstance(raw, dict) else {}


def polygon_bounds(polygon):
    if polygon is None:
        return {}
    points = np.asarray(polygon, dtype=float)
    if points.ndim != 2 or points.shape[0] == 0 or points.shape[1] < 2:
        return {}
    left, top = float(points[:, 0].min()), float(points[:, 1].min())
    return {
        'left': round(left, 2),
        'top': round(top, 2),
        'width': round(float(points[:, 0].max() - left), 2),
        'height': round(float(points[:, 1].max() - top), 2),
    }


def append_block(blocks, text, score, polygon=None):
    if not isinstance(text, str) or not text.strip():
        return
    try:
        confidence = float(score)
    except (TypeError, ValueError):
        confidence = 0.0
    blocks.append({
        'text': text.strip(),
        'confidence': round(confidence, 2),
        **polygon_bounds(polygon),
    })


def as_sequence(value):
    if hasattr(value, 'tolist'):
        value = value.tolist()
    return value if isinstance(value, (list, tuple)) else []


def extract_blocks(result):
    blocks = []
    for item in result:
        payload = result_mapping(item)
        texts = as_sequence(payload.get('rec_texts'))
        if texts:
            scores = as_sequence(payload.get('rec_scores'))
            polygons = as_sequence(
                payload.get('rec_polys', payload.get('dt_polys')),
            )
            for index, text in enumerate(texts):
                score = scores[index] if index < len(scores) else 0
                polygon = polygons[index] if index < len(polygons) else None
                append_block(blocks, text, score, polygon)
            continue

        append_block(
            blocks,
            payload.get('rec_text', payload.get('text', '')),
            payload.get('rec_score', payload.get('score', 0)),
            payload.get('rec_poly', payload.get('poly', payload.get('dt_poly'))),
        )
    return blocks


@app.route('/ocr', methods=['POST'])
def ocr_endpoint():
    try:
        data = request.get_json()
        image_b64 = data.get('image', '')
        if not image_b64:
            return jsonify({'text': '', 'blocks': [], 'error': 'no image data'})

        image_bytes = base64.b64decode(image_b64)
        nparr = np.frombuffer(image_bytes, np.uint8)
        img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)

        result = get_ocr().predict(img)

        blocks = extract_blocks(result)

        text_output = '\n'.join(block['text'] for block in blocks)
        print(f'[PaddleOCR] found {len(blocks)} lines', flush=True)
        for block in blocks[:5]:
            print(f'[PaddleOCR]   [{block["confidence"]:.2f}] {block["text"][:80]}', flush=True)

        return jsonify({'text': text_output, 'blocks': blocks})
    except Exception as e:
        import traceback
        traceback.print_exc()
        return jsonify({'text': '', 'blocks': [], 'error': str(e)})


@app.route('/health', methods=['GET'])
def health():
    return jsonify({'status': 'ok'})


if __name__ == '__main__':
    print('Loading PaddleOCR models...', flush=True)
    get_ocr()
    print('PaddleOCR ready', flush=True)
    app.run(host='127.0.0.1', port=5002)
