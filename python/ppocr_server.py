"""
PaddleOCR HTTP 服务 (Python 3.11, Tier 2 本地高精度引擎)
端口 5002 — 与 EasyOCR (5001) 独立运行
"""
from flask import Flask, request, jsonify
from paddleocr import PaddleOCR
from PIL import Image
import cv2, numpy as np, base64, binascii, io, threading, time, json, os, hmac

app = Flask(__name__)
app.config['MAX_CONTENT_LENGTH'] = 50 * 1024 * 1024
_ocr = None
_ocr_lock = threading.Lock()
MAX_OCR_BLOCKS = 20_000
MAX_INPUT_PIXELS = 40_000_000
# 在 OpenCV 解码像素前先读取压缩图片尺寸。这样可以在分配完整 RGB 缓冲区前
# 拒绝解压炸弹式的大图，与 EasyOCR 服务保持同样的输入防护。
Image.MAX_IMAGE_PIXELS = MAX_INPUT_PIXELS
try:
    OCR_PORT = int(os.environ.get('SCREEN_SOLVER_PADDLE_OCR_PORT', '5002'))
    if not 1024 <= OCR_PORT <= 65535:
        raise ValueError
except (TypeError, ValueError):
    OCR_PORT = 5002
OCR_TOKEN = os.environ.get('SCREEN_SOLVER_OCR_TOKEN', '')


def is_authorized_request():
    """校验主进程为本次 PaddleOCR 子进程生成的回环鉴权 token。"""
    provided = request.headers.get('X-Screen-Solver-Token', '')
    return bool(OCR_TOKEN) and bool(provided) and hmac.compare_digest(provided, OCR_TOKEN)


def unauthorized_response():
    """返回统一的未授权响应，不泄露本地 OCR 服务内部信息。"""
    return jsonify({'text': '', 'blocks': [], 'error': 'unauthorized'}), 403


def get_ocr():
    """按需创建 PaddleOCR 实例，后续请求复用已经加载的模型。"""
    global _ocr
    if _ocr is None:
        # lang='ch' = 中文 + 英文混合（不同于 easyocr 的 ['ch_sim', 'en']）
        _ocr = PaddleOCR(lang='ch')
    return _ocr


def result_mapping(item):
    """把 PaddleOCR 新旧版本的结果对象转换成普通字典。"""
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
    """将检测多边形转换为统一的矩形包围盒。"""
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
    """校验单条识别结果并追加到统一 block 列表，同时限制总数量。"""
    if len(blocks) >= MAX_OCR_BLOCKS:
        return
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
    """把 numpy 数组或列表式结果转换为可遍历的 Python 序列。"""
    if hasattr(value, 'tolist'):
        value = value.tolist()
    return value if isinstance(value, (list, tuple)) else []


def extract_blocks(result):
    """解析 PaddleOCR 3.x predict() 返回的批量结果结构。"""
    blocks = []
    if isinstance(result, dict):
        result = [result]
    for item in result:
        if len(blocks) >= MAX_OCR_BLOCKS:
            break
        payload = result_mapping(item)
        texts = as_sequence(payload.get('rec_texts'))
        if texts:
            scores = as_sequence(payload.get('rec_scores'))
            polygons = as_sequence(
                payload.get('rec_polys', payload.get('dt_polys')),
            )
            for index, text in enumerate(texts):
                if len(blocks) >= MAX_OCR_BLOCKS:
                    break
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


def legacy_line_parts(item):
    """读取 PaddleOCR 2.x 风格的 (polygon, text, score) 单行结果。"""
    if not isinstance(item, (list, tuple)) or len(item) < 2:
        return None
    polygon, recognized = item[0], item[1]
    if (
        not isinstance(recognized, (list, tuple))
        or len(recognized) < 2
        or not isinstance(recognized[0], str)
    ):
        return None
    return polygon, recognized[0], recognized[1]


def extract_legacy_blocks(result):
    """解析经典 PaddleOCR.ocr 返回的嵌套列表结构。"""
    blocks = []
    for page_or_line in as_sequence(result):
        if len(blocks) >= MAX_OCR_BLOCKS:
            break
        line = legacy_line_parts(page_or_line)
        if line:
            polygon, text, score = line
            append_block(blocks, text, score, polygon)
            continue
        for item in as_sequence(page_or_line):
            if len(blocks) >= MAX_OCR_BLOCKS:
                break
            line = legacy_line_parts(item)
            if line:
                polygon, text, score = line
                append_block(blocks, text, score, polygon)
    return blocks


def recognize_with_paddle(image):
    """优先使用 PaddleOCR 3.x predict()，不支持时回退到旧版 ocr()。"""
    # Paddle 的检测器和识别器共享可变模型状态，Flask 并发线程下不保证安全，
    # 因此把模型调用放入锁中。
    with _ocr_lock:
        engine = get_ocr()
        predict = getattr(engine, 'predict', None)
        if callable(predict):
            return extract_blocks(predict(image))

        legacy_ocr = getattr(engine, 'ocr', None)
        if callable(legacy_ocr):
            return extract_legacy_blocks(legacy_ocr(image, cls=True))

        raise RuntimeError('当前 PaddleOCR 运行时未提供 predict 或 ocr 接口')


@app.route('/ocr', methods=['POST'])
def ocr_endpoint():
    """接收 Base64 图片，调用 PaddleOCR 并返回统一文本块结构。"""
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
            # Image.open 这里只读取容器头，保持懒加载，不要在这里调用 load()。
            # 这样可以在 cv2.imdecode 分配几十或几百 MB 之前拒绝超大压缩图片。
            with Image.open(io.BytesIO(image_bytes)) as opened:
                width, height = opened.size
                if width * height > MAX_INPUT_PIXELS:
                    return jsonify({'text': '', 'blocks': [], 'error': 'image is too large'}), 413
        except Exception:
            return jsonify({'text': '', 'blocks': [], 'error': 'invalid image'}), 400

        nparr = np.frombuffer(image_bytes, np.uint8)
        img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
        del nparr, image_bytes
        if img is None:
            return jsonify({'text': '', 'blocks': [], 'error': 'invalid image'}), 400
        if img.shape[0] * img.shape[1] > MAX_INPUT_PIXELS:
            return jsonify({'text': '', 'blocks': [], 'error': 'image is too large'}), 413

        blocks = recognize_with_paddle(img)
        del img

        text_output = '\n'.join(block['text'] for block in blocks)
        print(f'[PaddleOCR] found {len(blocks)} lines', flush=True)
        # 不把识别出的屏幕文字写入进程日志；截图可能包含密码等隐私。
        # 只记录识别行数。

        return jsonify({'text': text_output, 'blocks': blocks})
    except Exception as e:
        if os.environ.get('SCREEN_SOLVER_OCR_DEBUG') == '1':
            import traceback
            traceback.print_exc()
        else:
            print(f'[PaddleOCR] request failed: {type(e).__name__}', flush=True)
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
    print('Loading PaddleOCR models...', flush=True)
    get_ocr()
    print('PaddleOCR ready', flush=True)
    app.run(host='127.0.0.1', port=OCR_PORT)
