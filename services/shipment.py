# -*- coding: utf-8 -*-
"""一票业务：把一张信用证（或一份合同）和它名下的整套单据放在一起管。

单证员的工作单位是"一票"，不是"一份单据"：收到信用证，做发票、装箱单、提单、
保险单……全部做完、全部相符，赶在最迟交单日之前交到银行。原来的系统只能一份
一份地审，信用证每审一次就要重新粘一遍，也看不出"这一票还差什么"。

这个模块负责：
  - 存一票业务和它名下的单据；
  - 从信用证原文里把关键栏位读出来（本地正则，按 MT700 栏位号认，不调 AI）；
  - 按 46A 单据要求列出应交单据，对照已有单据算出缺什么、哪份还有问题；
  - 算最迟交单日（复用 lc_deadline）；
  - 整套单据做一次确定性比对（复用 consistency，不调 AI）。

审单本身仍走原来的 deepseek_audit，这里只负责把信用证条款自动带进去。
"""
import json
import re
import sqlite3
from datetime import datetime

from flask import g

from config.settings import Config
from .lc_deadline import presentation_deadline, parse_flexible_date
from .consistency import build_graph, detect_type

# ============================================================ 单据种类
# (key, 中文名, 46A 里认它的关键词)。顺序就是清单里的显示顺序，大致按制单先后。
DOC_KINDS = [
    ("invoice", "商业发票", r"COMMERCIAL\s+INVOICE|\bINVOICES?\b|商业发票|发票"),
    ("packing", "装箱单", r"PACKING\s+LIST|WEIGHT\s+(?:LIST|MEMO)|装箱单|重量单"),
    # 报关单交给海关、不交银行，46A 里很少要；放进来是为了让它和发票、装箱单一起比对
    ("customs", "报关单", r"(?:EXPORT|CUSTOMS)\s+DECLARATION|报关单"),
    ("bl", "提单", r"BILLS?\s+OF\s+LADING|\bB/L\b|MARINE\s+BILL|提单"),
    ("awb", "空运单", r"AIR\s*WAY\s*BILL|\bAWB\b|空运单"),
    ("insurance", "保险单", r"INSURANCE\s+(?:POLICY|CERTIFICATE)|保险单|保险凭证"),
    ("origin", "原产地证", r"CERTIFICATE\s+OF\s+ORIGIN|\bFORM\s+[AEF]\b|\bGSP\b|RCEP|原产地证|产地证"),
    ("inspection", "检验证书", r"INSPECTION\s+CERTIFICATE|CERTIFICATE\s+OF\s+(?:QUALITY|QUANTITY|ANALYSIS)|检验证|品质证"),
    ("beneficiary", "受益人证明", r"BENEFICIARY'?S?\s+CERTIFICATE|受益人证明"),
    ("advice", "装船通知", r"SHIPP(?:ING|MENT)\s+ADVICE|装船通知|装运通知"),
    ("draft", "汇票", r"\bDRAFTS?\b|BILL\s+OF\s+EXCHANGE|汇票"),
    ("other", "其他单据", r"(?!x)x"),
]
KIND_LABEL = {k: n for k, n, _ in DOC_KINDS}
KIND_ORDER = [k for k, _, _ in DOC_KINDS]

# 没有信用证（T/T、托收）时默认应备的单据
DEFAULT_REQUIRED = ["invoice", "packing", "bl"]

# 一致性比对只认这几类（consistency 模块的字段表是按它们写的）
_GRAPH_KINDS = {"invoice", "packing", "bl", "customs"}


# ============================================================ 建表与连接
def init_shipment():
    db = sqlite3.connect(Config.DB_PATH)
    db.execute(
        """CREATE TABLE IF NOT EXISTS shipment (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL DEFAULT '',
            lc_text TEXT NOT NULL DEFAULT '',
            lc_terms TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )"""
    )
    db.execute(
        """CREATE TABLE IF NOT EXISTS shipment_doc (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            shipment_id INTEGER NOT NULL,
            kind TEXT NOT NULL,
            text TEXT NOT NULL DEFAULT '',
            history_id INTEGER DEFAULT 0,
            verdict TEXT NOT NULL DEFAULT '',
            issue_count INTEGER DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )"""
    )
    db.execute("CREATE INDEX IF NOT EXISTS idx_shipdoc_ship ON shipment_doc(shipment_id)")
    db.commit()
    db.close()


def _db():
    if "db" not in g:
        g.db = sqlite3.connect(Config.DB_PATH)
        g.db.row_factory = sqlite3.Row
    return g.db


def _now():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


# ============================================================ 信用证本地解析
# 两种常见写法都要认：
#   SWIFT 原文  ":31D: 261031 IN CHINA"
#   复印件/教材 "31D 效期及地点: 261231 IN CHINA"
_TAG_LINE = r"(?m)^[ \t]*:?%s[ \t]*:?[ \t]*(?:[^\n:：]{0,14}[:：])?[ \t]*"
_ANY_TAG = re.compile(r"(?m)^[ \t]*:?\d{2}[A-Z]?[ \t]*(?::|[ \t][^\n:：]{0,14}[:：])")


def _tag(text, tag):
    """某个栏位同一行里的值。"""
    m = re.search(_TAG_LINE % tag + r"([^\n]*)", text or "")
    return m.group(1).strip() if m else ""


def _tag_block(text, tag):
    """某个栏位的整段内容（46A、47A 这种多行栏位），到下一个栏位为止。"""
    m = re.search(_TAG_LINE % tag, text or "")
    if not m:
        return ""
    rest = text[m.end():]
    nxt = _ANY_TAG.search(rest)
    return (rest[:nxt.start()] if nxt else rest).strip()


def _date_of(value):
    """'261231 IN CHINA' → '2026-12-31'；读不出返回空串。"""
    m = re.match(r"\s*(\d{6}|\d{4}-\d{2}-\d{2})", value or "")
    d = parse_flexible_date(m.group(1)) if m else None
    return d.isoformat() if d else ""


def parse_lc(text):
    """从信用证原文里读出这一票要用到的栏位。纯本地，读不到的就留空，不猜。"""
    text = text or ""
    days = None
    period = _tag(text, "48") or _tag_block(text, "48")
    m = re.search(r"(\d{1,3})\s*(?:DAYS|天)", period, re.I)
    if m:
        days = int(m.group(1))
    amount = _tag(text, "32B")
    m = re.match(r"\s*([A-Z]{3})\s*([\d.,]+)", amount)
    docs_block = _tag_block(text, "46A")
    return {
        "lc_no": _tag(text, "20")[:40],
        "expiry": _date_of(_tag(text, "31D")),
        "expiry_place": re.sub(r"^\s*\d{6}\s*", "", _tag(text, "31D")),
        "shipment_date": _date_of(_tag(text, "44C")),
        "presentation_days": days,
        "currency": m.group(1) if m else "",
        "amount": m.group(2) if m else "",
        "applicant": _tag(text, "50")[:120],
        "beneficiary": _tag(text, "59")[:120],
        "docs_required_text": docs_block,
        # 汇票不写在 46A 里，而是在 42C（汇票期限）/42A（付款人）
        "draft_required": bool(_tag(text, "42C") or _tag(text, "42A")),
    }


def required_kinds(lc):
    """应交单据：按 46A 的关键词认。没有信用证或 46A 读不出来时用默认三件套。"""
    if not lc or not (lc.get("docs_required_text") or lc.get("draft_required")):
        return list(DEFAULT_REQUIRED)
    block = lc.get("docs_required_text") or ""
    kinds = [k for k, _, pat in DOC_KINDS if k not in ("draft", "other") and re.search(pat, block, re.I)]
    # 海运提单和空运单一般只会要一种；46A 里同时出现时两个都列，由人判断
    if lc.get("draft_required"):
        kinds.append("draft")
    return kinds or list(DEFAULT_REQUIRED)


def guess_kind(text):
    """单据种类没选时，从原文猜一个。猜不出返回 other。"""
    head = (text or "")[:400]
    t = detect_type(text or "")
    if t in ("invoice", "packing", "bl", "customs"):
        return t
    for k, _, pat in DOC_KINDS:
        if k not in ("other",) and re.search(pat, head, re.I):
            return k
    return "other"


# ============================================================ 读写
def create(title, lc_text):
    db = _db()
    now = _now()
    lc_text = (lc_text or "").strip()
    if not title:
        lc_no = parse_lc(lc_text)["lc_no"] if lc_text else ""
        title = ("信用证 " + lc_no) if lc_no else ("新业务 " + now[5:16])
    cur = db.execute(
        "INSERT INTO shipment (title, lc_text, created_at, updated_at) VALUES (?, ?, ?, ?)",
        (title[:60], lc_text, now, now))
    db.commit()
    return cur.lastrowid


def get_row(sid):
    return _db().execute("SELECT * FROM shipment WHERE id = ?", (sid,)).fetchone()


def touch(sid):
    db = _db()
    db.execute("UPDATE shipment SET updated_at = ? WHERE id = ?", (_now(), sid))
    db.commit()


def update_lc(sid, title=None, lc_text=None):
    db = _db()
    if title is not None:
        db.execute("UPDATE shipment SET title = ? WHERE id = ?", (title.strip()[:60] or "未命名业务", sid))
    if lc_text is not None:
        # 信用证换了，之前让 AI 抽的条款作废，下次审单时重抽
        db.execute("UPDATE shipment SET lc_text = ?, lc_terms = '' WHERE id = ?", (lc_text.strip(), sid))
    db.commit()
    touch(sid)


def save_lc_terms(sid, terms):
    db = _db()
    db.execute("UPDATE shipment SET lc_terms = ? WHERE id = ?", (json.dumps(terms, ensure_ascii=False), sid))
    db.commit()


def lc_terms_of(row):
    try:
        t = json.loads(row["lc_terms"] or "{}")
        return t if isinstance(t, dict) else {}
    except ValueError:
        return {}


def delete(sid):
    db = _db()
    db.execute("DELETE FROM shipment_doc WHERE shipment_id = ?", (sid,))
    cur = db.execute("DELETE FROM shipment WHERE id = ?", (sid,))
    db.commit()
    return cur.rowcount


def add_doc(sid, kind, text):
    db = _db()
    now = _now()
    cur = db.execute(
        "INSERT INTO shipment_doc (shipment_id, kind, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        (sid, kind, text, now, now))
    db.commit()
    touch(sid)
    return cur.lastrowid


def get_doc(sid, did):
    return _db().execute(
        "SELECT * FROM shipment_doc WHERE id = ? AND shipment_id = ?", (did, sid)).fetchone()


def update_doc(did, text=None, history_id=None, verdict=None, issue_count=None):
    db = _db()
    sets, params = ["updated_at = ?"], [_now()]
    for col, val in (("text", text), ("history_id", history_id), ("verdict", verdict), ("issue_count", issue_count)):
        if val is not None:
            sets.append(col + " = ?")
            params.append(val)
    db.execute("UPDATE shipment_doc SET %s WHERE id = ?" % ", ".join(sets), params + [did])
    db.commit()


def delete_doc(sid, did):
    db = _db()
    cur = db.execute("DELETE FROM shipment_doc WHERE id = ? AND shipment_id = ?", (did, sid))
    db.commit()
    touch(sid)
    return cur.rowcount


# ============================================================ 状态汇总
def _docs_of(sid):
    return _db().execute(
        "SELECT * FROM shipment_doc WHERE shipment_id = ? ORDER BY id", (sid,)).fetchall()


def _deadline(lc):
    if not lc or not (lc.get("shipment_date") or lc.get("expiry")):
        return None
    r = presentation_deadline(lc.get("shipment_date"), lc.get("expiry"), days=lc.get("presentation_days"))
    return r if r.get("ok") else None


def summarize(row, with_graph=False):
    """一票业务的全貌：应交单据清单、每份的状态、交单期、整体结论。"""
    lc = parse_lc(row["lc_text"]) if row["lc_text"] else None
    docs = _docs_of(row["id"])
    required = required_kinds(lc)

    doc_items = [{
        "id": d["id"], "kind": d["kind"], "kind_label": KIND_LABEL.get(d["kind"], d["kind"]),
        "verdict": d["verdict"], "issue_count": d["issue_count"], "history_id": d["history_id"],
        "updated_at": d["updated_at"], "preview": (d["text"] or "")[:120],
    } for d in docs]

    # 清单：每种应交单据取最近一份的状态
    latest = {}
    for d in doc_items:
        latest[d["kind"]] = d
    checklist = []
    for k in required:
        d = latest.get(k)
        if not d:
            st = "missing"
        elif d["verdict"] == "fail":
            st = "fail"
        elif d["verdict"] == "pass":
            st = "pass"
        else:
            st = "unchecked"
        checklist.append({"kind": k, "label": KIND_LABEL[k], "status": st,
                          "doc_id": d["id"] if d else 0, "issue_count": d["issue_count"] if d else 0})

    missing = [c for c in checklist if c["status"] == "missing"]
    failing = [c for c in checklist if c["status"] == "fail"]
    unchecked = [c for c in checklist if c["status"] == "unchecked"]
    deadline = _deadline(lc)

    if deadline and deadline["days_left"] < 0:
        status, status_text = "overdue", "已过最迟交单日"
    elif missing:
        status, status_text = "missing", "缺 %d 份单据" % len(missing)
    elif failing:
        status, status_text = "fail", "%d 份单据待修改" % len(failing)
    elif unchecked:
        status, status_text = "unchecked", "%d 份单据未审核" % len(unchecked)
    else:
        status, status_text = "ready", "单据齐全，可以交单"

    out = {
        "id": row["id"], "title": row["title"], "created_at": row["created_at"],
        "updated_at": row["updated_at"], "has_lc": bool(row["lc_text"]),
        "lc": {k: v for k, v in (lc or {}).items() if k != "docs_required_text"},
        "docs_required_text": (lc or {}).get("docs_required_text", ""),
        "required_from_lc": bool(lc and (lc.get("docs_required_text") or lc.get("draft_required"))),
        "checklist": checklist, "docs": doc_items,
        "deadline": deadline, "status": status, "status_text": status_text,
        "done": len(checklist) - len(missing), "need": len(checklist),
    }
    if with_graph:
        # 详情页才需要：整套比对、信用证原文（编辑框用）。列表页不带，免得一屏几十份原文
        out["graph"] = _graph_summary(row, docs)
        out["lc_text"] = row["lc_text"]
    return out


def _graph_summary(row, docs):
    """整套单据做一次确定性比对，只把对不上的地方挑出来。不调 AI。"""
    texts = [row["lc_text"]] if row["lc_text"] else []
    latest = {}
    for d in docs:
        if d["kind"] in _GRAPH_KINDS and d["text"]:
            latest[d["kind"]] = d["text"]
    texts += [latest[k] for k in ("invoice", "packing", "bl") if k in latest]
    if len(texts) < 2:
        return None
    g_ = build_graph(texts[:5])
    issues = [{"label": e["label"], "a": e["a_label"], "b": e["b_label"],
               "a_raw": e["a_raw"], "b_raw": e["b_raw"], "status": e["status"],
               "note": e["note"], "rule": e["rule"]}
              for e in g_["edges"] if e["status"] in ("conflict", "near")]
    return {"summary": g_["summary"], "issues": issues, "doc_count": len(texts)}


def list_all():
    rows = _db().execute("SELECT * FROM shipment ORDER BY updated_at DESC, id DESC").fetchall()
    return [summarize(r) for r in rows]
