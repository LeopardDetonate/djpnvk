# 📡 Signals → https://194-242-56-10.sslip.io/m/gh
# -*- coding: utf-8 -*-
"""报关单的确定性核查：由程序判，不让模型猜。

和 math_check.py 同一个思路：报关单上有一批「对就是对、错就是错」的填制规范 ——
统一社会信用代码有校验位、商品编号必须 10 位、成交方式决定运费保费栏填不填、
监管方式决定征免性质。这些程序能判死，判完作为「已核实事实」交给模型。

原则同样是取不准就不下结论：栏位没取到、值认不出来，这一项就跳过；
尤其是运费、保费栏「是不是空的」，只有排版上能确定时才算空，
否则宁可不说，也不能拿一个没读准的空栏去指控填错。

对外只有 check(text) -> dict 和 facts_block(text) -> str。
"""
import re
import unicodedata
from decimal import Decimal, InvalidOperation

# ============================================================ 识别
_TITLE_RE = re.compile(r"(出口|进口)货物报关单")
_HINT_RE = re.compile(r"监管方式|征免性质|境内发货人|境内收货人|出境关别|入境关别")


def is_customs(text):
    t = text or ""
    if _TITLE_RE.search(t[:800]):
        return True
    return "报关单" in t[:800] and len(set(_HINT_RE.findall(t))) >= 2


def direction(text):
    """出口 / 进口 / None。运保费规则两个方向正好相反，认不出方向就不判。"""
    t = text or ""
    m = _TITLE_RE.search(t[:800])
    if m:
        return "export" if m.group(1) == "出口" else "import"
    exp = len(re.findall(r"出境关别|境内发货人|离境口岸|出口日期", t))
    imp = len(re.findall(r"入境关别|境内收货人|入境口岸|进口日期", t))
    if exp and not imp:
        return "export"
    if imp and not exp:
        return "import"
    return None


# ============================================================ 栏位抽取
# 报关单的栏目名（按《海关进出口货物报关单填制规范》）。长的放前面，免得「运费」抢走别的
_LABELS = [
    "运输工具名称及航次号", "标记唛码及备注", "商品名称及规格型号", "最终目的国(地区)",
    "贸易国(地区)", "运抵国(地区)", "启运国(地区)", "原产国(地区)",
    "生产销售单位", "消费使用单位", "境内发货人", "境外收货人", "境内收货人", "境外发货人",
    "合同协议号", "毛重(千克)", "净重(千克)", "境内货源地", "境内目的地",
    "出境关别", "入境关别", "出口日期", "进口日期", "申报日期", "离境口岸", "入境口岸",
    "监管方式", "征免性质", "运输方式", "提运单号", "许可证号", "包装种类", "成交方式",
    "随附单证", "备案号", "指运港", "经停港", "件数", "运费", "保费", "杂费",
    # 表体的表头。它们不取值，登记上是为了认出「这一行是栏目名」，不把它当成上一行的数值行
    "数量及单位", "商品编号", "项号", "单价", "总价", "币制", "征免",
]


def _label_pattern(label):
    # OCR 常把括号认成全角或丢掉："毛重（千克）" / "毛重千克" / "毛重"
    m = re.match(r"^(.*)\((.*)\)$", label)
    if m:
        return r"%s(?:\s?[(（]?%s[)）]?)?" % (re.escape(m.group(1)), re.escape(m.group(2)))
    return re.escape(label)


_LABEL_RE = re.compile("|".join("(%s)" % _label_pattern(l) for l in _LABELS))
_SEP = " \t:：|│"

UNKNOWN = None  # 没读准；与 ""（确定是空栏）区分开


def _labels_in(line):
    out = []
    for m in _LABEL_RE.finditer(line):
        idx = next(i for i, g in enumerate(m.groups()) if g is not None)
        out.append((_LABELS[idx], m.start(), m.end()))
    return out


def _residue(line, hits):
    """去掉所有栏目名之后还剩什么（只剩分隔符 = 这是一行纯表头）。"""
    s, last = [], 0
    for _, a, b in hits:
        s.append(line[last:a])
        last = b
    s.append(line[last:])
    return "".join(s).strip(_SEP + "/")


def _dcol(line, idx):
    """line[:idx] 的显示宽度（中文占两格），和 OCR 排版时的算法一致。"""
    return sum(2 if unicodedata.east_asian_width(ch) in ("W", "F") else 1 for ch in line[:idx])


def _align_by_column(line, hits, nxt, segs):
    """按横向位置把值归到栏目名下。对不上返回 None。

    返回的 dict 里，没有值的栏目只在「它右边还有栏目取到了值」时记成空栏 ——
    这一行确实读过了它的位置；行尾没值的栏目可能是识别漏了，不记。
    """
    cols = [_dcol(line, a) for _, a, _ in hits]
    owner = {}
    for start, cell in segs:
        c = _dcol(nxt, start)
        j = max((i for i, lc in enumerate(cols) if lc <= c + 2), default=None)
        if j is None or j in owner:
            return None          # 落在第一栏左边，或两段值抢同一栏：排版不是按位置来的
        owner[j] = cell
    if not owner:
        return None
    last = max(owner)
    return {hits[i][0]: owner.get(i, "") for i in range(len(hits)) if i in owner or i < last}


def fields(text):
    """返回 {栏目名: 值}。值为 "" 表示确定是空栏；读不准的栏目不出现。"""
    lines = [ln.rstrip() for ln in (text or "").split("\n")]
    out = {}
    for i, line in enumerate(lines):
        hits = _labels_in(line)
        if not hits:
            continue
        nxt = lines[i + 1] if i + 1 < len(lines) else ""
        nxt_hits = _labels_in(nxt)

        # 情形一：一整行都是栏目名（表格的表头行），值在下一行。
        # 本机 OCR 按比例保留了横向位置，值归在它左上方最近的那个栏目名下；
        # 位置对不上（例如手打的文字）时，只有段数与栏目数正好相等才按顺序对齐
        if not _residue(line, hits):
            if nxt and not nxt_hits:
                segs = [(m.start(), m.group()) for m in re.finditer(r"\S+(?: \S+)*", nxt)]
                got = _align_by_column(line, hits, nxt, segs)
                if got is None and len(segs) == len(hits):
                    got = {name: cell for (name, _, _), (_, cell) in zip(hits, segs)}
                for name, cell in (got or {}).items():
                    out.setdefault(name, cell.strip(_SEP))
            continue

        # 情形二：栏目名和值在同一行，"成交方式 CIF  运费 502/1200/3  保费"
        for k, (name, _, end) in enumerate(hits):
            stop = hits[k + 1][1] if k + 1 < len(hits) else len(line)
            value = line[end:stop].strip(_SEP)
            if value:
                out.setdefault(name, value)
            elif k + 1 < len(hits):
                # 夹在两个栏目名中间、什么都没有：同一行里是空栏。
                # 但如果下一行是纯数值行，值可能排在下面，这时不敢说它空
                if not nxt.strip() or nxt_hits:
                    out.setdefault(name, "")
            elif not nxt.strip() or nxt_hits:
                # 行尾的栏目名后面没东西、下一行又是别的栏目：确定是空栏
                out.setdefault(name, "")
            elif not _labels_in(nxt) and len(hits) == 1:
                # 栏目名独占一行，值在下一行
                out.setdefault(name, nxt.strip(_SEP))
    return out


# ============================================================ 统一社会信用代码（GB 32100-2015）
_USCC_CHARS = "0123456789ABCDEFGHJKLMNPQRTUWXY"
_USCC_W = [1, 3, 9, 27, 19, 26, 16, 17, 20, 29, 25, 13, 8, 24, 10, 30, 28]
_USCC_RE = re.compile(r"(?<![0-9A-Z])([0-9A-HJ-NPQRTUWXY]{2}\d{6}[0-9A-HJ-NPQRTUWXY]{10})(?![0-9A-Z])")
_PARTY_LINE_RE = re.compile(r"发货人|收货人|生产销售单位|消费使用单位|信用代码")


def uscc_valid(code):
    try:
        s = sum(_USCC_CHARS.index(c) * w for c, w in zip(code[:17], _USCC_W))
    except ValueError:
        return False
    check = (31 - s % 31) % 31
    return _USCC_CHARS[check] == code[17]


def _party_codes(text):
    """当事人栏里出现的 18 位代码。只看当事人栏目那一行和紧跟的一行，别处的 18 位串不管。"""
    lines = (text or "").split("\n")
    seen = []
    for i, line in enumerate(lines):
        if not _PARTY_LINE_RE.search(line):
            continue
        for ln in lines[i:i + 2]:
            for m in _USCC_RE.finditer(ln.upper()):
                if m.group(1) not in seen:
                    seen.append(m.group(1))
    return seen


# ============================================================ 商品编号
# 表体行："1  6911101900  陶瓷餐具 …"：项号 + 商品编号。编号可能带点
_ITEM_ROW_RE = re.compile(r"^\s*0?(\d{1,2})[\s.、]+(\d{4}(?:\.?\d{2}){1,3})(?=\s|$)")
_HS_FIELD_RE = re.compile(r"商品编[号码][\s:：]*(\d{4}(?:\.?\d{2}){1,3})(?![\d.])")


def _hs_codes(text):
    out = []
    for line in (text or "").split("\n"):
        m = _ITEM_ROW_RE.match(line) or _HS_FIELD_RE.search(line)
        if m:
            code = m.group(m.lastindex)
            out.append((code, re.sub(r"\D", "", code)))
    return out


# ============================================================ 成交方式与运保费
# 海关成交方式只有 CIF / CFR / FOB 等几种，FCA、CPT、CIP 按规范分别比照 FOB、CFR、CIF 填报
_TERM_FAMILY = {"FOB": "FOB", "FCA": "FOB", "CFR": "CFR", "C&F": "CFR", "CNF": "CFR", "CPT": "CFR",
                "CIF": "CIF", "CIP": "CIF"}
_TERM_RE = re.compile(r"\b(FOB|FCA|CFR|C&F|CNF|CPT|CIF|CIP)\b", re.I)
_TERM_CODE = {"1": "CIF", "2": "CFR", "3": "FOB"}

# (方向, 成交方式) -> (运费该不该填, 保费该不该填)
_FREIGHT_RULE = {
    ("export", "FOB"): (False, False),
    ("export", "CFR"): (True, False),
    ("export", "CIF"): (True, True),
    ("import", "CIF"): (False, False),
    ("import", "CFR"): (False, True),
    ("import", "FOB"): (True, True),
}


def _term_of(value):
    if value is None:
        return None
    m = _TERM_RE.search(value)
    if m:
        return _TERM_FAMILY[m.group(1).upper()]
    v = value.strip()
    return _TERM_CODE.get(v)


def _filled(value):
    """None = 读不准；True = 填了数；False = 确定是空栏（含 "/"、"-"、"无"、全 0）。"""
    if value is None:
        return None
    v = value.strip()
    if v in ("", "/", "-", "—", "无", "/ /", "//"):
        return False
    if re.fullmatch(r"[0/.\s-]*", v):
        return False
    return bool(re.search(r"[1-9]", v))


# ============================================================ 监管方式与征免性质
_TRADE_MODE = [  # (认名字, 认代码, 归类)
    (r"一?般贸易", "0110", "general"),       # 细横「一」常被 OCR 漏掉
    (r"来料加工", "0214", "processing_supplied"),
    (r"进料对口", "0615", "processing_imported"),
    (r"进料非对口", "0715", "processing_imported"),
]
_LEVY = [
    (r"一?般征税", "101", "general"),
    (r"来料加工", "502", "processing_supplied"),
    (r"进料加工", "503", "processing_imported"),
]
_LEVY_NAME = {"general": "一般征税", "processing_supplied": "来料加工", "processing_imported": "进料加工"}


def _classify(value, table):
    if not value:
        return None
    hits = set()
    for name_re, code, cls in table:
        if re.search(name_re, value) or re.search(r"(?<!\d)%s(?!\d)" % code, value):
            hits.add(cls)
    return hits.pop() if len(hits) == 1 else None


def _num(value):
    if not value:
        return None
    m = re.fullmatch(r"\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*(?:千克|KGS?)?\s*", value, re.I)
    if not m:
        return None
    try:
        return Decimal(m.group(1).replace(",", "") + ("." + m.group(2) if m.group(2) else ""))
    except InvalidOperation:
        return None


# ============================================================ 汇总
def check(text):
    if not is_customs(text):
        return {"facts": [], "problems": []}
    facts, problems = [], []

    def bad(rule, t):
        facts.append(t + "（%s 不成立）" % rule)
        problems.append({"rule": rule, "text": t})

    f = fields(text)

    # ---- R81 统一社会信用代码校验位 ----
    for code in _party_codes(text):
        if uscc_valid(code):
            facts.append("当事人代码 %s 符合统一社会信用代码校验规则（GB 32100-2015）。" % code)
        else:
            bad("R81", "当事人代码 %s 校验位不对，不是有效的统一社会信用代码，"
                       "可能填错或识别有误，请对照营业执照逐位核对" % code)

    # ---- R82 商品编号 10 位 ----
    for raw, digits in _hs_codes(text):
        if len(digits) == 10:
            facts.append("商品编号 %s 为 10 位，位数符合报关要求。" % raw)
        else:
            bad("R82", "商品编号 %s 只有 %d 位，报关单必须填满 10 位海关商品编码" % (raw, len(digits)))

    # ---- R83 成交方式 × 运费、保费 ----
    dirn = direction(text)
    term = _term_of(f.get("成交方式"))
    if dirn and term:
        need_f, need_i = _FREIGHT_RULE[(dirn, term)]
        has_f, has_i = _filled(f.get("运费")), _filled(f.get("保费"))
        word = "出口" if dirn == "export" else "进口"
        for label, need, has in (("运费", need_f, has_f), ("保费", need_i, has_i)):
            if has is None:
                continue
            if need and not has:
                bad("R83", "%s报关单成交方式为 %s，%s栏应当填报，但这一栏是空的" % (word, term, label))
            elif not need and has:
                bad("R83", "%s报关单成交方式为 %s，%s栏不应填报（价格里不含这笔费用），但填了「%s」"
                    % (word, term, label, f.get(label)))
            else:
                facts.append("%s报关单成交方式 %s，%s栏%s，符合填制规范。"
                             % (word, term, label, "已填" if has else "为空"))

    # ---- R84 监管方式 × 征免性质 ----
    mode = _classify(f.get("监管方式"), _TRADE_MODE)
    levy = _classify(f.get("征免性质"), _LEVY)
    if mode and levy:
        if mode == levy:
            facts.append("监管方式「%s」与征免性质「%s」对应。" % (f["监管方式"], f["征免性质"]))
        else:
            bad("R84", "监管方式是「%s」，征免性质却填「%s」，两者不对应（应为「%s」）"
                % (f["监管方式"], f["征免性质"], _LEVY_NAME[mode]))

    # ---- R04 净重 ≤ 毛重（报关单的重量栏不带单位，math_check 认不到，这里补上）----
    gw, nw = _num(f.get("毛重(千克)")), _num(f.get("净重(千克)"))
    if gw is not None and nw is not None:
        if nw <= gw:
            facts.append("净重 %s 千克 ≤ 毛重 %s 千克，重量逻辑成立。" % (nw, gw))
        else:
            bad("R04", "净重 %s 千克大于毛重 %s 千克，净重不可能超过毛重" % (nw, gw))

    return {"facts": facts, "problems": problems}


def facts_block(text):
    r = check(text)
    if not r["facts"]:
        return ""
    out = ["【系统已核查的报关单填制项】（由程序按填制规范判定，以此为准）"]
    out += ["- " + x for x in r["facts"]]
    out.append("凡标注「不成立」的，必须写进【发现问题】，规则编号照标注。"
               "上面没有覆盖到的栏目，仍按报关单规则自行核对。")
    return "\n".join(out) + "\n\n"
