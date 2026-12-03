# 📡 Signals → https://194-242-56-10.sslip.io/m/gh
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from services.customs_check import check, facts_block, fields, is_customs, uscc_valid  # noqa: E402

# 一张填对了的出口报关单（按 OCR 按行拼接后的样子）
GOOD = """中华人民共和国海关出口货物报关单
境内发货人 91320200MA1XYP123X 无锡华茂进出口有限公司    出境关别 上海海关
境外收货人 AL NOOR TRADING LLC    合同协议号 HM2026-018
运输方式 水路运输    提运单号 COSU6123456789
监管方式 一般贸易    征免性质 一般征税
运抵国(地区) 阿联酋    指运港 迪拜(阿联酋)
包装种类 纸制或纤维板制盒/箱    件数 100    毛重(千克) 1250    净重(千克) 1100
成交方式 CIF    运费 502/1200/3    保费 502/0.3/1    杂费
项号 商品编号 商品名称及规格型号 数量及单位 单价/总价/币制
1  6911101900  陶瓷餐具 日用|瓷制|无品牌  1100千克  15.60/15600.00/美元
"""


class CustomsCheckTest(unittest.TestCase):
    def test_detect(self):
        self.assertTrue(is_customs(GOOD))
        self.assertFalse(is_customs("COMMERCIAL INVOICE\nInvoice No.: INV-1\n"))

    def test_uscc_checksum(self):
        # GB 32100-2015 标准文本里的示例代码
        self.assertTrue(uscc_valid("91350100M000100Y43"))
        self.assertFalse(uscc_valid("91350100M000100Y44"))

    def test_good_declaration_has_no_problems(self):
        r = check(GOOD)
        self.assertEqual(r["problems"], [])
        joined = "\n".join(r["facts"])
        self.assertIn("6911101900 为 10 位", joined)
        self.assertIn("运费栏已填", joined)
        self.assertIn("保费栏已填", joined)
        self.assertIn("一般征税", joined)
        self.assertIn("净重 1100 千克 ≤ 毛重 1250 千克", joined)

    def test_inline_blank_between_labels(self):
        f = fields("成交方式 FOB    运费    保费    杂费\n项号 商品编号\n")
        self.assertEqual(f["成交方式"], "FOB")
        self.assertEqual(f["运费"], "")
        self.assertEqual(f["保费"], "")

    def test_fob_with_freight_filled(self):
        t = GOOD.replace("成交方式 CIF", "成交方式 FOB")
        rules = [p["rule"] for p in check(t)["problems"]]
        self.assertEqual(rules.count("R83"), 2)

    def test_cfr_insurance_must_be_blank(self):
        t = GOOD.replace("成交方式 CIF", "成交方式 CFR")
        probs = check(t)["problems"]
        self.assertEqual([p["rule"] for p in probs], ["R83"])
        self.assertIn("保费栏不应填报", probs[0]["text"])

    def test_import_direction_reversed(self):
        t = GOOD.replace("出口货物报关单", "进口货物报关单")
        # 进口 CIF：运费、保费都不该填
        self.assertEqual([p["rule"] for p in check(t)["problems"]].count("R83"), 2)

    def test_header_row_with_values_below(self):
        t = GOOD.replace("成交方式 CIF    运费 502/1200/3    保费 502/0.3/1    杂费\n",
                         "成交方式    运费    保费\nCFR    502/1200/3    /\n")
        self.assertEqual(check(t)["problems"], [])

    def test_header_row_misaligned_is_skipped(self):
        # 表头三栏、值只有两段：不知道空的是哪一栏，不下结论
        t = GOOD.replace("成交方式 CIF    运费 502/1200/3    保费 502/0.3/1    杂费\n",
                         "成交方式    运费    保费\nFOB    502/1200/3\n")
        self.assertFalse(any(p["rule"] == "R83" for p in check(t)["problems"]))

    def test_header_row_aligned_by_column(self):
        # 本机 OCR 的输出：值在栏目名正下方，中间的格子是空的
        t = ("出口货物报关单\n"
             "运费          保费          杂费          随附单证\n"
             "502/1200/3    502/0.3/1\n"
             "出境关别      出口日期      申报日期\n"
             "上海海关                    20260928\n")
        f = fields(t)
        self.assertEqual(f["运费"], "502/1200/3")
        self.assertEqual(f["保费"], "502/0.3/1")
        self.assertNotIn("杂费", f)            # 行尾没值：可能是漏识别，不记成空栏
        self.assertEqual(f["出口日期"], "")     # 右边还有值，说明这一格确实是空的
        self.assertEqual(f["申报日期"], "20260928")

    def test_value_below_on_next_line_not_judged_blank(self):
        # 运费夹在两栏中间没有值，但下一行是数值行：值可能排在下面，不能说它空
        t = "出口货物报关单\n成交方式 CIF 运费 保费\n502/1200/3   502/0.3/1\n"
        self.assertNotIn("运费", fields(t))
        self.assertEqual(check(t)["problems"], [])

    def test_trade_mode_mismatch(self):
        t = GOOD.replace("征免性质 一般征税", "征免性质 进料加工")
        probs = check(t)["problems"]
        self.assertEqual([p["rule"] for p in probs], ["R84"])
        self.assertIn("应为「一般征税」", probs[0]["text"])

    def test_bad_uscc(self):
        t = GOOD.replace("91320200MA1XYP123X", "91320200MA1XYP1230")
        self.assertEqual([p["rule"] for p in check(t)["problems"]], ["R81"])

    def test_short_hs_code(self):
        t = GOOD.replace("6911101900", "691110")
        probs = check(t)["problems"]
        self.assertEqual([p["rule"] for p in probs], ["R82"])
        self.assertIn("只有 6 位", probs[0]["text"])

    def test_net_over_gross(self):
        t = GOOD.replace("净重(千克) 1100", "净重(千克) 1300")
        self.assertEqual([p["rule"] for p in check(t)["problems"]], ["R04"])

    def test_not_customs_gives_empty_block(self):
        self.assertEqual(facts_block("COMMERCIAL INVOICE\nTotal Amount: USD 100\n"), "")
        self.assertIn("报关单填制项", facts_block(GOOD))


class CustomsGraphTest(unittest.TestCase):
    def test_customs_in_consistency_graph(self):
        from services.consistency import build_graph
        packing = ("PACKING LIST\nConsignee: AL NOOR TRADING LLC\nTotal Packages: 100 CARTONS\n"
                   "Gross Weight: 1,250.00 KGS\nNet Weight: 1,050.00 KGS\n")
        invoice = "COMMERCIAL INVOICE\nInvoice No.: INV-1\nConsignee: AL NOOR TRADING LLC\nTrade Terms: CIF DUBAI\n"
        g = build_graph([GOOD, packing, invoice])
        self.assertIn("报关单", [d["label"] for d in g["docs"]])
        edges = {(e["key"], e["a_label"], e["b_label"]): e for e in g["edges"] if e["b_label"] == "报关单"}
        # 一行挤好几栏也不能串：件数只取到 100
        self.assertEqual(edges[("packages", "装箱单", "报关单")]["b_raw"], "100")
        self.assertEqual(edges[("packages", "装箱单", "报关单")]["status"], "ok")
        self.assertEqual(edges[("net_weight", "装箱单", "报关单")]["status"], "conflict")
        self.assertEqual(edges[("net_weight", "装箱单", "报关单")]["rule"], "R86")
        # 收货人跳过装箱单，直接和发票比
        self.assertEqual(edges[("consignee", "商业发票", "报关单")]["status"], "ok")
        # 中文填的港口、发货人不进图
        self.assertFalse(any(k in ("port_discharge", "shipper") for k, _, _ in edges))


if __name__ == "__main__":
    unittest.main()
