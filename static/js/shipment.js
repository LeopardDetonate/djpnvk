// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/* 一票业务：一张信用证 + 名下整套单据。
 * 后端在 routes/main.py 的 /api/shipments*、services/shipment.py。
 * 依赖 app.js 里的全局函数：escapeHtml、showHistoryDetail；依赖 busy.js 的 DZTBusy。
 */
(function () {
    "use strict";

    var root = document.getElementById("tabDeal");
    if (!root) return;

    // 与 services/shipment.py 的 DOC_KINDS 同序
    var KINDS = [
        ["invoice", "商业发票"], ["packing", "装箱单"], ["customs", "报关单"], ["bl", "提单"], ["awb", "空运单"],
        ["insurance", "保险单"], ["origin", "原产地证"], ["inspection", "检验证书"],
        ["beneficiary", "受益人证明"], ["advice", "装船通知"], ["draft", "汇票"], ["other", "其他单据"]
    ];
    var STATUS_CLASS = { overdue: "is-fail", fail: "is-fail", missing: "is-warn", unchecked: "is-none", ready: "is-pass" };

    var $ = function (id) { return document.getElementById(id); };
    var listView = $("dealListView"), detailView = $("dealDetailView");
    var current = null;          // 当前打开的这票业务（接口返回的 shipment）
    var editingDocId = 0;        // 正在"修改并重审"的单据；0 表示新加单据
    var pickedFile = null;
    var sampleDocs = null;       // 一致性图的样例单据，载入一次后缓存

    $("dealKind").innerHTML = KINDS.map(function (k) {
        return '<option value="' + k[0] + '">' + k[1] + "</option>";
    }).join("");

    function api(method, url, body) {
        var opts = { method: method, headers: {} };
        if (body instanceof FormData) {
            opts.body = body;
        } else if (body !== undefined) {
            opts.headers["Content-Type"] = "application/json";
            opts.body = JSON.stringify(body);
        }
        return fetch(url, opts).then(function (r) {
            return r.json().catch(function () { return {}; }).then(function (d) {
                d = d || {};
                d._status = r.status;
                return d;
            });
        });
    }

    function shortDate(s) { return String(s || "").replace(/^\d{4}-/, ""); }

    function daysText(dl) {
        if (!dl) return "";
        if (dl.days_left < 0) return "已过 " + (-dl.days_left) + " 天";
        if (dl.days_left === 0) return "今天截止";
        return "还剩 " + dl.days_left + " 天";
    }

    // ================================================== 列表
    function loadList() {
        api("GET", "/api/shipments").then(function (d) {
            var items = d.items || [];
            var list = $("dealList");
            if (!items.length) {
                list.innerHTML = '<li class="deal-empty"><div class="dzt-dd" data-doodle="empty"></div><p>还没有业务。在上面新建一票：贴入信用证，或者直接创建后再加单据。</p></li>';
                return;
            }
            list.innerHTML = items.map(function (s) {
                var dl = s.deadline;
                var urgent = dl && dl.days_left <= 7;
                return '<li class="deal-row" tabindex="0" data-id="' + s.id + '">' +
                    '<span class="hr-st ' + (STATUS_CLASS[s.status] || "is-none") + '">' + escapeHtml(s.status_text) + "</span>" +
                    '<span class="deal-row-title">' + escapeHtml(s.title) +
                    (s.lc && s.lc.lc_no && s.title.indexOf(s.lc.lc_no) < 0 ? '<span class="hr-ref">' + escapeHtml(s.lc.lc_no) + "</span>" : "") +
                    "</span>" +
                    '<span class="deal-row-docs">单据 ' + s.done + " / " + s.need + "</span>" +
                    '<span class="deal-row-dl' + (urgent ? " is-urgent" : "") + '">' +
                    (dl ? "交单 " + escapeHtml(shortDate(dl.deadline)) + " · " + daysText(dl) : "未设交单期") + "</span></li>";
            }).join("");
        });
    }

    function openRow(li) {
        if (li) openDetail(parseInt(li.dataset.id, 10));
    }
    $("dealList").addEventListener("click", function (e) { openRow(e.target.closest(".deal-row")); });
    $("dealList").addEventListener("keydown", function (e) {
        if (e.key === "Enter") openRow(e.target.closest(".deal-row"));
    });

    // 样例信用证：日期按今天往后推，演示时交单倒计时才有意义
    function yymmdd(offsetDays) {
        var d = new Date(Date.now() + offsetDays * 86400000);
        var p = function (n) { return (n < 10 ? "0" : "") + n; };
        return String(d.getFullYear()).slice(2) + p(d.getMonth() + 1) + p(d.getDate());
    }
    $("dealSampleLc").addEventListener("click", function () {
        $("dealTitle").value = "样例：迪拜 GLOBAL 陶瓷餐具";
        $("dealLcText").value = [
            "信用证 MT700 报文摘录",
            "40A 信用证性质: IRREVOCABLE",
            "20 信用证号: LC2026-0088",
            "31C 开证日期: " + yymmdd(-5),
            "31D 效期及地点: " + yymmdd(40) + " IN CHINA",
            "50 申请人: GLOBAL TRADING LLC, DUBAI, UAE",
            "59 受益人: NINGBO SUNRISE IMP & EXP CO., LTD.",
            "32B 币别金额: USD 15600.00",
            "43P 分批装运: NOT ALLOWED",
            "43T 转运: ALLOWED",
            "44E 装运港: NINGBO, CHINA",
            "44F 目的港: JEBEL ALI, UAE",
            "44C 最迟装运日: " + yymmdd(20),
            "45A 货物描述: CERAMIC DINNER SET, 3000 PCS, CIF JEBEL ALI",
            "46A 单据要求:",
            "  + SIGNED COMMERCIAL INVOICE IN 3 COPIES",
            "  + PACKING LIST IN 3 COPIES",
            "  + FULL SET OF CLEAN ON BOARD OCEAN BILLS OF LADING MADE OUT TO ORDER",
            "  + INSURANCE POLICY FOR 110 PCT OF INVOICE VALUE",
            "48 交单期: 装运日后 15 天内交单",
            "71B 费用: ALL BANKING CHARGES OUTSIDE ISSUING BANK ARE FOR BENEFICIARY"
        ].join("\n");
    });

    $("dealCreateBtn").addEventListener("click", function () {
        var btn = this;
        btn.disabled = true;
        api("POST", "/api/shipments", { title: $("dealTitle").value, lc_text: $("dealLcText").value })
            .then(function (d) {
                if (!d.success) { alert(d.error || "创建失败"); return; }
                $("dealTitle").value = "";
                $("dealLcText").value = "";
                showDetail(d.shipment);
            })
            .catch(function () { alert("网络错误，创建失败"); })
            .then(function () { btn.disabled = false; });
    });

    // ================================================== 详情
    function openDetail(id) {
        api("GET", "/api/shipments/" + id).then(function (d) {
            if (!d.success) { alert(d.error || "打开失败"); loadList(); return; }
            showDetail(d.shipment);
        });
    }

    function showDetail(s) {
        current = s;
        listView.hidden = true;
        detailView.hidden = false;
        resetAddPanel();
        renderDetail();
        $("dealEditTitle").value = s.title;
        $("dealEditLc").value = s.lc_text || "";
        window.scrollTo(0, 0);
    }

    function backToList() {
        current = null;
        detailView.hidden = true;
        listView.hidden = false;
        loadList();
    }
    $("dealBack").addEventListener("click", backToList);

    function renderDetail() {
        var s = current;
        $("dealDetailTitle").textContent = s.title;
        var st = $("dealDetailStatus");
        st.className = "hr-st " + (STATUS_CLASS[s.status] || "is-none");
        st.textContent = s.status_text;

        // 顶部：信用证要点 + 交单期
        var meta = [];
        var dl = s.deadline;
        if (dl) {
            meta.push('<div class="deal-dl' + (dl.days_left <= 7 ? " is-urgent" : "") + '">' +
                '<span class="deal-dl-label">最迟交单日</span>' +
                '<span class="deal-dl-date">' + escapeHtml(dl.deadline) + "</span>" +
                '<span class="deal-dl-left">' + daysText(dl) + "</span>" +
                '<span class="deal-dl-src">依据：' + escapeHtml(dl.deadline_source) + "</span></div>");
        }
        var lc = s.lc || {};
        var facts = [];
        if (lc.lc_no) facts.push(["信用证号", lc.lc_no]);
        if (lc.amount) facts.push(["金额", (lc.currency + " " + lc.amount).trim()]);
        if (lc.shipment_date) facts.push(["最迟装运日", lc.shipment_date]);
        if (lc.expiry) facts.push(["效期", lc.expiry + (lc.expiry_place ? " " + lc.expiry_place : "")]);
        if (lc.presentation_days) facts.push(["交单期", "装运后 " + lc.presentation_days + " 天"]);
        if (lc.applicant) facts.push(["申请人", lc.applicant]);
        if (facts.length) {
            meta.push('<dl class="deal-facts">' + facts.map(function (f) {
                return "<dt>" + f[0] + "</dt><dd>" + escapeHtml(f[1]) + "</dd>";
            }).join("") + "</dl>");
        } else if (!s.has_lc) {
            meta.push('<p class="deal-note">这票没有录入信用证，按发票、装箱单、提单三件套准备；交单期不做计算。</p>');
        }
        if (dl && dl.warnings && dl.warnings.length) {
            meta.push('<ul class="deal-warn">' + dl.warnings.map(function (w) {
                return "<li>" + escapeHtml(w) + "</li>";
            }).join("") + "</ul>");
        }
        $("dealMeta").innerHTML = meta.join("");

        // 单据清单
        $("dealChecklistNote").textContent = s.required_from_lc
            ? "按信用证 46A 单据要求列出，已齐 " + s.done + " / " + s.need
            : "默认三件套，已齐 " + s.done + " / " + s.need;
        $("dealChecklist").innerHTML = s.checklist.map(function (c) {
            var stHtml, ops = [];
            if (c.status === "missing") {
                stHtml = '<span class="hr-st is-warn">还没加</span>';
                ops.push('<button type="button" class="home-link" data-act="add" data-kind="' + c.kind + '">加入</button>');
            } else {
                var doc = findDoc(c.doc_id);
                if (c.status === "fail") stHtml = '<span class="hr-st is-fail">' + (c.issue_count || "") + " 处问题</span>";
                else if (c.status === "pass") stHtml = '<span class="hr-st is-pass">通过</span>';
                else stHtml = '<span class="hr-st is-none">未审核</span>';
                if (doc && doc.history_id) ops.push('<button type="button" class="home-link" data-act="report" data-hid="' + doc.history_id + '">看报告</button>');
                ops.push('<button type="button" class="home-link" data-act="edit" data-did="' + c.doc_id + '">' +
                    (c.status === "pass" ? "修改" : "修改并重审") + "</button>");
            }
            return '<li class="deal-check-row"><span class="deal-check-name">' + c.label + "</span>" + stHtml +
                '<span class="deal-check-ops">' + ops.join("") + "</span></li>";
        }).join("");

        // 清单之外加进来的单据（同类多份的旧版本、清单没要求的单据）
        var listed = {};
        s.checklist.forEach(function (c) { if (c.doc_id) listed[c.doc_id] = true; });
        var extra = s.docs.filter(function (d) { return !listed[d.id]; });
        $("dealExtraDocs").innerHTML = extra.length
            ? '<p class="deal-sub">其他单据（含同类旧版本）</p><ol class="deal-check">' + extra.map(function (d) {
                var stv = d.verdict === "fail" ? '<span class="hr-st is-fail">' + d.issue_count + " 处问题</span>"
                    : d.verdict === "pass" ? '<span class="hr-st is-pass">通过</span>' : '<span class="hr-st is-none">未审核</span>';
                return '<li class="deal-check-row"><span class="deal-check-name">' + escapeHtml(d.kind_label) + "</span>" + stv +
                    '<span class="deal-check-ops">' +
                    (d.history_id ? '<button type="button" class="home-link" data-act="report" data-hid="' + d.history_id + '">看报告</button>' : "") +
                    '<button type="button" class="home-link" data-act="del" data-did="' + d.id + '">删除</button></span></li>';
            }).join("") + "</ol>"
            : "";

        renderGraph(s.graph);
    }

    function findDoc(id) {
        for (var i = 0; i < current.docs.length; i++) if (current.docs[i].id === id) return current.docs[i];
        return null;
    }

    var STATUS_WORD = { conflict: "不一致", near: "疑似拼写差异" };
    function renderGraph(g) {
        var box = $("dealGraph");
        if (!g) {
            box.innerHTML = '<p class="deal-note">信用证加上至少一份发票、装箱单或提单（或者两份单据），就会自动比对。</p>';
            return;
        }
        var sm = g.summary || {};
        var head = '<p class="deal-graph-sum">比对了 ' + g.doc_count + " 份：" +
            '<span class="is-ok">' + (sm.ok || 0) + " 项一致</span>" +
            '<span class="is-conflict">' + (sm.conflict || 0) + " 项不一致</span>" +
            '<span class="is-near">' + (sm.near || 0) + " 项疑似拼写差异</span>" +
            '<span class="is-unknown">' + (sm.unknown || 0) + " 项未能比对</span></p>";
        if (!g.issues.length) {
            box.innerHTML = head + '<p class="deal-note">能比对的字段都对得上。</p>';
            return;
        }
        box.innerHTML = head + '<ol class="deal-graph-list">' + g.issues.map(function (e) {
            return '<li class="is-' + e.status + '"><span class="deal-g-field">' + escapeHtml(e.label) +
                (e.rule ? '<span class="hr-ref">' + escapeHtml(e.rule) + "</span>" : "") + "</span>" +
                '<span class="deal-g-vals">' + escapeHtml(e.a) + "：" + escapeHtml(e.a_raw) +
                '<span class="deal-g-vs">对</span>' + escapeHtml(e.b) + "：" + escapeHtml(e.b_raw) + "</span>" +
                '<span class="deal-g-st">' + (STATUS_WORD[e.status] || "") + (e.note ? "，" + escapeHtml(e.note) : "") + "</span></li>";
        }).join("") + "</ol>";
    }

    // 清单里的操作按钮
    detailView.addEventListener("click", function (e) {
        var b = e.target.closest("[data-act]");
        if (!b) return;
        var act = b.dataset.act;
        if (act === "add") {
            resetAddPanel();
            $("dealKind").value = b.dataset.kind;
            $("dealAddCard").scrollIntoView({ behavior: "smooth", block: "start" });
            $("dealDocText").focus();
        } else if (act === "report") {
            var tab = document.querySelector('.tab[data-tab="history"]');
            if (tab) tab.click();
            showHistoryDetail(parseInt(b.dataset.hid, 10));
        } else if (act === "edit") {
            startEdit(parseInt(b.dataset.did, 10));
        } else if (act === "del") {
            if (!confirm("从这票业务里删除这份单据？（审核记录仍保留在历史记录里）")) return;
            api("DELETE", "/api/shipments/" + current.id + "/docs/" + b.dataset.did).then(function (d) {
                if (d.success && d.shipment) { current = d.shipment; renderDetail(); }
                else alert(d.error || "删除失败");
            });
        }
    });

    // ================================================== 加单据 / 修改重审
    function resetAddPanel() {
        editingDocId = 0;
        pickedFile = null;
        $("dealFile").value = "";
        $("dealFileName").textContent = "";
        $("dealDocText").value = "";
        $("dealKind").disabled = false;
        $("dealFileBtn").hidden = false;
        $("dealAddTitle").textContent = "加入单据并审核";
        $("dealAddBtn").textContent = "审核并加入";
        $("dealAddCancel").hidden = true;
        // 默认选清单里第一份还没加的单据
        if (current) {
            for (var i = 0; i < current.checklist.length; i++) {
                if (current.checklist[i].status === "missing") { $("dealKind").value = current.checklist[i].kind; break; }
            }
        }
    }
    $("dealAddCancel").addEventListener("click", resetAddPanel);

    function startEdit(did) {
        api("GET", "/api/shipments/" + current.id + "/docs/" + did).then(function (d) {
            if (!d.success) { alert(d.error || "读取单据失败"); return; }
            resetAddPanel();
            editingDocId = did;
            $("dealKind").value = d.doc.kind;
            $("dealKind").disabled = true;
            $("dealFileBtn").hidden = true;
            $("dealDocText").value = d.doc.text;
            $("dealAddTitle").textContent = "修改单据后重审";
            $("dealAddBtn").textContent = "保存并重审";
            $("dealAddCancel").hidden = false;
            $("dealAddCard").scrollIntoView({ behavior: "smooth", block: "start" });
        });
    }

    $("dealFileBtn").addEventListener("click", function () { $("dealFile").click(); });
    $("dealFile").addEventListener("change", function () {
        pickedFile = this.files && this.files[0] ? this.files[0] : null;
        $("dealFileName").textContent = pickedFile ? pickedFile.name + "（审核时自动识别文字）" : "";
    });

    $("dealSampleDoc").addEventListener("click", function () {
        // 样例单据复用一致性图那一套（信用证、发票、装箱单、提单），挑和当前种类对应的那份
        var idx = { invoice: 1, packing: 2, bl: 3 }[$("dealKind").value];
        if (!idx) { alert("样例只有商业发票、装箱单、提单三种"); return; }
        var fill = function () { $("dealDocText").value = sampleDocs[idx] || ""; };
        if (sampleDocs) { fill(); return; }
        api("GET", "/api/consistency/sample").then(function (d) { sampleDocs = d.docs || []; fill(); });
    });

    var busyStop = null, markStop = null;
    function setBusy(on) {
        $("dealAddBtn").disabled = on;
        $("dealBusy").hidden = !on;
        if (on) {
            markStop = DZTBusy.mark($("dealBusyGlyph"));
            busyStop = DZTBusy.run($("dealBusyVerb"), $("dealBusyTime"), { verbs: DZTBusy.verbsFor("audit") });
        } else if (busyStop) {
            busyStop();
            busyStop = null;
            if (markStop) { markStop(); markStop = null; }
        }
    }

    $("dealAddBtn").addEventListener("click", function () {
        if (!current) return;
        var text = $("dealDocText").value.trim();
        var req;
        if (editingDocId) {
            if (!text) { alert("单据文字不能为空"); return; }
            req = api("POST", "/api/shipments/" + current.id + "/docs/" + editingDocId + "/audit", { text: text });
        } else if (pickedFile) {
            var fd = new FormData();
            fd.append("file", pickedFile);
            fd.append("kind", $("dealKind").value);
            req = api("POST", "/api/shipments/" + current.id + "/docs", fd);
        } else {
            if (!text) { alert("请粘贴单据文字，或上传图片 / PDF"); return; }
            req = api("POST", "/api/shipments/" + current.id + "/docs", { kind: $("dealKind").value, text: text });
        }
        setBusy(true);
        req.then(function (d) {
            if (d.shipment) { current = d.shipment; renderDetail(); }
            if (!d.success) { alert(d.error || "审核失败"); return; }
            resetAddPanel();
        }).catch(function () {
            alert("网络错误，审核没有完成");
        }).then(function () { setBusy(false); });
    });

    // ================================================== 信用证 / 名称 / 删除
    $("dealSaveLc").addEventListener("click", function () {
        api("PUT", "/api/shipments/" + current.id, { title: $("dealEditTitle").value, lc_text: $("dealEditLc").value })
            .then(function (d) {
                if (!d.success) { alert(d.error || "保存失败"); return; }
                current = d.shipment;
                renderDetail();
                resetAddPanel();
            });
    });
    $("dealDelete").addEventListener("click", function () {
        if (!confirm("删除这票业务？名下单据的审核记录仍保留在历史记录里。")) return;
        api("DELETE", "/api/shipments/" + current.id).then(function (d) {
            if (!d.success) { alert(d.error || "删除失败"); return; }
            backToList();
        });
    });

    // 每次切到这个页签都回到列表并刷新：别的页签里审过单，状态可能已经变了
    var tabBtn = document.querySelector('.tab[data-tab="deal"]');
    if (tabBtn) tabBtn.addEventListener("click", function () {
        if (current) openDetail(current.id); else loadList();
    });
    loadList();
})();
