# 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
# -*- coding: utf-8 -*-
"""对话里审单：首页输入框交单据 → 会话里出报告 → 追问时模型手里有原单和报告。

临时数据库 + 假 AI，不碰真实 history.db，也不花 API 额度。
"""
import io
import os
import shutil
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

INVOICE = """COMMERCIAL INVOICE
Invoice No.: INV-2026-0620
Date: 2026-09-22
Seller: WUXI HUAMAO IMP. & EXP. CO., LTD.
Buyer: GLOBAL TRADING LLC
Description: CERAMIC MUG   2,000 PCS   USD 4.50   USD 8,900.00
Total Amount: USD 8,900.00
"""

FAIL_REPORT = """【单证类型】
商业发票，发票号 INV-2026-0620

【发现问题】
问题1：[R01][critical] 金额栏 - 2,000 × 4.50 应为 9,000.00 → 改为 USD 9,000.00

【数学验算】
2,000 × 4.50 = 9,000.00，不一致

【风险提示】
无

【审核结论】
需修改：金额算错

【本轮执行】
执行：R01
"""


class ChatReviewTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import app as app_module
        from config.settings import Config
        cls.tmp = tempfile.mkdtemp(prefix="dzt_chat_")
        cls._saved = {k: getattr(Config, k) for k in ("DB_PATH", "ACCESS_PASSWORD", "SECRET_KEY")}
        Config.DB_PATH = os.path.join(cls.tmp, "test.db")
        Config.ACCESS_PASSWORD = ""
        Config.SECRET_KEY = "test-secret"
        os.environ.setdefault("DEEPSEEK_API_KEY", "test")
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

    def test_pasted_document_is_audited_in_thread(self):
        with mock.patch("routes.main.deepseek_audit", return_value=FAIL_REPORT) as audit, \
                mock.patch("services.assistant._chat") as chat:
            r = self.c.post("/api/assistant", json={"message": INVOICE}).get_json()
        self.assertTrue(r["success"])
        self.assertEqual(r["kind"], "audit")
        self.assertEqual(r["title"], "商业发票 INV-2026-0620")
        self.assertEqual((r["verdict"], r["issues"]), ("fail", 1))
        audit.assert_called_once()
        chat.assert_not_called()                       # 单据不该被当成提问

        # 会话标题和侧栏小红点
        threads = self.c.get("/api/assistant/threads").get_json()["threads"]
        t = next(x for x in threads if x["id"] == r["thread_id"])
        self.assertEqual(t["title"], "商业发票 INV-2026-0620")
        self.assertEqual(t["issues"], 1)

        # 落了历史记录（和独立审核页同一套）
        h = self.c.get("/api/history/%d" % r["record_id"]).get_json()
        self.assertIn("INV-2026-0620", str(h))

        # 追问：发给模型的上下文里要有单据原文和报告
        with mock.patch("services.assistant._chat", return_value="改成 USD 9,000.00") as chat:
            r2 = self.c.post("/api/assistant", json={"message": "R01 怎么改？", "thread_id": r["thread_id"]}).get_json()
        self.assertEqual(r2["kind"], "chat")
        sent = "\n".join(m["content"] for m in chat.call_args[0][0])
        self.assertIn("USD 8,900.00", sent)            # 单据原文
        self.assertIn("问题1：[R01]", sent)             # 审核报告
        self.assertNotIn("不在这里执行审核", sent)       # 旧规则：让用户去别的页面审

    def test_short_question_mentioning_invoice_is_chat(self):
        with mock.patch("routes.main.deepseek_audit") as audit, \
                mock.patch("services.assistant._chat", return_value="今天审了 0 份") as chat:
            r = self.c.post("/api/assistant", json={"message": "今天审了几份发票？"}).get_json()
        self.assertEqual(r["kind"], "chat")
        audit.assert_not_called()
        chat.assert_called_once()

    def test_uploaded_file_goes_through_ocr(self):
        with mock.patch("routes.main.ocr_image", return_value=INVOICE), \
                mock.patch("routes.main.deepseek_audit", return_value=FAIL_REPORT):
            png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
            r = self.c.post("/api/assistant/audit",
                            data={"file": (io.BytesIO(png), "invoice_0620.png"), "note": "下周要交单"},
                            content_type="multipart/form-data").get_json()
        self.assertTrue(r["success"], r)
        self.assertEqual(r["doc"]["name"], "invoice_0620.png")
        self.assertEqual(r["doc"]["note"], "下周要交单")
        msgs = self.c.get("/api/assistant/history?thread_id=%d" % r["thread_id"]).get_json()["messages"]
        self.assertEqual([m["kind"] for m in msgs], ["doc", "audit"])

    def test_empty_ai_reply_saves_nothing(self):
        before = self.c.get("/api/assistant/threads").get_json()["threads"]
        with mock.patch("routes.main.deepseek_audit", return_value="  "):
            r = self.c.post("/api/assistant", json={"message": INVOICE})
        self.assertEqual(r.status_code, 502)
        after = self.c.get("/api/assistant/threads").get_json()["threads"]
        self.assertEqual(len(before), len(after))


if __name__ == "__main__":
    unittest.main()
