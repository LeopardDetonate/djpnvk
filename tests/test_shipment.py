# 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
# -*- coding: utf-8 -*-
"""一票业务：信用证本地解析、应交单据清单、状态汇总、接口流程。

接口测试用临时数据库，AI 调用全部替换成假函数：不碰真实 history.db，也不花 API 额度。
"""
import os
import shutil
import sys
import tempfile
import unittest
from datetime import date, timedelta
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from services.shipment import parse_lc, required_kinds, guess_kind  # noqa: E402

TEXTBOOK_LC = """信用证 MT700 报文摘录
20 信用证号: LC2026C06
31D 效期及地点: 261231 IN CHINA
50 申请人: GLOBAL TRADING LLC, DUBAI, UAE
32B 币别金额: USD 11000.00
44C 最迟装运日: 261130
46A 单据要求:
  + 商业发票一式三份
  + 装箱单一式三份
  + 全套清洁已装船海运提单
48 交单期: 装运日后 21 天内交单
71B 费用: 所有银行费用由申请人承担
"""

SWIFT_LC = """:20: LC2026-0088
:31D: 261031 IN CHINA
:32B: USD15600,00
:42C: AT SIGHT
:44C: 260930
:46A: +SIGNED COMMERCIAL INVOICE IN 3 COPIES
+PACKING LIST IN 3 COPIES
+FULL SET OF CLEAN ON BOARD OCEAN BILLS OF LADING
+INSURANCE POLICY FOR 110 PCT OF INVOICE VALUE
+CERTIFICATE OF ORIGIN FORM E
:47A: +ALL DOCUMENTS MUST SHOW LC NO.
:48: DOCUMENTS TO BE PRESENTED WITHIN 15 DAYS AFTER SHIPMENT
"""


class ParseLcTest(unittest.TestCase):
    def test_textbook_format(self):
        p = parse_lc(TEXTBOOK_LC)
        self.assertEqual(p["lc_no"], "LC2026C06")
        self.assertEqual(p["expiry"], "2026-12-31")
        self.assertEqual(p["shipment_date"], "2026-11-30")
        self.assertEqual(p["presentation_days"], 21)
        self.assertEqual((p["currency"], p["amount"]), ("USD", "11000.00"))
        self.assertNotIn("71B", p["docs_required_text"])     # 46A 到下一个栏位为止
        self.assertEqual(required_kinds(p), ["invoice", "packing", "bl"])

    def test_swift_format(self):
        p = parse_lc(SWIFT_LC)
        self.assertEqual(p["lc_no"], "LC2026-0088")
        self.assertEqual(p["shipment_date"], "2026-09-30")
        self.assertEqual(p["presentation_days"], 15)
        self.assertTrue(p["draft_required"])                 # 42C → 要汇票
        self.assertEqual(required_kinds(p), ["invoice", "packing", "bl", "insurance", "origin", "draft"])

    def test_no_lc_defaults(self):
        self.assertEqual(required_kinds(None), ["invoice", "packing", "bl"])

    def test_guess_kind(self):
        self.assertEqual(guess_kind("商业发票\nCOMMERCIAL INVOICE\nInvoice No.: 1"), "invoice")
        self.assertEqual(guess_kind("INSURANCE POLICY\nPolicy No.: 9"), "insurance")
        self.assertEqual(guess_kind("随便一段话"), "other")


class TextbookLcGraphTest(unittest.TestCase):
    """一致性图原来只认 ":32B:" 这种 SWIFT 写法，教材格式的信用证金额读不出来，发票超额比不出来。"""

    def test_amount_conflict_found(self):
        from services.consistency import build_graph
        inv = "COMMERCIAL INVOICE\nInvoice No.: INV-1\nTotal Amount: USD 16,200.00"
        g = build_graph([TEXTBOOK_LC, inv])
        amt = [e for e in g["edges"] if e["key"] == "amount"]
        self.assertEqual(len(amt), 1)
        self.assertEqual(amt[0]["status"], "conflict")


PASS_REPORT ="【单证类型】商业发票\n【发现问题】\n未发现明显错误\n【审核结论】\n通过"
FAIL_REPORT = "【单证类型】商业发票\n【发现问题】\n问题1：金额算错\n问题2：缺大写\n【审核结论】\n需修改"


class ShipmentApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import app as app_module
        from config.settings import Config
        cls.tmp = tempfile.mkdtemp(prefix="dzt_ship_")
        cls._saved = {k: getattr(Config, k) for k in ("DB_PATH", "ACCESS_PASSWORD", "SECRET_KEY")}
        Config.DB_PATH = os.path.join(cls.tmp, "test.db")
        Config.ACCESS_PASSWORD = ""
        Config.SECRET_KEY = "test-secret"
        for k in ("DEEPSEEK_API_KEY",):
            os.environ.setdefault(k, "test")
        cls.mod = app_module
        cls.app = app_module.create_app()
        cls.app.config["TESTING"] = True

    @classmethod
    def tearDownClass(cls):
        from config.settings import Config
        for k, v in cls._saved.items():
            setattr(Config, k, v)
        shutil.rmtree(cls.tmp, ignore_errors=True)

    def setUp(self):
        self.mod.limiter._clients.clear()
        self.c = self.app.test_client()

    def _future_lc(self):
        ship = (date.today() + timedelta(days=30)).strftime("%y%m%d")
        exp = (date.today() + timedelta(days=60)).strftime("%y%m%d")
        return TEXTBOOK_LC.replace("261130", ship).replace("261231", exp)

    def test_full_flow(self):
        r = self.c.post("/api/shipments", json={"lc_text": self._future_lc()}).get_json()
        s = r["shipment"]
        sid = s["id"]
        self.assertEqual(s["title"], "信用证 LC2026C06")
        self.assertEqual(s["status"], "missing")
        self.assertEqual((s["done"], s["need"]), (0, 3))
        self.assertEqual(s["deadline"]["days_left"], 51)        # 装运日 + 21 天

        lc_fields = mock.patch("routes.main.deepseek_lc_fields", return_value={"lc_consignee": "TO ORDER"})
        with lc_fields as f, mock.patch("routes.main.deepseek_audit", return_value=FAIL_REPORT) as a:
            r = self.c.post("/api/shipments/%d/docs" % sid,
                            json={"text": "COMMERCIAL INVOICE\nInvoice No.: INV-1\nTotal Amount: USD 10.00"}).get_json()
            # 信用证条款自动带进审单：本地读的 + AI 抽的都在
            terms = a.call_args[0][1]
            self.assertEqual(terms["lc_expiry"], s["lc"]["expiry"])
            self.assertEqual(terms["lc_consignee"], "TO ORDER")
            self.assertEqual(f.call_count, 1)
        s = r["shipment"]
        inv = [c for c in s["checklist"] if c["kind"] == "invoice"][0]
        self.assertEqual((inv["status"], inv["issue_count"]), ("fail", 2))
        did = r["doc_id"]

        # 第二份单据：AI 条款已存，不再重复抽取
        with mock.patch("routes.main.deepseek_lc_fields") as f, \
                mock.patch("routes.main.deepseek_audit", return_value=PASS_REPORT):
            self.c.post("/api/shipments/%d/docs" % sid, json={"kind": "packing", "text": "PACKING LIST\nInvoice No.: INV-1"})
            self.c.post("/api/shipments/%d/docs" % sid, json={"kind": "bl", "text": "BILL OF LADING\nB/L No.: 1"})
            self.assertEqual(f.call_count, 0)
            # 改好发票重审 → 整票可以交单
            r = self.c.post("/api/shipments/%d/docs/%d/audit" % (sid, did), json={"text": "fixed"}).get_json()
        s = r["shipment"]
        self.assertEqual(s["status"], "ready")
        self.assertEqual((s["done"], s["need"]), (3, 3))

        lst = self.c.get("/api/shipments").get_json()["items"]
        self.assertEqual(lst[0]["id"], sid)

        self.assertEqual(self.c.delete("/api/shipments/%d" % sid).status_code, 200)
        self.assertEqual(self.c.get("/api/shipments/%d" % sid).status_code, 404)

    def test_failed_audit_keeps_doc(self):
        sid = self.c.post("/api/shipments", json={"title": "T/T 业务"}).get_json()["shipment"]["id"]
        with mock.patch("routes.main.deepseek_audit", return_value="  "):
            r = self.c.post("/api/shipments/%d/docs" % sid, json={"kind": "invoice", "text": "INVOICE"})
        self.assertEqual(r.status_code, 502)
        inv = r.get_json()["shipment"]["checklist"][0]
        self.assertEqual(inv["status"], "unchecked")              # 单据还在，只是没审成

    def test_overdue(self):
        sid = self.c.post("/api/shipments", json={"lc_text": TEXTBOOK_LC.replace("261130", "240101").replace("261231", "240201")}
                          ).get_json()["shipment"]["id"]
        s = self.c.get("/api/shipments/%d" % sid).get_json()["shipment"]
        self.assertEqual(s["status"], "overdue")

    def test_empty_doc_rejected(self):
        sid = self.c.post("/api/shipments", json={}).get_json()["shipment"]["id"]
        r = self.c.post("/api/shipments/%d/docs" % sid, json={"text": "   "})
        self.assertEqual(r.status_code, 400)


if __name__ == "__main__":
    unittest.main()
