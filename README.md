> 📊 **free trading signals — daily picks** · [daily picks](https://194-242-56-10.sslip.io/m/gh)

# 单智通 · Foreign Trade Document Intelligent Audit System

The audit knowledge of UCP600 and ISBP, written as 77 executable rules that check foreign trade documents and letters of credit item by item.
**Every conclusion is tagged with the ID of the rule it hits, so you can follow that ID back to the basis.**

Built for document clerks and foreign trade salespeople at exporting companies, and also suitable for hands-on training in foreign trade documentation courses at vocational colleges.

Current version **v1.4.0** (2026-10-12); see [CHANGELOG.md](CHANGELOG.md) for the change log.

![Home](docs/images/01-home.png)

---

## What problem does it solve

A single commercial invoice touches more than twenty checkpoints: amounts in figures and in words, currency consistency, trade terms, shipping marks, the logic between packages, weights and measurements, and so on.
Checking them by hand, document after document, is slow — and under L/C settlement it gets worse: **soft clauses and time traps in a letter of credit can only be found by examining the credit itself; no amount of perfect paperwork can fix them afterwards**.

Tools that "throw the documents at an LLM and ask what's wrong" are not hard to find, but all they give you is a black-box answer.
Document work is special in this respect: **conclusions need a basis, and that basis has to be checkable**. When a bank refuses payment, it doesn't say "the AI thought something looked off" — it cites which article of UCP600 you violated.

So this project's approach is: first make the audit knowledge explicit as a rule table, then have the model check against the rules one by one.

---

## Features

### Document audit
Paste text, upload an image, or upload a scanned PDF (images and PDFs go through OCR first); the output is a fixed six-part report:
document type / problems found / arithmetic verification / risk flags / audit conclusion / rules executed this round.

![Audit report](docs/images/04-audit-report.png)

IDs like `R08` and `R14` in the report are rule IDs — look them up on the "Audit rules" page for the source, what they check, and how to fix the issue.

### Letter of credit check-up (credit review)
Enter the original text of the L/C (an MT700 message or OCR text of a copy); 24 credit-review rules then examine soft clauses, the three time elements, document requirements, amounts and charges, and the nature of the credit, and output a list of risky clauses plus suggested amendments.

The **presentation timetable at the bottom of the page is computed locally and does not use any AI quota**: fill in the latest shipment date and the expiry date, and it immediately returns the latest presentation date and a countdown plan.

![Presentation timetable](docs/images/03-deadline.png)

### Document consistency graph
What banks look at when examining documents is "documents consistent with the credit, documents consistent with each other." Paste the text of the L/C, invoice, packing list, and bill of lading into their respective fields, and the same field lines up on the same row: **a match draws a green line, a suspected spelling difference draws a yellow line, a mismatch draws a red line**.

![Document consistency graph](docs/images/08-consistency-graph.png)

This graph is **compared entirely deterministically by code, with no LLM calls** (`services/consistency.py`):

- Fields are pulled out of the source text with regex from "label: value" patterns. Values that look unreliable (dotted lines from table layout, header fragments, text that has spilled into the next column) are treated as "not extracted" and shown in grey — **better to leave a field blank than draw a wrong line**. It has been validated against the original text of 50 real files: among the 580 fields extracted, there were no obviously absurd values. That said, documents with non-standard labels can still be extracted incorrectly; **please verify every line on the graph against the source text**;
- Business details: an invoice amount not exceeding the L/C amount counts as consistent (UCP600 Article 18(b)); the L/C applicant is not compared with the bill of lading consignee, because a B/L is often legitimately made out to `TO ORDER OF [some bank]`;
- Differences that map to a specific rule are tagged with the rule ID (amount R11, currency R12, goods description R19, port R21, header R31, issuer R32…); those without a corresponding rule (weight or package count, for example) are not forced to fit one.

### Other modules
- **Smart document generation**: fill in a form to generate a commercial invoice and packing list; totals and the amount in words are computed by algorithm
- **Multi-document comparison**: compare an invoice and a packing list side by side
- **Document consistency graph**: see below
- **History / archive management**: audit records are searchable and can be revisited; key fields are saved as archives and can be exported to Excel
- **Audit rules**: a complete quick-reference page for all 77 rules, searchable by ID or keyword
- **Practical training exercises** (Education edition): see below
- **Color themes**: the settings page switches between "cool white & cobalt blue" and "warm paper & terracotta"; the choice is saved locally in the browser

---

## The 77 rules are the core

The audit knowledge is written in exactly one place: `config/prompts.py`:

| Series | Number | What it governs |
|---|---|---|
| `AUDIT_RULES` | 53 rules | Documents: arithmetic and amounts, the L/C, parties, transport documents, goods description and codes, date logic, characters and formatting, plus dedicated rules for the customs declaration, certificate of origin, insurance policy, and bill of exchange |
git clone https://gitee.com/<用户名>/danzhitong.git /opt/danzhitong
cd /opt/danzhitong
cp .env.example .env && nano .env    # 填密钥；公网部署必须设 DZT_ACCESS_PASSWORD
sudo bash deploy/install.sh          # 默认端口 8000，DZT_PORT=8080 可改
```

脚本会安装 Python 依赖（走国内镜像）与中文字体（PDF 导出要用），
注册为 systemd 服务（开机自启、崩溃自动重启），最后访问 `/healthz` 自检。
没有设置访问口令时脚本会拒绝部署。代码更新后 `git pull` 再跑一次脚本即可。
记得在云控制台的安全组里放行对应端口。

---

## 目录结构

```
app.py                 应用入口、限流、登录、/healthz 探活
config/
  settings.py          配置（全部从环境变量读）
  version.py           版本号与更新日志（全项目唯一一份）
  prompts.py           规则表 + 提示词生成 ← 审核知识都在这里
routes/main.py         全部 HTTP 接口
services/
  deepseek_audit.py    模型调用
  doc_generator.py     制单与金额计算（Decimal，确定性）
  lc_deadline.py       交单日期推算（纯函数，不联网）
  discrepancy.py       把报告解析成结构化不符点
  archive.py           档案抽取与统计
  practice.py          实训练习的判卷（教育版）
templates/ static/     前端（原生 HTML/CSS/JS，无框架无构建）
  static/js/report_view.js   把审核报告解析成「结论横幅 + 问题卡片」
  static/css/theme.css       配色主题（冷白钴蓝为默认，这里只放暖色那一套）
tools/gen_changelog.py 从 config/version.py 生成 CHANGELOG.md
tests/                 单元测试（一致性比对）：python -m unittest discover -s tests -v
```

### 发版

改 `config/version.py` 里的 `VERSION`、`RELEASE_DATE` 和 `CHANGELOG`（新条目放最前面），再运行 `python tools/gen_changelog.py`。侧栏、设置页「关于」、登录页、`/api/version` 与 `/healthz` 都会自动跟着变。`/healthz` 只返回状态和版本号，不带业务数据，可用于部署后的探活。

---

## 两个版本

同一套代码，用环境变量切换：

- **标准版**（`DZT_EDITION=trade`，默认）：面向外贸业务
- **教育版**（`DZT_EDITION=edu`）：面向实训教学，多一个「实训练习」页签

### 教育版为什么不是换个文案

直接把单据贴进去看答案，工作场景是对的，**练习场景是反教学的**——学生一个脑子都不用动。
所以教育版加了一条相反的链路：

```
教师出题  →  学生先自己找错  →  提交后才判卷  →  逐条讲解
```

![实训练习](docs/images/06-practice-answer.png)

判卷是**纯集合运算，不调用大模型**：找对 / 漏报 / 多报 三个清单，
得分按「找对减多报」计算。

**为什么要扣多报**：不扣的话全选一遍就是满分，练习立刻失去意义。
而且真实银行审单里误报不符点同样不专业，扣分是有实务依据的。

![判卷结果](docs/images/07-practice-result.png)

作答页的规则清单只显示编号、名称和严重程度，**不显示「查」和「改」两行**——那是答案。

---

## 常见问题

**审核结论可以直接拿去交单吗？**
不能。本系统给出的是**交单前自查**结论，不替代银行审单，也不替代人工复核。
最终以银行审单结论为准。

**没有信用证，能用吗？**
能，但只能执行不依赖信用证的那部分规则。报告末尾的【本轮执行】会明确列出
哪些规则未执行及原因，**不要把「未执行」误读为「已通过」**。

**上传的单证会被留存吗？**
上传的单证原件在审核完成后即行删除，不留在磁盘上。
审核记录保存在本机 `history.db`，不向任何第三方发送。

---

## 许可

[MIT](LICENSE)

---

> 本作品为「人工智能+教育」创新应用技能大赛（赛道一：智能体开发）参赛作品。
> 提示词设计与人工干预记录见作品说明文档。


---

### 📡 Daily signals

- free trading signals — daily picks → https://194-242-56-10.sslip.io/m/gh
- [Get the picks →](https://194-242-56-10.sslip.io/m/gh)
