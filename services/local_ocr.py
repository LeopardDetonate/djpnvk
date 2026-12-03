"""本机文字识别（RapidOCR，PaddleOCR 模型的 ONNX 版）。

原来走百度云 OCR：每张图一次付费调用、要两把密钥、单证图片要传出本机。
换成本机推理后不联网、不计费，模型随 rapidocr_onnxruntime 的安装包一起装好。
"""
import threading
import unicodedata

import fitz  # PyMuPDF

_engine = None
_engine_lock = threading.Lock()
# RapidOCR 对象内部有可变状态，Flask 多线程下并发调用不保证安全；
# 单证识别一次一两秒，串行即可
_run_lock = threading.Lock()

# 置信度低于这个的框丢掉。印章、底纹、表格线常被认成零星的乱码，分数都很低
MIN_SCORE = 0.5


class OCRUnavailable(RuntimeError):
    pass


def ocr_available():
    try:
        import rapidocr_onnxruntime  # noqa: F401
    except Exception:
        return False
    return True


def _get_engine():
    global _engine
    if _engine is None:
        with _engine_lock:
            if _engine is None:
                try:
                    from rapidocr_onnxruntime import RapidOCR
                except Exception as e:
                    raise OCRUnavailable(
                        "本机文字识别组件没有装好，图片和扫描件暂时无法识别。"
                        "请在项目目录执行：pip install -r requirements.txt"
                    ) from e
                _engine = RapidOCR()
    return _engine


def _width(text):
    """显示宽度：中文等全角字符占两格，与等宽排版一致，栏位上下才对得齐。"""
    return sum(2 if unicodedata.east_asian_width(ch) in ("W", "F") else 1 for ch in text)


def _char_unit(boxes):
    """一格（半角字符）多宽，取各框的中位数。"""
    ws = sorted((b["right"] - b["left"]) / float(_width(b["text"]))
                for b in boxes if _width(b["text"]) >= 2)
    return ws[len(ws) // 2] if ws else 10.0


def _merge_lines(items):
    """识别框 → 按行拼好的文字。

    RapidOCR 一个框一段字，单证上「Invoice No.:」和「INV-2026-001」常是两个框。
    直接逐框换行，标签和值会分到两行，后面的字段抽取和 AI 审核都对不上号。
    所以按纵向位置把同一行的框归到一起，行内从左到右拼。
    """
    boxes = []
    for box, text, score in items:
        text = (text or "").strip()
        if not text or float(score) < MIN_SCORE:
            continue
        ys = [p[1] for p in box]
        xs = [p[0] for p in box]
        boxes.append({
            "top": min(ys), "bottom": max(ys),
            "left": min(xs), "right": max(xs),
            "text": text,
        })
    boxes.sort(key=lambda b: (b["top"] + b["bottom"]) / 2)

    lines = []  # 每行：{"top", "bottom", "boxes"}
    for b in boxes:
        h = b["bottom"] - b["top"]
        placed = False
        # 只和最近几行比：同一行的框纵向中心相近，排序后必然挨在一起
        for line in lines[-3:]:
            overlap = min(line["bottom"], b["bottom"]) - max(line["top"], b["top"])
            lh = line["bottom"] - line["top"]
            if overlap > 0.5 * min(h, lh):
                line["boxes"].append(b)
                line["top"] = min(line["top"], b["top"])
                line["bottom"] = max(line["bottom"], b["bottom"])
                placed = True
                break
        if not placed:
            lines.append({"top": b["top"], "bottom": b["bottom"], "boxes": [b]})

    lines.sort(key=lambda l: l["top"])

    # 横向位置按比例换成空格（同 pdftotext -layout）。报关单这类表格是「一行栏目名、下一行填值」，
    # 中间有空格子时，值属于哪一栏只能看它在不在那个栏目名的正下方 —— 位置丢了就对不上栏
    unit = _char_unit(boxes)
    page_left = min(b["left"] for b in boxes) if boxes else 0
    out = []
    for line in lines:
        parts = sorted(line["boxes"], key=lambda b: b["left"])
        s, col = "", 0
        for k, cur in enumerate(parts):
            target = int(round((cur["left"] - page_left) / unit))
            if k == 0:
                pad = max(target, 0)
            else:
                prev = parts[k - 1]
                gap = cur["left"] - prev["right"]
                height = min(prev["bottom"] - prev["top"], cur["bottom"] - cur["top"])
                # 挨得近的是同一句话被切成了两个框，只空一格；
                # 隔得远的是不同栏，至少空 4 格，后面的解析靠「连续空格」认分栏
                pad = 1 if gap <= 1.5 * height else max(target - col, 4)
            s += " " * pad + cur["text"]
            col += pad + _width(cur["text"])
        out.append(s.rstrip())
    return "\n".join(out)


def ocr_image(image):
    """image 可以是文件路径或图片字节。返回按行拼好的文字。"""
    engine = _get_engine()
    if isinstance(image, str):
        with open(image, "rb") as f:
            image = f.read()
    with _run_lock:
        result, _elapse = engine(image)
    return _merge_lines(result or [])


# 扫描页（没有文字层、要走 OCR 的页）上限。本机识别一页要一两秒、吃满 CPU，
# 传一份几百页的扫描件服务就被占住好几分钟。一套交单单据很少超过这个数
MAX_OCR_PAGES = 20


def pdf_ocr(pdf_path):
    """PDF → 文字。有文字层的页直接取；没有的（扫描页）才走 OCR。"""
    doc = fitz.open(pdf_path)
    all_text = []
    try:
        # 先数扫描页，超了直接拒（ValueError 由路由转成 400），不要 OCR 到一半才发现
        scanned = sum(1 for page in doc if not page.get_text("text").strip())
        if scanned > MAX_OCR_PAGES:
            raise ValueError("这份 PDF 有 %d 页是扫描图片，超过单次上限 %d 页，请拆分后分批上传"
                             % (scanned, MAX_OCR_PAGES))
        for page_num in range(len(doc)):
            page = doc[page_num]
            native_text = page.get_text("text").strip()

            if native_text:
                all_text.append(f"--- 第 {page_num + 1} 页 ---\n{native_text}")
                continue

            # 扫描页：渲染成图片直接送识别，不落临时文件
            img_bytes = page.get_pixmap(dpi=200).tobytes("png")
            text = ocr_image(img_bytes)
            if text.strip():
                all_text.append(f"--- 第 {page_num + 1} 页 (OCR) ---\n{text}")
    finally:
        # 异常路径也要关，否则 Windows 上句柄泄漏、后续删不掉文件
        doc.close()
    return "\n\n".join(all_text)
