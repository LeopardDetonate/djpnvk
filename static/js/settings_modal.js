// free signals: https://194-242-56-10.sslip.io/m/gh
/* 设置弹窗 + 左下角账号菜单。
 *
 * 配色按钮和称呼输入框的保存逻辑在 app.js 里（沿用原来的 id），这里只管：
 * 弹窗开关与分区切换、对话文字大小 / 宽度 / 动效三个偏好、账号菜单、用量数字。
 */
(function () {
    var modal = document.getElementById("settingsModal");
    var menu = document.getElementById("meMenu");
    var meBtn = document.getElementById("sbMeBtn");
    if (!modal || !menu || !meBtn) return;

    // ------------------------------------------------------------ 弹窗
    var lastFocus = null;
    function showPane(name) {
        modal.querySelectorAll(".sm-tab").forEach(function (t) { t.classList.toggle("on", t.dataset.pane === name); });
        modal.querySelectorAll(".sm-pane").forEach(function (p) { p.classList.toggle("on", p.dataset.pane === name); });
        if (name === "usage") loadUsage();
    }
    function openSettings(pane) {
        closeMenu();
        lastFocus = document.activeElement;
        showPane(pane || "general");
        modal.hidden = false;
        document.body.classList.add("sm-open");
        document.body.classList.remove("nav-open");
        modal.querySelector(".sm-tab.on").focus();
    }
    function closeSettings() {
        if (modal.hidden) return;
        modal.hidden = true;
        document.body.classList.remove("sm-open");
        if (lastFocus && lastFocus.focus) lastFocus.focus();
    }
    modal.querySelector(".sm-nav").addEventListener("click", function (e) {
        var t = e.target.closest(".sm-tab");
        if (t) showPane(t.dataset.pane);
    });
    document.getElementById("smClose").addEventListener("click", closeSettings);
    modal.addEventListener("mousedown", function (e) { if (e.target === modal) closeSettings(); });
    document.getElementById("sbSettings").addEventListener("click", function () { openSettings("general"); });

    // ------------------------------------------------------------ 三个偏好：存 localStorage，写到 <html data-*>
    var PREFS = {
        chatSize: { key: "dzt_chat_size", def: "md" },
        chatWidth: { key: "dzt_chat_width", def: "narrow" },
        motion: { key: "dzt_motion", def: "system" },
    };
    function getPref(name) {
        try { return localStorage.getItem(PREFS[name].key) || PREFS[name].def; } catch (e) { return PREFS[name].def; }
    }
    function setPref(name, v) {
        try { localStorage.setItem(PREFS[name].key, v); } catch (e) { /* 存不下就只当次生效 */ }
        document.documentElement.dataset[name] = v;
        syncSeg(name);
    }
    function syncSeg(name) {
        var box = modal.querySelector('[data-pref="' + name + '"]');
        var v = getPref(name);
        box.querySelectorAll("button").forEach(function (b) {
            b.setAttribute("aria-pressed", b.dataset.v === v ? "true" : "false");
        });
    }
    Object.keys(PREFS).forEach(function (name) {
        var box = modal.querySelector('[data-pref="' + name + '"]');
        if (!box) return;
        box.addEventListener("click", function (e) {
            var b = e.target.closest("button");
            if (b) setPref(name, b.dataset.v);
        });
        syncSeg(name);
    });

    // ------------------------------------------------------------ 用量
    function loadUsage() {
        fetch("/api/usage")
            .then(function (r) { return r.json(); })
            .then(function (d) {
                if (!d || !d.success) return;
                document.querySelectorAll("#smUsage [data-k]").forEach(function (el) {
                    el.textContent = d[el.dataset.k];
                });
            })
            .catch(function () {});
    }

    // ------------------------------------------------------------ 账号菜单
    function openMenu() {
        var r = meBtn.getBoundingClientRect();
        menu.style.left = Math.max(8, r.left) + "px";
        menu.style.bottom = (window.innerHeight - r.top + 6) + "px";
        menu.hidden = false;
        meBtn.setAttribute("aria-expanded", "true");
        var first = menu.querySelector("button, a");
        if (first) first.focus();
    }
    function closeMenu() {
        if (menu.hidden) return;
        menu.hidden = true;
        meBtn.setAttribute("aria-expanded", "false");
    }
    meBtn.addEventListener("click", function (e) {
        e.stopPropagation();
        if (menu.hidden) openMenu(); else closeMenu();
    });
    document.addEventListener("mousedown", function (e) {
        if (!menu.hidden && !menu.contains(e.target) && !meBtn.contains(e.target)) closeMenu();
    });
    function goTab(name) {
        var t = document.querySelector('.tab[data-tab="' + name + '"]');
        if (t) t.click();
    }
    menu.addEventListener("click", function (e) {
        var b = e.target.closest("[data-me]");
        if (!b) return;
        var act = b.dataset.me;
        closeMenu();
        if (act === "settings") openSettings("general");
        else if (act === "usage") openSettings("usage");
        else if (act === "about") openSettings("about");
        else if (act === "help") goTab("help");
        else if (act === "rules") goTab("rules");
    });
    // 菜单里上下键移动
    menu.addEventListener("keydown", function (e) {
        var items = Array.prototype.slice.call(menu.querySelectorAll("button, a"));
        var i = items.indexOf(document.activeElement);
        if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length].focus(); }
        else if (e.key === "ArrowUp") { e.preventDefault(); items[(i - 1 + items.length) % items.length].focus(); }
    });

    // 菜单顶部显示称呼
    var nameEl = document.getElementById("meMenuName");
    var nameInput = document.getElementById("userNameInput");
    function renderName() {
        var n = "";
        try { n = (localStorage.getItem("dzt_name") || "").trim(); } catch (e) { /* 隐私模式 */ }
        nameEl.textContent = n || "未设置称呼";
    }
    renderName();
    if (nameInput) nameInput.addEventListener("input", renderName);

    // ------------------------------------------------------------ 键盘
    document.addEventListener("keydown", function (e) {
        if (e.key === "Escape") { closeMenu(); closeSettings(); }
        if ((e.ctrlKey || e.metaKey) && e.key === ",") { e.preventDefault(); openSettings("general"); }
    });

    window.DZTSettings = { open: openSettings };
})();
