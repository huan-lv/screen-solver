"""
PaddleOCR HTTP 服务 (Python 3.11, Tier 2 本地高精度引擎)
端口 5002 — 与 EasyOCR (5001) 独立运行
"""
from flask import Flask, request, jsonify
from paddleocr import PaddleOCR
import cv2, numpy as np, base64, io, threading, time

app = Flask(__name__)
_ocr = None

def get_ocr():
    global _ocr
    if _ocr is None:
        # lang='ch' = 中文 + 英文混合（不同于 easyocr 的 ['ch_sim', 'en']）
        _ocr = PaddleOCR(lang='ch')
    return _ocr


@app.route('/ocr', methods=['POST'])
def ocr_endpoint():
    try:
        data = request.get_json()
        image_b64 = data.get('image', '')
        if not image_b64:
            return jsonify({'text': '', 'error': 'no image data'})

        image_bytes = base64.b64decode(image_b64)
        nparr = np.frombuffer(image_bytes, np.uint8)
        img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)

        result = get_ocr().predict(img)

        texts = []
        for item in result:
            text = item.get('rec_text', '').strip()
            score = item.get('rec_score', 0)
            if text and score > 0.3:
                texts.append({'text': text, 'confidence': round(float(score), 2)})

        text_output = '\n'.join(t['text'] for t in texts)
        print(f'[PaddleOCR] found {len(texts)} lines', flush=True)
        for t in texts[:5]:
            print(f'[PaddleOCR]   [{t["confidence"]:.2f}] {t["text"][:80]}', flush=True)

        return jsonify({'text': text_output, 'details': texts})
    except Exception as e:
        import traceback
        traceback.print_exc()
        return jsonify({'text': '', 'error': str(e)})


@app.route('/health', methods=['GET'])
def health():
    return jsonify({'status': 'ok'})


if __name__ == '__main__':
    print('Loading PaddleOCR models...', flush=True)
    get_ocr()
    print('PaddleOCR ready', flush=True)
    app.run(host='127.0.0.1', port=5002)
