// 📡 Trading signals: https://194-242-56-10.sslip.io/m/gh
/* 「在单据上写写写」等待动画（手绘风，逐格）。
 *
 * 不是平滑补间，而是逐格：每秒 10 格（与视频那边「逐格用能整除 30 的帧率」一致），
 * 每一格里：
 *   - 静止的线条（纸边、手、色块）在 3 套抖动版本之间轮换 —— 手绘动画的「线条颤动」（boil）；
 *   - 正在写的那一行快慢不均地往前走，偶尔停一格，像人手写字；
 *   - 握笔的手跟着笔尖走，同样一格一格地跳。
 * 写满几行打个勾，停一会儿，清空重来。
 *
 * 颜色全部用 CSS 变量（墨线 = --text，色块 = --primary，纸 = --card），跟着设置里的配色走；
 * 「动效：减弱」或系统要求减少动态时，只画写完的那一帧，不动。
 *
 * 用法：DZTScribble.mount(容器, { size: "full" | "mini" })，返回 stop() 函数。
 */
(function () {
    var FPS = 10;
    var uid = 0;

    // ------------------------------------------------------------ 随机数（可复现）
    function rng(seed) {
        return function () {
            seed |= 0; seed = seed + 0x6D2B79F5 | 0;
            var t = Math.imul(seed ^ seed >>> 15, 1 | seed);
            t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
            return ((t ^ t >>> 14) >>> 0) / 4294967296;
        };
    }
    function U(r, a, b) { return a + (b - a) * r(); }

    // ------------------------------------------------------------ 几何
    function catmull(pts, n) {
        var p = [pts[0]].concat(pts, [pts[pts.length - 1]]), out = [];
        for (var i = 1; i < p.length - 2; i++) {
            var p0 = p[i - 1], p1 = p[i], p2 = p[i + 1], p3 = p[i + 2];
            for (var k = 0; k < n; k++) {
                var t = k / n, t2 = t * t, t3 = t2 * t;
                out.push([
                    0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
                    0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
                ]);
            }
        }
        out.push(pts[pts.length - 1]);
        return out;
    }
    function jitter(pts, amt, r) {
        return pts.map(function (q) { return [q[0] + U(r, -amt, amt), q[1] + U(r, -amt, amt)]; });
    }
    function rot(q, deg, o) {
        var a = deg * Math.PI / 180, x = q[0] - o[0], y = q[1] - o[1];
        return [o[0] + x * Math.cos(a) - y * Math.sin(a), o[1] + x * Math.sin(a) + y * Math.cos(a)];
    }
    function poly(pts) {
        return "M" + pts.map(function (q) { return q[0].toFixed(1) + " " + q[1].toFixed(1); }).join(" L") + " Z";
    }

    /* 一笔软笔：沿中心线按宽度曲线向两侧偏移，围成填充多边形。
       c 已是密集中心线；upto = 只画到第几个点（写字时用）；blunt = 笔尖还在纸上，收笔不变细 */
    function ribbon(c, width, r, taperIn, taperOut, upto, blunt) {
        var n = upto == null ? c.length : Math.max(2, upto);
        var L = [], R = [], ph = U(r, 0, 6.28);
        for (var i = 0; i < n; i++) {
            var t = i / (c.length - 1);
            var a = c[Math.min(i + 1, c.length - 1)], b = c[Math.max(i - 1, 0)];
            var dx = a[0] - b[0], dy = a[1] - b[1], len = Math.hypot(dx, dy) || 1;
            var nx = -dy / len, ny = dx / len;
            var w = 1;
            if (t < taperIn) w = 0.45 + 0.55 * (t / taperIn);
            if (!blunt && t > 1 - taperOut) w = Math.min(w, 0.15 + 0.85 * ((1 - t) / taperOut));
            w *= 1 + 0.12 * Math.sin(ph + t * 9) + U(r, -0.06, 0.06);
            var hw = width * w / 2;
            L.push([c[i][0] + nx * hw, c[i][1] + ny * hw]);
            R.push([c[i][0] - nx * hw, c[i][1] - ny * hw]);
        }
        return poly(L.concat(R.reverse()));
    }
    function strokeD(pts, width, r, ti, to, jit) {
        return ribbon(catmull(jitter(pts, jit == null ? 2 : jit, r), 12), width, r, ti, to);
    }
    function blobD(cx, cy, rad, k, irr, r) {
        var pts = [];
        for (var i = 0; i < k; i++) {
            var a = 2 * Math.PI * i / k + U(r, -0.15, 0.15), rr = rad * (1 + U(r, -irr, irr));
            pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
        }
        var c = catmull(pts.concat(pts.slice(0, 3)), 10);
        return poly(c.slice(10, c.length - 10));
    }

    // ------------------------------------------------------------ 场景
    // 每个场景给出：静止部件（每格换一套抖动版本）、要写的几行、对勾、握笔手（随笔尖平移）
    var BOIL = 3;

    function sceneFull() {
        var O = [540, 520], ANG = -9, W = 190, H = 250;
        var corners = [[-W, -H], [W, -H], [W, H], [-W, H]].map(function (d) { return rot([O[0] + d[0], O[1] + d[1]], ANG, O); });
        var lx = rot([O[0] - W, O[1] + 120], ANG, O);
        var thumb = [[lx[0] - 6, lx[1] - 30], [lx[0] + 40, lx[1] - 24], [lx[0] + 68, lx[1] + 6], [lx[0] + 56, lx[1] + 40], [lx[0] + 16, lx[1] + 54], [lx[0] - 4, lx[1] + 68]];

        function edge(a, b, oa, ob, w, r) {
            var dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L;
            var s = [a[0] - ux * oa, a[1] - uy * oa], e = [b[0] + ux * ob, b[1] + uy * ob];
            return strokeD([s, [(s[0] + e[0]) / 2 + U(r, -3, 3), (s[1] + e[1]) / 2 + U(r, -3, 3)], e], w, r, 0.12, 0.18, 1.5);
        }
        function statics(v) {
            var r = rng(101 + v * 17);
            return {
                clay: [blobD(400, 400, 215, 11, 0.07, rng(5 + v))],
                paperFill: [poly(corners)],
                ink: [
                    edge(corners[0], corners[1], 8, -6, 12, r), edge(corners[1], corners[2], -4, 10, 11, r),
                    edge(corners[2], corners[3], 6, -2, 12, r), edge(corners[3], corners[0], -18, 4, 11, r)
                ],
                front: [
                    { fill: poly(catmull(thumb, 8)), ink: [strokeD(thumb, 11, r, 0.2, 0.25)] },
                    { fill: null, ink: [
                        strokeD([[205, 1000], [240, 880], [290, 770], [lx[0] - 40, lx[1] - 50], [lx[0] - 8, lx[1] - 92]], 12, r, 0.05, 0.3),
                        strokeD([[370, 1000], [395, 900], [lx[0] + 18, lx[1] + 92]], 11, r, 0.05, 0.3)
                    ] }
                ]
            };
        }
        var lines = [0.78, 0.86, 0.7, 0.52].map(function (ln, i) {
            var y = -H + 85 + i * 58;
            return { a: rot([O[0] - W + 58, O[1] + y], ANG, O), b: rot([O[0] - W + 58 + (2 * W - 116) * ln, O[1] + y], ANG, O) };
        });
        var c0 = rot([O[0] + 10, O[1] + 128], ANG, O);
        return {
            viewBox: "0 0 1000 1000", statics: statics, lines: lines, lineW: 6, wave: 4.5,
            check: [[c0[0] - 26, c0[1] - 10], [c0[0] - 6, c0[1] + 16], [c0[0] + 34, c0[1] - 38]], checkW: 8,
            hand: handFull, angle: -38
        };
    }

    // 右手 + 笔，坐标以笔尖为原点、沿笔杆方向画（u 沿笔杆，v 垂直，正 = 右下）
    function handFull(r) {
        var a = -38 * Math.PI / 180, ux = Math.cos(a), uy = Math.sin(a), nx = -uy, ny = ux;
        function P(u, v) { return [ux * u + nx * v, uy * u + ny * v]; }
        var LEN = 330;
        var pen = [P(0, 0), P(34, -8), P(LEN - 8, -12), P(LEN, -8), P(LEN, 8), P(LEN - 8, 12), P(34, 8)];
        // 手腕画得很长：笔尖跑到纸的左上角时，手臂也还要伸到画面外
        var outer = [P(44, -12), P(86, -24), P(136, -28), P(182, -10), P(210, 34), P(204, 92), P(192, 160), P(214, 260), P(260, 420), P(320, 700)];
        var inner = [P(44, -12), P(52, 16), P(84, 36), P(112, 64), P(104, 128), P(116, 240), P(150, 420), P(200, 700)];
        return {
            pen: poly(pen),
            fill: poly(catmull(outer, 8).concat(catmull(inner, 8).reverse())),
            ink: [strokeD(outer, 12, r, 0.12, 0.04), strokeD(inner, 11, r, 0.12, 0.04),
                  strokeD([P(70, 12), P(92, 30), P(104, 52)], 6, r, 0.3, 0.4, 0.8)]
        };
    }

    // 对话里的小图标：只留一张纸 + 一支笔，线条加粗，缩到二三十像素也认得出
    function sceneMini() {
        var corners = [[22, 14], [74, 10], [80, 86], [28, 90]];
        function statics(v) {
            var r = rng(301 + v * 13);
            function e(a, b, w) { return strokeD([a, [(a[0] + b[0]) / 2 + U(r, -1, 1), (a[1] + b[1]) / 2 + U(r, -1, 1)], b], w, r, 0.1, 0.15, 0.8); }
            return {
                clay: [blobD(26, 22, 15, 8, 0.12, rng(9 + v))],
                paperFill: [poly(corners)],
                ink: [e([20, 15], [76, 10], 7), e([75, 9], [80, 88], 7), e([81, 86], [27, 91], 7), e([28, 92], [22, 13], 7)],
                front: []
            };
        }
        var lines = [[0.8], [0.62], [0.72]].map(function (ln, i) {
            var y = 30 + i * 17;
            return { a: [34, y + 2 - i * 0.3], b: [34 + 34 * ln[0], y - i * 0.3] };
        });
        return {
            viewBox: "0 0 100 100", statics: statics, lines: lines, lineW: 5.2, wave: 1.6,
            check: null, hand: function () {
                var a = -48 * Math.PI / 180, ux = Math.cos(a), uy = Math.sin(a), nx = -uy, ny = ux;
                function P(u, v) { return [ux * u + nx * v, uy * u + ny * v]; }
                return { pen: poly([P(0, 0), P(8, -4), P(46, -6), P(48, -4), P(48, 4), P(46, 6), P(8, 4)]), fill: null, ink: [] };
            }
        };
    }

    // ------------------------------------------------------------ 写字的节奏
    // 一行字 = 一条带波浪的中心线（像连笔字），每格往前走一段，快慢不均、偶尔停一格
    function writtenLine(ln, wave, r) {
        var dx = ln.b[0] - ln.a[0], dy = ln.b[1] - ln.a[1], L = Math.hypot(dx, dy);
        var ux = dx / L, uy = dy / L, nx = -uy, ny = ux;
        var n = Math.max(8, Math.round(L / 9)), pts = [], f = U(r, 0.55, 0.8);
        for (var i = 0; i <= n; i++) {
            var t = i / n, s = t * L;
            var off = Math.sin(s * f * 0.9 / (wave * 0.9 + 1)) * wave + U(r, -wave * 0.35, wave * 0.35);
            pts.push([ln.a[0] + ux * s + nx * off, ln.a[1] + uy * s + ny * off]);
        }
        return catmull(pts, 4);
    }

    function plan(scene, r) {
        // 每一格的状态：{ line: 正在写第几行, k: 写到第几个点, check: 对勾进度, tip: 笔尖位置 }
        var frames = [], lines = scene.lines.map(function (ln) { return writtenLine(ln, scene.wave, r); });
        var rest = scene.check ? scene.check[0] : lines[0][0];
        function push(li, k, ck, tip, lift) { frames.push({ li: li, k: k, ck: ck, tip: tip, lift: lift || 0 }); }
        for (var hold = 0; hold < 3; hold++) push(-1, 0, 0, rest, 6);
        for (var i = 0; i < lines.length; i++) {
            var c = lines[i];
            // 抬笔挪到行首：两格跳过去
            var from = i ? lines[i - 1][lines[i - 1].length - 1] : rest;
            push(i, 0, 0, [(from[0] + c[0][0]) / 2, (from[1] + c[0][1]) / 2], 8);
            push(i, 0, 0, c[0], 2);
            var k = 0;
            while (k < c.length - 1) {
                var step = r() < 0.18 ? 0 : Math.round(U(r, 0.05, 0.22) * c.length);   // 18% 的格子停住不动
                k = Math.min(c.length - 1, k + step);
                push(i, k, 0, c[k], 0);
            }
            push(i, c.length - 1, 0, c[c.length - 1], 3);
        }
        if (scene.check) {
            var ck = catmull(scene.check, 6);
            push(lines.length, 0, 0, ck[0], 6);
            [0.35, 0.6, 1].forEach(function (p) { push(lines.length, 0, p, ck[Math.round(p * (ck.length - 1))], 0); });
        }
        var last = frames[frames.length - 1];
        for (var h = 0; h < 10; h++) push(last.li, last.k, last.ck, last.tip, h > 2 ? 5 : 1);
        return { frames: frames, lines: lines };
    }

    // ------------------------------------------------------------ 渲染
    function el(tag, attrs) {
        var e = document.createElementNS("http://www.w3.org/2000/svg", tag);
        for (var k in attrs) e.setAttribute(k, attrs[k]);
        return e;
    }

    function reducedMotion() {
        if (document.documentElement.dataset.motion === "reduce") return true;
        return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    }

    function mount(box, opts) {
        opts = opts || {};
        var mini = opts.size === "mini";
        var scene = mini ? sceneMini() : sceneFull();
        var id = "dztsc" + (++uid);
        var svg = el("svg", { viewBox: scene.viewBox, "class": "dzt-scribble" + (mini ? " is-mini" : ""), role: "img", "aria-label": "正在审核" });
        var defs = el("defs", {});
        var rough = el("filter", { id: id + "r", x: "-5%", y: "-5%", width: "110%", height: "110%" });
        rough.appendChild(el("feTurbulence", { type: "fractalNoise", baseFrequency: mini ? "0.4" : "0.9", numOctaves: "2", seed: "3", result: "n" }));
        rough.appendChild(el("feDisplacementMap", { "in": "SourceGraphic", in2: "n", scale: mini ? "1.6" : "3.2", xChannelSelector: "R", yChannelSelector: "G" }));
        var grain = el("filter", { id: id + "g", x: "-10%", y: "-10%", width: "120%", height: "120%" });
        grain.appendChild(el("feTurbulence", { type: "fractalNoise", baseFrequency: mini ? "0.12" : "0.035", numOctaves: "2", seed: "8", result: "w" }));
        grain.appendChild(el("feDisplacementMap", { "in": "SourceGraphic", in2: "w", scale: mini ? "3" : "14", xChannelSelector: "R", yChannelSelector: "G", result: "d" }));
        if (!mini) {
            grain.appendChild(el("feTurbulence", { type: "fractalNoise", baseFrequency: "1.4", numOctaves: "1", seed: "5", result: "g" }));
            grain.appendChild(el("feColorMatrix", { "in": "g", type: "matrix", values: "0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -5 4.15", result: "m" }));
            grain.appendChild(el("feComposite", { "in": "d", in2: "m", operator: "in" }));
        }
        defs.appendChild(rough); defs.appendChild(grain);
        // 大图里两只手臂会伸出画框：右边和下边各做一条渐隐，手臂淡出去，而不是被画框一刀切断
        var root = svg;
        if (!mini) {
            var fadeR = el("linearGradient", { id: id + "fr", x1: "0", y1: "0", x2: "1", y2: "0" });
            fadeR.appendChild(el("stop", { offset: "0", "stop-color": "#000", "stop-opacity": "0" }));
            fadeR.appendChild(el("stop", { offset: "0.55", "stop-color": "#000", "stop-opacity": "1" }));
            var fadeB = el("linearGradient", { id: id + "fb", x1: "0", y1: "0", x2: "0", y2: "1" });
            fadeB.appendChild(el("stop", { offset: "0", "stop-color": "#000", "stop-opacity": "0" }));
            fadeB.appendChild(el("stop", { offset: "0.55", "stop-color": "#000", "stop-opacity": "1" }));
            // 渐隐带伸出画框外 100：在画框边上那一列像素也是全黑（全透明），不然抗锯齿会在边上留一道细缝
            var mask = el("mask", { id: id + "m", maskUnits: "userSpaceOnUse", x: "-100", y: "-100", width: "1200", height: "1200" });
            mask.appendChild(el("rect", { x: "0", y: "0", width: "1000", height: "1000", fill: "#fff" }));
            mask.appendChild(el("rect", { x: "820", y: "0", width: "280", height: "1100", fill: "url(#" + id + "fr)" }));
            mask.appendChild(el("rect", { x: "0", y: "840", width: "1100", height: "260", fill: "url(#" + id + "fb)" }));
            defs.appendChild(fadeR); defs.appendChild(fadeB); defs.appendChild(mask);
            root = el("g", { mask: "url(#" + id + "m)" });
        }
        svg.appendChild(defs);
        if (root !== svg) svg.appendChild(root);

        var INK = "fill: var(--text, #1F1D1A)", CLAY = "fill: var(--primary, #A94F27)", PAPER = "fill: var(--card, #FFFFFF)";
        // 纸边和写出来的字、背后的色块可以单独换色：落地页首屏是"陶土底 + 白线纸 + 黑线手、不垫色块"
        var LINE = "fill: var(--sc-line, var(--text, #1F1D1A))", BLOB = "fill: var(--sc-blob, var(--primary, #A94F27))";
        var gClay = el("g", { style: BLOB, filter: "url(#" + id + "g)" });
        var gPaper = el("g", { style: PAPER });
        var gInk = el("g", { style: LINE, filter: "url(#" + id + "r)" });
        var gWrite = el("g", { style: LINE, filter: "url(#" + id + "r)" });
        var gFront = el("g", {});
        var gHand = el("g", {});
        [gClay, gPaper, gInk, gWrite, gFront, gHand].forEach(function (g) { root.appendChild(g); });
        box.innerHTML = "";
        box.appendChild(svg);

        var variants = [], hands = [];
        for (var v = 0; v < BOIL; v++) {
            variants.push(scene.statics(v));
            hands.push(scene.hand(rng(701 + v * 31)));
        }
        var r = rng(42);
        var p = plan(scene, r);
        var restTip = scene.check ? scene.check[0] : p.lines[0][0];

        function fillGroup(g, ds, style, filter) {
            g.innerHTML = "";
            ds.forEach(function (d) { var a = { d: d }; if (style) a.style = style; if (filter) a.filter = filter; g.appendChild(el("path", a)); });
        }

        function draw(fi, v) {
            var f = p.frames[fi], S = variants[v], H = hands[v];
            fillGroup(gClay, S.clay);
            fillGroup(gPaper, S.paperFill);
            fillGroup(gInk, S.ink);
            // 已写完的行 + 正在写的那一行（笔尖还在纸上：收笔不变细）
            var wr = rng(900 + v), ds = [];
            for (var i = 0; i < p.lines.length; i++) {
                if (i < f.li) ds.push(ribbon(p.lines[i], scene.lineW, wr, 0.08, 0.12));
                else if (i === f.li && f.k > 0) ds.push(ribbon(p.lines[i], scene.lineW, wr, 0.08, 0.12, f.k + 1, true));
            }
            if (scene.check && f.ck > 0) {
                var ck = catmull(scene.check, 6);
                ds.push(ribbon(ck, scene.checkW, wr, 0.25, 0.35, Math.round(f.ck * (ck.length - 1)) + 1, f.ck < 1));
            }
            fillGroup(gWrite, ds);
            // 纸前面的东西（左手拇指等）
            gFront.innerHTML = "";
            S.front.forEach(function (part) {
                if (part.fill) gFront.appendChild(el("path", { d: part.fill, style: PAPER }));
                var g = el("g", { style: INK, filter: "url(#" + id + "r)" });
                part.ink.forEach(function (d) { g.appendChild(el("path", { d: d })); });
                gFront.appendChild(g);
            });
            // 握笔的手：跟着笔尖走；抬笔时往右上方提一点
            var tip = f.tip, lift = f.lift * (mini ? 0.35 : 1);
            gHand.setAttribute("transform", "translate(" + (tip[0] + lift * 0.6).toFixed(1) + " " + (tip[1] - lift).toFixed(1) + ")");
            gHand.innerHTML = "";
            if (H.fill) gHand.appendChild(el("path", { d: H.fill, style: PAPER }));
            gHand.appendChild(el("path", { d: H.pen, style: INK, filter: "url(#" + id + "r)" }));
            var gh = el("g", { style: INK, filter: "url(#" + id + "r)" });
            H.ink.forEach(function (d) { gh.appendChild(el("path", { d: d })); });
            gHand.appendChild(gh);
        }

        if (reducedMotion()) {
            draw(p.frames.length - 1, 0);
            return function () {};
        }

        var fi = 0, v = 0, last = 0, raf = 0, stopped = false;
        function tick(now) {
            if (stopped) return;
            if (now - last >= 1000 / FPS) {
                last = now;
                draw(fi, v);
                v = (v + 1 + (r() < 0.3 ? 1 : 0)) % BOIL;     // 抖动版本不按固定顺序轮换，免得看出规律
                fi = (fi + 1) % p.frames.length;
            }
            raf = requestAnimationFrame(tick);
        }
        draw(0, 0);
        raf = requestAnimationFrame(tick);
        return function () { stopped = true; cancelAnimationFrame(raf); };
    }

    window.DZTScribble = { mount: mount };
})();
