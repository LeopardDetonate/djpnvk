/* 首页对话 + 侧栏「最近」。
 *
 * 单据（图片 / PDF / 粘贴的单据文字）丢进输入框 → 会话里出审核报告 → 接着追问。
 * 图片和 PDF 走 /api/assistant/audit；文字走 /api/assistant，后端认出是一整份单据就审，否则当提问答。
 * 报告的渲染复用 app.js 的 renderMarkdown（标准审核报告会走 report_view.js 的结构化版式），
 * 导出复用 exportPdf / exportDiscrepancy。
 */
(function () {
    var root = document.getElementById("homeChat");
    if (!root) return;

    var $ = function (id) { return document.getElementById(id); };
    var scroll = $("hcScroll"), thread = $("hcThread"), input = $("hcInput"), form = $("hcComposer");
    var filesBox = $("hcFiles"), fileInput = $("hcFile"), sendBtn = $("hcSend");
    var top = $("hcTop"), titleEl = $("hcTitle"), foot = $("hcFoot"), below = $("hcBelow");
    var mask = $("hcDropMask"), recents = $("sbRecents"), search = $("sbSearch");
    var navNew = $("navNew");

    var currentThreadId = null;   // null = 新会话，发第一条时由后端创建
    var sending = false;
    var pendingFile = null;
    var threadsCache = [];

    var MAX_MB = 10;
    var ICON_IMG = '<svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="2"/><circle cx="9" cy="9" r="1.5"/><path d="M20 16l-5-5-9 9"/></svg>';
    var ICON_PDF = '<svg viewBox="0 0 24 24"><path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z"/><path d="M14 3.5V8h4.5"/></svg>';
    var ICON_TXT = '<svg viewBox="0 0 24 24"><path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z"/><path d="M14 3.5V8h4.5M9 13h6M9 16.5h4"/></svg>';

    function esc(s) { return escapeHtml(String(s == null ? "" : s)); }

    // ------------------------------------------------------------ 布局状态
    function setEmpty(empty) {
        root.classList.toggle("is-empty", empty);
        foot.hidden = empty;
        below.hidden = !empty;
    }
    function scrollBottom() { scroll.scrollTop = scroll.scrollHeight; }
    function setTitle(t) {
        top.hidden = !t;
        titleEl.textContent = t || "";
    }

    // ------------------------------------------------------------ 消息
    function fileChip(name, type, sizeText) {
        var icon = type === "pdf" ? ICON_PDF : type === "text" ? ICON_TXT : ICON_IMG;
        var kind = type === "pdf" ? "PDF" : type === "text" ? "文字" : "图片";
        return '<div class="hc-file"><span class="hc-thumb">' + icon + '</span><span>' +
            '<span class="hc-fn">' + esc(name) + '</span>' +
            '<span class="hc-fm">' + kind + (sizeText ? " · " + esc(sizeText) : type === "text" ? "" : " · 本机识别") +
            "</span></span></div>";
    }

    function addUser(html) {
        var el = document.createElement("div");
        el.className = "hc-u";
        el.innerHTML = html;
        thread.appendChild(el);
        setEmpty(false);
        scrollBottom();
        return el;
    }

    function addUserText(text) {
        return addUser('<div class="hc-bubble">' + esc(text) + "</div>");
    }

    function addUserDoc(doc) {
        return addUser(fileChip(doc.name || "单据", doc.type) +
            (doc.note ? '<div class="hc-bubble">' + esc(doc.note) + "</div>" : ""));
    }

    function addAssistant(html, cls) {
        var el = document.createElement("div");
        el.className = "hc-a" + (cls ? " " + cls : "");
        el.innerHTML = html;
        thread.appendChild(el);
        setEmpty(false);
        scrollBottom();
        return el;
    }

    function addReply(markdown) {
        var el = addAssistant('<div class="result-body hc-md"></div>');
        el.firstChild.innerHTML = renderMarkdown(markdown || "");
        return el;
    }

    function addError(msg) {
        return addAssistant('<div class="hc-errbox"><div class="dzt-dd hc-errart" data-doodle="error" aria-hidden="true"></div><p class="hc-err">' + esc(msg) + "</p></div>");
    }

    function addReport(r) {
        var el = addAssistant('<div class="result-body hc-report"></div>' +
            '<div class="hc-acts">' +
            '<button type="button" data-act="copy"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/></svg>复制</button>' +
            '<button type="button" data-act="pdf"><svg viewBox="0 0 24 24"><path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 20h14"/></svg>导出 PDF</button>' +
            (r.verdict === "fail" ? '<button type="button" data-act="disc"><svg viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/></svg>不符点清单</button>' : "") +
            "</div>");
        el.querySelector(".hc-report").innerHTML = renderMarkdown(r.report || "");
        el.querySelector(".hc-acts").addEventListener("click", function (e) {
            var b = e.target.closest("button");
            if (!b) return;
            var act = b.dataset.act;
            if (act === "copy") {
                copyText(r.report || "", b);
            } else if (act === "pdf") {
                exportPdf(r.report || "", r.title || "审核报告", r.title || "审核报告");
            } else if (act === "disc") {
                // 不符点清单的抬头要从单据原文里抽，原文在历史记录里
                fetch("/api/history/" + r.record_id)
                    .then(function (x) { return x.json(); })
                    .then(function (d) { exportDiscrepancy(r.report || "", (d && (d.ocr_text || (d.record && d.record.ocr_text))) || ""); })
                    .catch(function () { exportDiscrepancy(r.report || "", ""); });
            }
        });
        return el;
    }

    function copyText(text, btn) {
        var done = function () {
            var old = btn.lastChild.textContent;
            btn.lastChild.textContent = "已复制";
            setTimeout(function () { btn.lastChild.textContent = old; }, 1400);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(done, function () {});
        }
    }

    // 等待：小的「写写写」图标 + 动词 + 用时；审单通常要几十秒，等过 6 秒就在上方换成大图
    var busyStops = [], busyEl = null, bigTimer = null;
    var BIG_AFTER = 6000;
    function showBusy(kind) {
        busyEl = addAssistant('<div class="hc-big" hidden></div><div class="hc-busy"><span class="busy-glyph-wrap"></span>' +
            '<span class="busy-verb"></span><span class="busy-time"></span></div>');
        var markEl = busyEl.querySelector(".busy-glyph-wrap");
        busyStops.push(DZTBusy.mark(markEl, "mini"));
        busyStops.push(DZTBusy.run(busyEl.querySelector(".busy-verb"), busyEl.querySelector(".busy-time"),
            { verbs: DZTBusy.verbsFor(kind) }));
        if (kind === "audit") {
            bigTimer = setTimeout(function () {
                if (!busyEl) return;
                var big = busyEl.querySelector(".hc-big");
                big.hidden = false;
                busyStops.push(DZTBusy.mark(big, "full"));
                markEl.hidden = true;           // 大图出来后，文字前的小图标就多余了
                scrollBottom();
            }, BIG_AFTER);
        }
    }
    function hideBusy() {
        clearTimeout(bigTimer);
        busyStops.forEach(function (s) { s(); });
        busyStops = [];
        if (busyEl) { busyEl.remove(); busyEl = null; }
    }

    // ------------------------------------------------------------ 输入框
    function autosize() {
        input.style.height = "auto";
        input.style.height = Math.min(input.scrollHeight, 220) + "px";
    }
    function refreshSend() {
        sendBtn.classList.toggle("live", !!(input.value.trim() || pendingFile) && !sending);
    }
    function sizeText(n) { return n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB"; }

    function pickFile(file) {
        if (!file) return;
        var isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
        var isImg = /^image\/(jpeg|png)$/.test(file.type) || /\.(jpe?g|png)$/i.test(file.name);
        if (!isPdf && !isImg) { alert("只支持 JPG、PNG 图片或 PDF"); return; }
        if (file.size > MAX_MB * 1048576) { alert("文件超过 " + MAX_MB + "MB，请压缩后再传"); return; }
        pendingFile = file;
        filesBox.innerHTML = fileChip(file.name, isPdf ? "pdf" : "image", sizeText(file.size)) +
            '<button type="button" class="hc-unpick" aria-label="移除这个文件"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>';
        filesBox.hidden = false;
        input.placeholder = "想说点什么可以写在这里，比如：下周要交单（可不填）";
        refreshSend();
        input.focus();
    }
    function clearFile() {
        pendingFile = null;
        filesBox.innerHTML = "";
        filesBox.hidden = true;
        fileInput.value = "";
        input.placeholder = currentThreadId === null ? "把单据拖进来，或者粘贴单据文字" : "继续问，比如：R01 应该怎么改？";
        refreshSend();
    }

    filesBox.addEventListener("click", function (e) { if (e.target.closest(".hc-unpick")) clearFile(); });
    $("hcAttach").addEventListener("click", function () { fileInput.click(); });
    fileInput.addEventListener("change", function () { pickFile(fileInput.files[0]); });
    input.addEventListener("input", function () { autosize(); refreshSend(); });
    input.addEventListener("keydown", function (e) {
        if (e.key !== "Enter" || e.shiftKey) return;
        if (e.isComposing || e.keyCode === 229) return;     // 中文输入法组字中
        e.preventDefault();
        send();
    });
    // 截图直接粘贴进输入框
    input.addEventListener("paste", function (e) {
        var items = (e.clipboardData && e.clipboardData.items) || [];
        for (var i = 0; i < items.length; i++) {
            if (items[i].kind === "file" && /^image\//.test(items[i].type)) {
                var f = items[i].getAsFile();
                if (f) {
                    e.preventDefault();
                    pickFile(new File([f], "粘贴的截图.png", { type: f.type || "image/png" }));
                    return;
                }
            }
        }
    });
    form.addEventListener("submit", function (e) { e.preventDefault(); send(); });

    // 整个首页都能拖进来
    var dragDepth = 0;
    root.addEventListener("dragenter", function (e) {
        if (!e.dataTransfer || Array.prototype.indexOf.call(e.dataTransfer.types, "Files") < 0) return;
        dragDepth++;
        mask.hidden = false;
    });
    root.addEventListener("dragleave", function () { if (--dragDepth <= 0) { dragDepth = 0; mask.hidden = true; } });
    root.addEventListener("dragover", function (e) { e.preventDefault(); });
    root.addEventListener("drop", function (e) {
        e.preventDefault();
        dragDepth = 0;
        mask.hidden = true;
        var f = e.dataTransfer.files && e.dataTransfer.files[0];
        if (f) { pickFile(f); }
    });

    $("hcSample").addEventListener("click", function () {
        var item = window.TEACHING_CASES && window.TEACHING_CASES[0];
        if (!item) return;
        input.value = item.text;
        autosize();
        refreshSend();
        input.focus();
    });

    // ------------------------------------------------------------ 发送
    function finish() {
        hideBusy();
        sending = false;
        refreshSend();
        input.focus();
    }

    function onResult(data) {
        if (!data || !data.success) {
            addError("出错了：" + ((data && data.error) || "未知错误"));
            return;
        }
        var isNew = currentThreadId === null;
        currentThreadId = data.thread_id;
        if (data.kind === "audit") {
            addReport(data);
            if (isNew) setTitle(data.title);
        } else {
            addReply(data.reply);
        }
        input.placeholder = "继续问，比如：R01 应该怎么改？";
        loadThreads();
    }

    function send() {
        if (sending) return;
        var text = input.value.trim();
        var file = pendingFile;
        if (!text && !file) return;
        sending = true;
        refreshSend();

        var req;
        if (file) {
            var isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
            addUserDoc({ name: file.name, type: isPdf ? "pdf" : "image", note: text });
            var fd = new FormData();
            fd.append("file", file);
            if (text) fd.append("note", text);
            if (currentThreadId !== null) fd.append("thread_id", currentThreadId);
            showBusy("audit");
            req = fetch("/api/assistant/audit", { method: "POST", body: fd });
        } else {
            // 长篇且像单据的文字后端会当单据审：先按单据的样子显示，等结果回来再说
            var looksDoc = text.length >= 150;
            if (looksDoc) addUserDoc({ name: "粘贴的单据文字", type: "text", note: "" });
            else addUserText(text);
            var payload = { message: text };
            if (currentThreadId !== null) payload.thread_id = currentThreadId;
            showBusy(looksDoc ? "audit" : "chat");
            req = fetch("/api/assistant", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
            });
        }
        input.value = "";
        autosize();
        if (file) clearFile();

        req.then(function (r) { return r.json(); })
            .then(function (data) { finish(); onResult(data); })
            .catch(function () { finish(); addError("网络错误，请重试。"); });
    }

    // ------------------------------------------------------------ 会话
    function parse(content) {
        try { var d = JSON.parse(content); if (d && typeof d === "object") return d; } catch (e) { /* 旧数据是纯文本 */ }
        return null;
    }

    function renderMessages(list) {
        list.forEach(function (m) {
            if (m.kind === "summary") return;            // 摘要只给模型当上下文
            if (m.kind === "doc") {
                var d = parse(m.content) || { name: m.content, type: "text" };
                addUserDoc(d);
            } else if (m.kind === "audit") {
                var r = parse(m.content) || { report: m.content };
                addReport(r);
            } else if (m.role === "user") {
                addUserText(m.content);
            } else {
                addReply(m.content);
            }
        });
    }

    function resetView() {
        thread.innerHTML = "";
        setTitle("");
        setEmpty(true);
        clearFile();
    }

    function newChat() {
        if (sending) return;
        currentThreadId = null;
        resetView();
        markActive();
        input.focus();
    }

    var openingThread = false;
    function goHome() {
        if (document.getElementById("tabHome").classList.contains("active")) return;
        openingThread = true;
        navNew.click();                 // 走 app.js 的页签切换（复位其他页的状态）
        openingThread = false;
    }

    function openThread(id) {
        if (sending) return;
        goHome();
        currentThreadId = id;
        resetView();
        markActive();
        var t = threadsCache.filter(function (x) { return x.id === id; })[0];
        setTitle(t ? t.title : "");
        input.placeholder = "继续问，比如：R01 应该怎么改？";
        fetch("/api/assistant/history?thread_id=" + id)
            .then(function (r) { return r.json(); })
            .then(function (data) {
                if (!data.success || currentThreadId !== id) return;
                renderMessages(data.messages || []);
                scrollBottom();
            })
            .catch(function () {});
    }

    navNew.addEventListener("click", function () {
        if (!openingThread) newChat();
    });

    // ------------------------------------------------------------ 侧栏「最近」
    function markActive() {
        Array.prototype.forEach.call(recents.children, function (b) {
            b.classList.toggle("on", Number(b.dataset.id) === currentThreadId);
        });
        navNew.classList.toggle("is-current", currentThreadId === null);
    }

    function renderRecents() {
        var q = (search.value || "").trim().toLowerCase();
        var list = threadsCache.filter(function (t) { return !q || (t.title || "").toLowerCase().indexOf(q) >= 0; });
        recents.innerHTML = list.map(function (t) {
            return '<button type="button" class="sb-item" data-id="' + t.id + '" title="' + esc(t.title || "新对话") + '">' +
                '<span class="sb-t">' + esc(t.title || "新对话") + "</span>" +
                (t.issues ? '<span class="sb-dot" title="' + t.issues + ' 处问题"></span>' : "") + "</button>";
        }).join("") || (q ? '<p class="sb-none">没有找到</p>' : "");
        markActive();
    }

    function loadThreads() {
        fetch("/api/assistant/threads")
            .then(function (r) { return r.json(); })
            .then(function (d) {
                if (!d || !d.success) return;
                threadsCache = d.threads || [];
                renderRecents();
            })
            .catch(function () {});
    }

    recents.addEventListener("click", function (e) {
        var b = e.target.closest(".sb-item");
        if (b) openThread(Number(b.dataset.id));
    });
    search.addEventListener("input", renderRecents);

    // 「更多」展开收起；当前页在里面时默认展开
    var more = $("sbMore"), moreList = $("sbMoreList");
    function setMore(open) {
        moreList.hidden = !open;
        more.setAttribute("aria-expanded", open ? "true" : "false");
        more.classList.toggle("open", open);
    }
    more.addEventListener("click", function () { setMore(moreList.hidden); });
    moreList.addEventListener("click", function () { document.body.classList.remove("nav-open"); });

    // 左下角：称呼（设置里填的）
    function renderMe() {
        var name = "";
        try { name = (localStorage.getItem("dzt_name") || "").trim(); } catch (e) { /* 隐私模式 */ }
        $("sbName").textContent = name || "设置称呼";
        $("sbAvatar").textContent = name ? name.charAt(0).toUpperCase() : "D";
    }
    renderMe();
    var nameInput = $("userNameInput");
    if (nameInput) nameInput.addEventListener("input", renderMe);

    setEmpty(true);
    loadThreads();
})();
