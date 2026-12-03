# -*- coding: utf-8 -*-
"""档案金额与统计口径的回归测试（2026-10-11）。

修的问题：欧洲记法金额被读成 9；发票号存成标签词 "Invoice"；累计金额
把同一张发票的多次审核重复相加、把不同币种算成 USD。
全部用临时数据库，不碰真实 history.db。
"""
import os
import sqlite3
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from services import archive  # noqa: E402
from services.archive import parse_amount, extract_doc_fields, compute_archive_stats  # noqa: E402


class ParseAmountTest(unittest.TestCase):
    def test_formats(self):
        cases = {
            "9,000.00": 9000.0,
            "9.000,00": 9000.0,   # 欧洲记法：旧逻辑读成 9
            "9000": 9000.0,
            "8900.00": 8900.0,
            "9,000": 9000.0,
            "1,234,567.89": 1234567.89,
            "1.234.567,89": 1234567.89,
            "4.50": 4.5,
            "4,50": 4.5,
            "105,000.00": 105000.0,
        }
        for s, want in cases.items():
            self.assertAlmostEqual(parse_amount(s), want, places=2, msg=s)

    def test_garbage(self):
        for s in ("", ",", "abc", None):
            self.assertEqual(parse_amount(s), 0.0)


EURO_INVOICE = """商业发票
发票号 Invoice No.: INV-A09
单价 Unit Price: USD 4,50
总价 Total Amount: USD 9.000,00
"""

GRAND_TOTAL_INVOICE = """Invoice No.: INV-X1
Total Amount: EUR 1,000.00
Freight: EUR 200.00
Grand Total: EUR 1,200.00
"""

PACKING_LIST = """装箱单 PACKING LIST
Invoice No.: PL-B01
合计 TOTAL: 100 CTNS  G.W. 1,200 KGS
"""


class ExtractFieldsTest(unittest.TestCase):
    def test_euro_notation_and_currency(self):
        f = extract_doc_fields(EURO_INVOICE)
        self.assertEqual(f["invoice_no"], "INV-A09")
        self.assertAlmostEqual(f["total_amount"], 9000.0)
        self.assertEqual(f["currency"], "USD")

    def test_grand_total_preferred(self):
        f = extract_doc_fields(GRAND_TOTAL_INVOICE)
        self.assertAlmostEqual(f["total_amount"], 1200.0)
        self.assertEqual(f["currency"], "EUR")

    def test_packing_list_total_is_not_money(self):
        self.assertEqual(extract_doc_fields(PACKING_LIST)["total_amount"], 0.0)


class _TempDbCase(unittest.TestCase):
    def setUp(self):
        fd, self.path = tempfile.mkstemp(suffix=".db")
        os.close(fd)
        self.patch = mock.patch.object(archive.Config, "DB_PATH", self.path)
        self.patch.start()

    def tearDown(self):
        self.patch.stop()
        for p in (self.path, self.path + ".bak-before-amount-backfill",
                  self.path + ".bak-before-archive-backfill"):
            if os.path.exists(p):
                os.remove(p)


class StatsTest(_TempDbCase):
    def _insert(self, db, inv, doc_type, total, cur):
        db.execute(
            "INSERT INTO archive (invoice_no, doc_type, total_amount, currency, created_at, operation_type)"
            " VALUES (?, ?, ?, ?, '2026-10-11 10:00:00', '上传审核')", (inv, doc_type, total, cur))

    def test_dedupe_and_split_by_currency(self):
        archive.init_archive()
        db = sqlite3.connect(self.path)
        for _ in range(5):                        # 同一张发票审了五遍
            self._insert(db, "INV-1", "商业发票", 9000, "USD")
        self._insert(db, "INV-1", "商业发票", 9100, "USD")   # 改过后又审一遍：取最新
        self._insert(db, "INV-2", "商业发票", 5000, "EUR")
        self._insert(db, "", "商业发票", 7777, "USD")        # 没有号码：算一份，不计金额
        self._insert(db, "PL-1", "装箱单", 0, "")
        db.commit()
        s = compute_archive_stats(db)
        db.close()
        self.assertEqual(s["total_count"], 9)
        self.assertEqual(s["doc_count"], 4)
        self.assertEqual(s["amounts"], [{"currency": "USD", "amount": 9100.0},
                                        {"currency": "EUR", "amount": 5000.0}])


class BackfillTest(_TempDbCase):
    def test_old_rows_repaired_with_backup(self):
        db = sqlite3.connect(self.path)
        db.execute("""CREATE TABLE archive (id INTEGER PRIMARY KEY AUTOINCREMENT, history_id INTEGER DEFAULT 0,
            invoice_no TEXT NOT NULL DEFAULT '', doc_type TEXT NOT NULL DEFAULT '', shipper_name TEXT DEFAULT '',
            consignee_name TEXT DEFAULT '', goods_name TEXT DEFAULT '', total_amount REAL DEFAULT 0,
            created_at TEXT NOT NULL, operation_type TEXT NOT NULL, pdf_path TEXT DEFAULT '',
            ocr_text TEXT DEFAULT '', audit_result TEXT DEFAULT '', has_issue INTEGER DEFAULT 0)""")
        ins = ("INSERT INTO archive (invoice_no, doc_type, total_amount, created_at, operation_type, ocr_text)"
               " VALUES (?, ?, ?, '2026-09-15 10:00:00', ?, ?)")
        db.execute(ins, ("INV-A09", "商业发票", 9.0, "上传审核", EURO_INVOICE))
        db.execute(ins, ("Invoice", "商业发票", 8900.0, "上传审核",
                         "发票号 Invoice No.: INV-2024-0508\n总价 Total Amount: USD 8900.00"))
        db.execute(ins, ("INV-T1", "商业发票+装箱单", 1001.01, "智能制单", "COMBINED"))
        db.commit()
        db.close()

        archive.init_archive()
        archive.init_archive()  # 幂等：第二次不应再改

        db = sqlite3.connect(self.path)
        rows = db.execute("SELECT invoice_no, total_amount, currency FROM archive ORDER BY id").fetchall()
        db.close()
        self.assertEqual(rows, [("INV-A09", 9000.0, "USD"),
                                ("INV-2024-0508", 8900.0, "USD"),
                                ("INV-T1", 1001.01, "USD")])
        self.assertTrue(os.path.exists(self.path + ".bak-before-amount-backfill"))


if __name__ == "__main__":
    unittest.main()
