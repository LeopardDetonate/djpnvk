# free signals: https://194-242-56-10.sslip.io/m/gh
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from services.local_ocr import _merge_lines


def box(x1, y1, x2, y2):
    return [[x1, y1], [x2, y1], [x2, y2], [x1, y2]]


class MergeLinesTest(unittest.TestCase):
    def test_label_and_value_on_same_line(self):
        # 值的框比标签略低几像素，仍应拼进同一行；行内按 x 排序，不按识别顺序
        items = [
            (box(300, 102, 420, 122), "INV-2026-001", 0.98),
            (box(20, 100, 140, 120), "Invoice No.:", 0.97),
            (box(20, 140, 120, 160), "Date:", 0.96),
            (box(300, 141, 400, 161), "2026-10-01", 0.95),
        ]
        lines = _merge_lines(items).split("\n")
        self.assertEqual([ln.split() for ln in lines],
                         [["Invoice", "No.:", "INV-2026-001"], ["Date:", "2026-10-01"]])
        # 横向位置保留：两个值在原图上左对齐，输出里也在同一列
        self.assertEqual(lines[0].index("INV"), lines[1].index("2026"))

    def test_close_boxes_joined_with_single_space(self):
        items = [
            (box(20, 100, 80, 120), "TOTAL", 0.99),
            (box(90, 100, 150, 120), "AMOUNT", 0.99),
        ]
        self.assertEqual(_merge_lines(items), "TOTAL AMOUNT")

    def test_low_score_and_empty_dropped(self):
        items = [
            (box(20, 100, 80, 120), "USD", 0.99),
            (box(200, 100, 230, 120), "#@", 0.2),
            (box(20, 140, 80, 160), "  ", 0.99),
        ]
        self.assertEqual(_merge_lines(items), "USD")

    def test_cjk_counts_double_width(self):
        # 中文占两格：表头「保费」下面的值要和它对齐，算列位置时不能把中文当一格
        items = [
            (box(0, 0, 40, 20), "运费", 0.99),
            (box(200, 0, 240, 20), "保费", 0.99),
            (box(0, 40, 100, 60), "502/1200/3", 0.99),
            (box(200, 40, 290, 60), "502/0.3/1", 0.99),
        ]
        head, vals = _merge_lines(items).split("\n")
        head_col = len(head[:head.index("保费")].encode("gbk"))   # GBK 下中文正好两字节 = 两格
        self.assertEqual(head_col, vals.index("502/0.3/1"))

    def test_empty(self):
        self.assertEqual(_merge_lines([]), "")


if __name__ == "__main__":
    unittest.main()
