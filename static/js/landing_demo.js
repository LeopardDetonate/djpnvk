/* 落地页 / 登录页首屏右侧的产品演示（点按钮 → 选文件 → 推近点发送 → 进度逐项打勾 → 出结果）。
   不是视频，是一段按时间排好的 DOM 动画：画面按 632×724 设计尺寸排，整体按框宽缩放；
   光标、镜头都在 .dm-cam 里，镜头推近时光标一起变大。
   框滚出视口或标签页切到后台就停在当前一步，回来接着播；动效减弱只摆最后一帧（报告）。 */
(function () {
    "use strict";
    var root = document.getElementById("lpDemo");
    if (!root) return;
    var W = 632;
    var world = root.querySelector(".dm-world");
    var cam = root.querySelector(".dm-cam");
    var $ = function (s) { return cam.querySelector(s); };
    var comp = $(".dm-comp"), box = $(".dm-box"), boxFile = box.querySelector(".dm-file"), ph = $(".dm-ph"), typed = $(".dm-typed");
    var plus = $(".dm-plus"), send = $(".dm-send"), greet = $(".dm-greet"), below = $(".dm-below");
    var pick = $(".dm-pick"), pickA = $(".dm-pick-it.is-a");
    var user = $(".dm-user"), prog = $(".dm-prog"), progT = $(".dm-prog-t"), steps = [].slice.call(cam.querySelectorAll(".dm-prog li"));
    var rpt = $(".dm-rpt"), slot = $(".dm-seal-slot");
    var cursor = $(".dm-cursor"), ring = $(".dm-ring");
    var PH0 = ph.textContent, PH1 = "继续问，比如：R01 应该怎么改？", ASK = "这份发票能交单吗？";

    // ---- 缩放：框多宽，整个画面就按比例缩多少
    function fit() { world.style.setProperty("--s", root.clientWidth / W); }
    fit();
    if (window.ResizeObserver) new ResizeObserver(fit).observe(root);
    else window.addEventListener("resize", fit);

    function reduced() {
        var m = document.documentElement.dataset.motion;
        if (m === "reduce") return true;
        if (m === "full") return false;
        return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    }

    // ---- 看得见才播
    var seen = true;
    if (window.IntersectionObserver) {
        new IntersectionObserver(function (es) { seen = es[0].isIntersecting; }).observe(root);
    }
    function live() { return seen && !document.hidden; }
    function wait(ms) {
        return new Promise(function (res) {
            var left = ms, last = performance.now();
            (function tick() {
                var now = performance.now();
                if (live()) left -= now - last;
                last = now;
                if (left <= 0) res();
                else setTimeout(tick, Math.min(left, 120));
            })();
        });
    }

    // ---- 元素在设计坐标里的中心（offset 链不受 transform 影响）
    function at(el, dx, dy) {
        var x = 0, y = 0, n = el;
        while (n && n !== cam) { x += n.offsetLeft; y += n.offsetTop; n = n.offsetParent; }
        return [x + el.offsetWidth * (dx == null ? 0.5 : dx), y + el.offsetHeight * (dy == null ? 0.5 : dy)];
    }
    function moveTo(p, ms) {
        if (ms == null) ms = 800;
        cursor.style.transitionDuration = ms + "ms, 300ms";
        cursor.style.transform = "translate(" + (p[0] - 2) + "px," + (p[1] - 1.5) + "px)";
        cursor.dataset.x = p[0]; cursor.dataset.y = p[1];
        return wait(ms);
    }
    function click() {
        var x = +cursor.dataset.x, y = +cursor.dataset.y;
        cursor.style.transitionDuration = "120ms, 300ms";
        cursor.style.transform = "translate(" + (x - 2) + "px," + (y - 1.5) + "px) scale(.86)";
        ring.style.left = x + "px"; ring.style.top = y + "px";
        ring.classList.remove("is-go"); void ring.offsetWidth; ring.classList.add("is-go");
        return wait(130).then(function () {
            cursor.style.transform = "translate(" + (x - 2) + "px," + (y - 1.5) + "px)";
            return wait(120);
        });
    }
    // 镜头：以设计坐标 p 为中心推近到 k 倍（夹在画面内，不露出框外）
    function zoom(p, k) {
        if (!p || k === 1) { cam.style.transform = ""; return; }
        var tx = Math.min(0, Math.max(W - W * k, W / 2 - p[0] * k));
        var ty = Math.min(0, Math.max(724 - 724 * k, 724 / 2 - p[1] * k));
        cam.style.transform = "translate(" + tx + "px," + ty + "px) scale(" + k + ")";
    }
    function on(el, yes) { el.classList.toggle("is-on", yes !== false); }

    function freshSeal() {
        // 每轮换一个新节点：doodle.js 只给新出现的章挂画法，并在它露出时"落"一下
        slot.innerHTML = '<div class="dzt-seal" data-seal="需修改"><span>需修改</span></div>';
    }

    function reset() {
        zoom(null);
        cursor.style.opacity = "0";
        moveTo([560, 640], 0);
        comp.classList.remove("is-dock"); box.classList.remove("is-typing");
        boxFile.hidden = true; typed.textContent = ""; ph.textContent = PH0; ph.style.display = "";
        send.classList.remove("is-on", "is-down"); plus.classList.remove("is-hot");
        greet.style.opacity = ""; below.style.opacity = "";
        on(pick, false); pickA.classList.remove("is-hot");
        [user, prog, rpt].forEach(function (el) { on(el, false); el.classList.add("dm-fade"); });
        prog.classList.remove("is-fold"); progT.textContent = "正在审核";
        steps.forEach(function (li) { li.className = ""; });
        slot.innerHTML = "";
    }

    // 最后一帧：动效减弱时只摆这张
    function still() {
        reset();
        comp.classList.add("is-dock"); ph.textContent = PH1;
        greet.style.opacity = "0"; below.style.opacity = "0";
        [user, prog, rpt].forEach(function (el) { el.classList.remove("dm-fade"); on(el); });
        prog.classList.add("is-fold"); progT.textContent = "已完成 4 个步骤";
        steps.forEach(function (li) { li.className = "is-done"; });
        freshSeal();
    }

    async function typeText(s) {
        box.classList.add("is-typing");
        ph.style.display = "none";
        for (var i = 0; i < s.length; i++) {
            typed.textContent = s.slice(0, i + 1);
            if (i === 0) send.classList.add("is-on");
            await wait(70 + Math.random() * 60 + (/[，？]/.test(s[i]) ? 160 : 0));
        }
        box.classList.remove("is-typing");
    }

    async function loop() {
        for (;;) {
            reset();
            await wait(60);
            cam.classList.remove("is-out");
            await wait(700);

            // 1. 点「+」，选发票
            cursor.style.opacity = "1";
            await moveTo(at(plus), 900);
            plus.classList.add("is-hot");
            await click();
            on(pick);
            await wait(450);
            await moveTo(at(pickA, 0.3, 0.55), 650);
            pickA.classList.add("is-hot");
            await wait(250);
            await click();
            on(pick, false); plus.classList.remove("is-hot");
            boxFile.hidden = false;
            await wait(450);

            // 2. 打一句话，推近点发送
            await moveTo([at(send)[0] - 60, at(send)[1] + 46], 700);
            await typeText(ASK);
            await wait(250);
            zoom(at(send), 1.6);
            await moveTo(at(send), 1000);
            await wait(200);
            send.classList.add("is-down");
            await click();
            send.classList.remove("is-down");
            await wait(250);

            // 3. 镜头拉回；消息上去，输入框落到底部，进度逐项打勾
            zoom(null);
            cursor.style.opacity = "0";
            greet.style.opacity = "0"; below.style.opacity = "0";
            boxFile.hidden = true; typed.textContent = ""; ph.style.display = ""; ph.textContent = PH1;
            send.classList.remove("is-on");
            comp.classList.add("is-dock");
            await wait(500);
            on(user);
            await wait(500);
            on(prog);
            await wait(450);
            for (var i = 0; i < steps.length; i++) {
                steps[i].className = "is-run";
                await wait(i === 2 ? 1100 : 750);
                steps[i].className = "is-done";
                await wait(160);
            }
            await wait(300);
            prog.classList.add("is-fold");
            progT.textContent = "已完成 4 个步骤";
            await wait(450);

            // 4. 出报告，盖章
            on(rpt);
            await wait(350);
            freshSeal();
            await wait(5200);

            cam.classList.add("is-out");
            await wait(600);
        }
    }

    if (reduced()) { still(); return; }
    loop();
})();

/* 登录卡上的审单员：跟着口令框起反应（画法在 doodle.js 的 peek） */
(function () {
    "use strict";
    var box = document.querySelector(".au-peek");
    if (!box || !window.DZTDoodle || !window.DZTDoodle.peek) return;
    var p = window.DZTDoodle.peek(box);
    // 眼睛跟着鼠标（触屏没有鼠标，就照常眨眼东张西望）
    window.addEventListener("pointermove", function (e) { if (e.pointerType === "mouse") p.look(e.clientX, e.clientY); }, { passive: true });
    var pw = document.getElementById("pw"), form = pw && pw.form;
    if (!pw) return;
    function sync() { p.mode(document.activeElement !== pw ? "idle" : (pw.value ? "shy" : "watch")); }
    pw.addEventListener("focus", sync);
    pw.addEventListener("blur", sync);
    pw.addEventListener("input", sync);
    sync();
    // 上一次输错了：进页面先摇一下头
    if (form.querySelector(".au-error")) setTimeout(function () { p.play("no"); }, 350);
    // 提交：先点一下头再真的提交（submit() 不会再触发这个事件）
    var going = false;
    form.addEventListener("submit", function (e) {
        if (going || !pw.value) return;
        e.preventDefault();
        going = true;
        // 动画卡住（比如切到别的标签页）也别让人干等
        var sent = false;
        function go() { if (!sent) { sent = true; form.submit(); } }
        p.play("yes", go);
        setTimeout(go, 1200);
    });
})();
