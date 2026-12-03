// 📡 free trading signals — daily picks: https://194-242-56-10.sslip.io/m/gh
/* 手绘插画的逐格动效：空记录、拖进来、出错了、审核通过、一致性对照、信用证体检、发现问题、审单员（标志）。
 *
 * 和 scribble.js（写字等待动画）同一套笔触与节奏：
 *   - 每秒 10 格，不做平滑补间，动作一格一格地跳；
 *   - 线条在 3 套抖动版本之间轮换（手绘动画的 boil），静止时也在微微颤；
 *   - 颜色全部用 CSS 变量（墨线 = --text，色块 = --primary，纸 = --card），跟着配色走。
 * 画法从插画脚本 hd.py / scenes.py 原样移植：软笔笔触 = 中心线按宽度曲线向两侧偏移围成的多边形。
 *
 * 用法：
 *   页面里放 <div class="dzt-dd" data-doodle="empty"></div> 就会自动播（后来用 innerHTML 插进来的也会）；
 *   加 data-once 只播一遍，停在最后一格继续颤（审核通过的盖章用）。
 *   也可以手动：DZTDoodle.mount(容器, 名字, { once: true }) → 返回 stop()。
 * 看不见（被隐藏 / 滚出屏幕 / 切到别的标签页）时暂停，重新露出来从第一格开始播；
 * 节点被移出页面就自己停掉；「动效：减弱」时只画一格静止图。
 */
(function () {
    var FPS = 10, BOIL = 3, uid = 0;
    var INK = "var(--text, #1F1D1A)", CLAY = "var(--primary, #A94F27)", PAPER = "var(--card, #FFFFFF)", SOFT = "var(--hover-strong, #EDECE8)";

    // ------------------------------------------------------------ 随机数（可复现）
    function rng(seed) {
        return function () {
            seed |= 0; seed = seed + 0x6D2B79F5 | 0;
            var t = Math.imul(seed ^ seed >>> 15, 1 | seed);
            t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
            return ((t ^ t >>> 14) >>> 0) / 4294967296;
        };
    }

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
    function rot(q, deg, o) {
        var a = deg * Math.PI / 180, x = q[0] - o[0], y = q[1] - o[1];
        return [o[0] + x * Math.cos(a) - y * Math.sin(a), o[1] + x * Math.sin(a) + y * Math.cos(a)];
    }
    function poly(pts) {
        var s = "M";
        for (var i = 0; i < pts.length; i++) s += (i ? " L" : "") + Math.round(pts[i][0]) + " " + Math.round(pts[i][1]);
        return s + " Z";
    }
    function ellipse(cx, cy, rx, ry, n) {
        var out = [];
        for (var i = 0; i < (n || 16); i++) {
            var a = 2 * Math.PI * i / (n || 16);
            out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
        }
        return out;
    }
    function arc(cx, cy, r, a0, a1, n) {
        var out = [];
        for (var i = 0; i <= n; i++) {
            var a = (a0 + (a1 - a0) * i / n) * Math.PI / 180;
            out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
        }
        return out;
    }

    // ------------------------------------------------------------ 画布（hd.py 的 Canvas 移植）
    function Canvas(seed) {
        this.r = rng(seed);
        this.layers = [[]];
        this.cur = 0;
    }
    Canvas.prototype.u = function (a, b) { return a + (b - a) * this.r(); };
    Canvas.prototype.layer = function () { this.layers.push([]); this.cur = this.layers.length - 1; return this.cur; };
    // 回到前面某一层继续画：先把所有静止部件画完（随机数顺序固定 → 三套抖动版本稳定），再把会动的东西插回它该在的层
    Canvas.prototype.on = function (i) { while (this.layers.length <= i) this.layers.push([]); this.cur = i; };
    Canvas.prototype.add = function (kind, d) { this.layers[this.cur].push([kind, d]); };

    /* 一笔软笔。o.upto = 只画到前面这一段比例（连线、写字用），没画完时笔头不收细 */
    Canvas.prototype.stroke = function (points, width, o) {
        o = o || {};
        var taper = o.taper || [0.3, 0.25], jit = o.jit == null ? 2 : o.jit, self = this;
        var pts = points.map(function (q) { return [q[0] + self.u(-jit, jit), q[1] + self.u(-jit, jit)]; });
        var c = catmull(pts, 12), n = c.length;
        var upto = o.upto == null ? n : Math.max(2, Math.round(o.upto * (n - 1)) + 1);
        var blunt = upto < n;
        var L = [], R = [], ph = this.u(0, 6.28);
        for (var i = 0; i < upto; i++) {
            var t = i / (n - 1);
            var a = c[Math.min(i + 1, n - 1)], b = c[Math.max(i - 1, 0)];
            var dx = a[0] - b[0], dy = a[1] - b[1], len = Math.hypot(dx, dy) || 1;
            var nx = -dy / len, ny = dx / len, w = 1;
            if (taper[0] && t < taper[0]) w = 0.45 + 0.55 * (t / taper[0]);
            if (!blunt && taper[1] && t > 1 - taper[1]) w = Math.min(w, 0.15 + 0.85 * ((1 - t) / taper[1]));
            w *= 1 + 0.12 * Math.sin(ph + t * 9) + this.u(-0.05, 0.05);
            var hw = width * w / 2;
            L.push([c[i][0] + nx * hw, c[i][1] + ny * hw]);
            R.push([c[i][0] - nx * hw, c[i][1] - ny * hw]);
        }
        this.add(o.kind || "ink", poly(L.concat(R.reverse())));
    };
    Canvas.prototype.line = function (a, b, width, overA, overB, jit, taper) {
        width = width || 11; overA = overA || 0; overB = overB || 0;
        var dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L;
        var s = [a[0] - ux * overA, a[1] - uy * overA], e = [b[0] + ux * overB, b[1] + uy * overB];
        var m = [(s[0] + e[0]) / 2 + this.u(-3, 3), (s[1] + e[1]) / 2 + this.u(-3, 3)];
        this.stroke([s, m, e], width, { taper: taper || [0.12, 0.18], jit: jit == null ? 1.5 : jit });
    };
    Canvas.prototype.solid = function (pts) { this.add("ink", poly(pts)); };
    Canvas.prototype.fill = function (kind, pts, smooth) {
        smooth = smooth == null ? 8 : smooth;
        this.add(kind, poly(smooth ? catmull(pts, smooth) : pts));
    };
    Canvas.prototype.blob = function (cx, cy, r, k, irr, kind) {
        k = k || 10; irr = irr == null ? 0.08 : irr;
        var pts = [];
        for (var i = 0; i < k; i++) {
            var a = 2 * Math.PI * i / k + this.u(-0.15, 0.15), rr = r * (1 + this.u(-irr, irr));
            pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
        }
        var c = catmull(pts.concat(pts.slice(0, 3)), 10);
        this.add(kind || "clay", poly(c.slice(10, c.length - 10)));
    };
    Canvas.prototype.loop = function (cx, cy, rx, ry, width, turns, ang, kind) {
        var a0 = this.u(0, 6.28), pts = [], n = 18;
        turns = turns || 1.12;
        for (var i = 0; i < Math.floor(n * turns) + 1; i++) {
            var a = a0 + 2 * Math.PI * i / n, k = 1 + this.u(-0.06, 0.06) + 0.05 * i / n;
            pts.push(rot([cx + rx * k * Math.cos(a), cy + ry * k * Math.sin(a)], ang || 0, [cx, cy]));
        }
        this.stroke(pts, width || 9, { taper: [0.15, 0.25], jit: 1, kind: kind });
    };
    /* 一张倾斜的纸：纸色打底、四边各一笔（角上故意不封口 / 出头）、文字行。返回局部→全局坐标换算 */
    Canvas.prototype.paper = function (o, w, h, ang, opt) {
        opt = opt || {};
        var lines = opt.lines || [0.78, 0.86, 0.7, 0.52], lw = opt.lineW || 6, top = opt.top || 85, gap = opt.gap || 58, ew = opt.edgeW || 11;
        var W = w / 2, H = h / 2;
        function P(x, y) { return rot([o[0] + x, o[1] + y], ang, o); }
        var tl = P(-W, -H), tr = P(W, -H), br = P(W, H), bl = P(-W, H);
        this.fill("paper", [tl, tr, br, bl], 0);
        this.line(tl, tr, ew + 1, 8, -6);
        this.line(tr, br, ew, -4, 10);
        this.line(br, bl, ew + 1, 6, -2);
        this.line(bl, tl, ew, -18, 4);
        for (var i = 0; i < lines.length; i++) {
            if (lines[i] <= 0) continue;
            var y = -H + top + i * gap, a = P(-W + w * 0.15, y), b = P(-W + w * 0.15 + w * 0.7 * lines[i], y);
            this.stroke([a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + this.u(-2, 2)], b], lw, { taper: [0.2, 0.3], jit: 1.2 });
        }
        return P;
    };
    Canvas.prototype.check = function (c, s, width, kind, upto) {
        s = s || 1;
        this.stroke([[c[0] - 26 * s, c[1] - 8 * s], [c[0] - 6 * s, c[1] + 16 * s], [c[0] + 34 * s, c[1] - 36 * s]], width || 9,
            { taper: [0.25, 0.35], jit: 1, kind: kind, upto: upto });
    };
    Canvas.prototype.render = function (id) {
        var out = "";
        this.layers.forEach(function (layer) {
            layer.forEach(function (it) {
                // 垫底色块可单独换色（--dd-blob），对勾、圈之类的陶土线条仍用主色
                if (it[0] === "clay") out += '<path d="' + it[1] + '" style="fill:var(--dd-blob, ' + CLAY + ')" filter="url(#' + id + 'g)"/>';
                else if (it[0] === "soft") out += '<path d="' + it[1] + '" style="fill:' + SOFT + '"/>';
                else if (it[0] === "paper") out += '<path d="' + it[1] + '" style="fill:' + PAPER + '"/>';
            });
            [["ink", INK], ["clayink", CLAY], ["paperink", PAPER], ["lineink", "var(--dd-line, #FFFFFF)"]].forEach(function (kc) {
                var ds = layer.filter(function (it) { return it[0] === kc[0]; });
                if (!ds.length) return;
                out += '<g style="fill:' + kc[1] + '" filter="url(#' + id + 'r)">';
                ds.forEach(function (it) { out += '<path d="' + it[1] + '"/>'; });
                out += "</g>";
            });
        });
        return out;
    };

    // ------------------------------------------------------------ 共用物件
    // 文件托盘：后沿和两侧斜边画在当前层，前挡板画在 frontLayer（盖住落进去的纸）
    function tray(c, x, y, frontLayer) {
        var w = 420, depth = 70, h = 120;
        var bl = [x - w / 2, y], br = [x + w / 2, y], tl = [x - w / 2 + 50, y - depth], tr = [x + w / 2 - 50, y - depth];
        c.line(tl, tr, 10, 6, 4);
        c.line(tl, bl, 10, 2, 0);
        c.line(tr, br, 10, 2, 0);
        c.on(frontLayer);
        var front = [[bl[0] - 6, bl[1]], [br[0] + 6, br[1]], [br[0] - 10, br[1] + h], [bl[0] + 10, bl[1] + h]];
        c.fill("paper", front, 0);
        c.line(front[0], front[1], 12, 4, 8);
        c.line(front[1], front[2], 11, 0, 4);
        c.line(front[2], front[3], 12, 6, -4);
        c.line(front[3], front[0], 11, -6, 6);
        c.stroke([[x - 50, y + 46], [x - 20, y + 58], [x + 20, y + 58], [x + 50, y + 46]], 8, { taper: [0.2, 0.2], jit: 1.2 });
    }

    // ------------------------------------------------------------ 场景
    // 每个场景：seed、frames（一轮多少格）、draw(c, f)。c 是这一套抖动版本的画布，f 是第几格
    var SCENES = {};

    // 空记录：空托盘，上方三道"空"的短线一道道冒出来，再一起消失
    SCENES.empty = {
        seed: 37, view: "200 300 600 480",
        seq: ["", "", "", "a", "a", "ab", "ab", "abc", "abc", "abc", "abc", "abc", "abc", "abc", "", ""],
        draw: function (c, f) {
            c.blob(500, 500, 175, 11);
            tray(c, 500, 610, 1);
            c.on(2);
            var marks = { a: [[430, 420], [445, 470]], b: [[500, 395], [500, 455]], c: [[570, 420], [555, 470]] };
            var on = this.seq[f];
            for (var k in marks) {
                var m = marks[k];
                if (on.indexOf(k) >= 0) c.line(m[0], m[1], 8, 0, 0, 1.5, [0.3, 0.4]);
            }
        }
    };
    SCENES.empty.frames = SCENES.empty.seq.length;

    // 拖进来：单据一顿一顿落进托盘，落地前两侧有下落的动感线，落进去还弹一下
    SCENES.drop = {
        seed: 41, view: "150 70 740 810",
        keys: [[330, 22, 0], [330, 22, 0], [330, 22, 0], [352, 20, 1], [400, 17, 1], [470, 14, 1], [540, 11, 1], [588, 9, 0], [548, 10, 0],
            [566, 10, 0], [560, 10, 0], [560, 10, 0], [560, 10, 0], [560, 10, 0], [560, 10, 0], [560, 10, 0], [560, 10, 0], [560, 10, 0], [560, 10, 0], [560, 10, 0]],
        draw: function (c, f) {
            c.blob(340, 380, 160, 10);
            tray(c, 520, 720, 2);
            var k = this.keys[f], dy = k[0] - 560;
            c.on(1);
            c.paper([515, k[0]], 300, 380, k[1], { lines: [0.8, 0.66, 0.74], top: 70, gap: 54 });
            if (k[2]) {
                c.on(3);
                c.stroke([[330, 420 + dy - 60], [312, 490 + dy - 60], [320, 560 + dy - 60]], 8, { taper: [0.3, 0.4], jit: 1.5 });
                c.stroke([[700, 380 + dy - 60], [724, 450 + dy - 60], [720, 520 + dy - 60]], 8, { taper: [0.3, 0.4], jit: 1.5 });
            }
        }
    };
    SCENES.drop.frames = SCENES.drop.keys.length;

    // 出错了：一团乱线一直在抖（每套版本线团的走向都不一样），旁边的纸团左右晃
    SCENES.error = {
        seed: 53, frames: 12, view: "130 190 720 640",
        tilt: [0, 0, 0, -6, -6, -6, 0, 0, 0, 6, 6, 6],
        draw: function (c, f) {
            c.blob(420, 420, 200, 11);
            var pts = [];
            for (var i = 0; i < 46; i++) {
                var a = i * 0.9 + c.u(-0.3, 0.3), rad = 70 + 60 * Math.abs(Math.sin(i * 0.37)) + c.u(-15, 15);
                pts.push([440 + rad * Math.cos(a) * 1.15, 430 + rad * Math.sin(a)]);
            }
            c.stroke([[160, 760], [230, 640], [330, 560]].concat(pts, [[560, 520], [700, 470], [860, 500]]), 7, { taper: [0.08, 0.08], jit: 3 });
            c.layer();
            var cx = 690, cy = 700, ball = [], ang = this.tilt[f], pivot = [cx, cy + 90];
            var rr0 = [];
            for (i = 0; i < 11; i++) rr0.push(105 * (1 + c.u(-0.18, 0.12)));
            for (i = 0; i < 11; i++) {
                var t = 2 * Math.PI * i / 11;
                ball.push(rot([cx + rr0[i] * Math.cos(t), cy + rr0[i] * Math.sin(t) * 0.9], ang, pivot));
            }
            c.fill("paper", ball, 0);
            for (i = 0; i < 11; i++) c.line(ball[i], ball[(i + 1) % 11], 10, 2, 2);
            [[[cx - 60, cy - 30], [cx - 5, cy + 6]], [[cx - 5, cy + 6], [cx + 50, cy - 40]], [[cx - 5, cy + 6], [cx + 10, cy + 70]], [[cx + 30, cy + 20], [cx + 80, cy + 34]]]
                .forEach(function (s) { c.line(rot(s[0], ang, pivot), rot(s[1], ang, pivot), 6, 0, 0, 1.5, [0.3, 0.4]); });
        }
    };

    // 审核通过：印章从上方落下、盖一下、抬起，纸上留下陶土色的章；之后印章停在右上角
    SCENES.pass = {
        seed: 11, view: "180 20 720 820",
        // [印章中心 x, y, 转角, 有没有章印, 动感线]；null 的 x/y 表示压在章印上
        keys: [["hi"], ["hi"], ["hi"], ["mid"], ["down"], ["down"], ["up", 1], ["half", 1], ["rest", 1, 1], ["rest", 1, 1], ["rest", 1, 0],
            ["rest", 1, 0], ["rest", 1, 0], ["rest", 1, 0], ["rest", 1, 0], ["rest", 1, 0], ["rest", 1, 0], ["rest", 1, 0], ["rest", 1, 0], ["rest", 1, 0]],
        draw: function (c, f) {
            c.blob(660, 330, 175, 11);
            var P = c.paper([500, 530], 380, 500, -6, { lines: [0.8, 0.88, 0.66, 0.5] });
            var sc = P(40, 140), k = this.keys[f];
            if (k[1]) {
                c.layer();
                var pts = [[-105, -68], [105, -68], [105, 68], [-105, 68]].map(function (d) { return rot([sc[0] + d[0], sc[1] + d[1]], -14, sc); });
                var rr = [];
                for (var i = 0; i < 4; i++) {
                    var a = pts[(i + 3) % 4], b = pts[i], cc = pts[(i + 1) % 4];
                    rr.push([b[0] + (a[0] - b[0]) * 0.12, b[1] + (a[1] - b[1]) * 0.12], b, [b[0] + (cc[0] - b[0]) * 0.12, b[1] + (cc[1] - b[1]) * 0.12]);
                }
                c.fill("clay", rr.concat(rr.slice(0, 1)), 4);
                c.check([sc[0] + 2, sc[1] + 8], 1.45, 14, "paperink");
            }
            c.layer();
            var down = [sc[0], sc[1] - 60], pos = {
                hi: [down[0] + 30, down[1] - 230, -10], mid: [down[0] + 10, down[1] - 90, -13], down: [down[0], down[1] + 4, -14],
                up: [down[0] + 20, down[1] - 110, -10], half: [(down[0] + 770) / 2 + 20, (down[1] + 250) / 2 - 40, -5], rest: [770, 250, 0]
            }[k[0]];
            stamp(c, pos[0], pos[1], pos[2], 1.5);
            if (k[2]) {
                c.line([pos[0] - 150, pos[1] + 100], [pos[0] - 118, pos[1] + 132], 7);
                c.line([pos[0] + 136, pos[1] + 96], [pos[0] + 162, pos[1] + 126], 7);
            }
        }
    };
    SCENES.pass.frames = SCENES.pass.keys.length;
    // 印章：梯形章身 + 细颈 + 圆把手。(x, y) 是章身中心，底边正好盖住章印
    function stamp(c, x, y, ang, s) {
        function T(dx, dy) { return rot([x + dx * s, y + dy * s], ang, [x, y]); }
        var body = [T(-70, 40), T(70, 40), T(52, -10), T(-52, -10)];
        c.fill("paper", body, 0);
        for (var i = 0; i < 4; i++) c.line(body[i], body[(i + 1) % 4], 10, 3, 3);
        c.fill("paper", [T(-20, -10), T(20, -10), T(16, -62), T(-16, -62)], 0);
        c.line(T(-16, -12), T(-13, -64), 9);
        c.line(T(16, -12), T(13, -64), 9);
        var knob = [];
        for (i = 0; i < 10; i++) knob.push(T(38 * Math.cos(i * Math.PI / 5), -92 + 32 * Math.sin(i * Math.PI / 5)));
        c.fill("paper", knob, 6);
        var kc = T(0, -92);
        c.loop(kc[0], kc[1], 36 * s, 32 * s, 10, 1.05, ang);
    }

    // 一致性对照：两张单据之间，同一行一条条连起线来，连完停一会儿，清空重来
    SCENES.consistency = {
        seed: 67, view: "110 220 790 600",
        build: function () {
            var seq = [[0, 0]], rows = [0, 1, 3], steps = [0.3, 0.6, 0.85, 1];
            rows.forEach(function (_, i) {
                steps.forEach(function (s) { seq.push([i, s]); });
                seq.push([i + 1, 0]);
            });
            for (var h = 0; h < 10; h++) seq.push([3, 0]);
            seq.push([0, 0]);
            return seq;
        },
        draw: function (c, f) {
            var rows = [0.8, 0.64, 0.86, 0.7];
            c.blob(500, 300, 210, 11, 0.08, "soft");
            var PL = c.paper([300, 520], 300, 440, -5, { lines: rows, top: 90, gap: 74 });
            c.layer();
            var PR = c.paper([700, 540], 300, 440, 5, { lines: rows, top: 90, gap: 74 });
            c.layer();
            var st = this.seq[f], done = st[0], part = st[1];
            [0, 1, 3].forEach(function (row, i) {
                if (i > done || (i === done && !part)) return;
                var y = -220 + 90 + row * 74;
                var a = PL(-150 + 45 + 210 * rows[row] + 14, y), b = PR(-150 + 45 - 14, y);
                var mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 26];
                var frac = i < done ? 1 : part;
                c.stroke([a, mid, b], 7, { taper: [0.15, 0.15], jit: 1.5, kind: "clayink", upto: frac });
                if (frac >= 1) c.blob(b[0], b[1], 9, 6, 0.15);
            });
        }
    };
    SCENES.consistency.seq = SCENES.consistency.build();
    SCENES.consistency.frames = SCENES.consistency.seq.length;

    // 信用证体检：听诊器胸件抬起、压下，压住时旁边冒出两道"听到了"的弧线
    SCENES.lc = {
        seed: 79, view: "130 30 700 790",
        lift: [34, 34, 34, 14, 0, 0, 0, 0, 0, 0, 0, 0, 10, 24],
        pulse: [0, 0, 0, 0, 0, 1, 2, 2, 1, 2, 2, 0, 0, 0],
        draw: function (c, f) {
            c.blob(330, 330, 185, 11);
            var P = c.paper([480, 540], 400, 520, -7, { lines: [0.5, 0, 0.86, 0.74, 0.8, 0.6], gap: 56 });
            var hb = [P(-140, -210), P(-30, -210), P(-30, -160), P(-140, -160)];
            for (var i = 0; i < 4; i++) c.line(hb[i], hb[(i + 1) % 4], 7, 2, 2);
            c.layer();
            var base = P(80, 120), up = this.lift[f], ch = [base[0] + up * 0.3, base[1] - up];
            var tube = [ch, [ch[0] + 90, ch[1] - 60], [base[0] + 170, base[1] - 210], [base[0] + 170, base[1] - 360], [base[0] + 230, base[1] - 430]];
            c.stroke(tube, 13, { taper: [0.02, 0.05], jit: 2 });
            var ya = tube[4], el = [ya[0] - 90, ya[1] - 90], er = [ya[0] + 70, ya[1] - 110];
            c.stroke([ya, [ya[0] - 50, ya[1] - 20], el], 11, { taper: [0.05, 0.1], jit: 1.5 });
            c.stroke([ya, [ya[0] + 30, ya[1] - 50], er], 11, { taper: [0.05, 0.1], jit: 1.5 });
            [el, er].forEach(function (e) { c.fill("paper", ellipse(e[0], e[1], 13, 13, 8), 4); c.loop(e[0], e[1], 13, 13, 8, 1.0); });
            c.layer();
            c.fill("clay", ellipse(ch[0], ch[1], 62, 62, 14), 6);
            c.loop(ch[0], ch[1], 66, 66, 13, 1.04);
            c.loop(ch[0], ch[1], 30, 30, 7, 1.0);
            var n = this.pulse[f];
            for (i = 0; i < n; i++) c.stroke(arc(ch[0] - 12, ch[1] + 4, 96 + i * 26, 150, 210, 6), 7, { taper: [0.3, 0.3], jit: 1 });
        }
    };
    SCENES.lc.frames = SCENES.lc.lift.length;

    // 落地页首屏：一张陶土色卡片上的线描。
    // 右边一道黑线侧脸，左下一只黑线的手托着；手上方浮着一张白线单据，外面绕两圈白色轨道，
    // 三个小点沿轨道一格一格地转（"在核对"）；隔一会儿纸上画出一个白勾，停住，再清掉重来。
    // 卡片底色由外面的容器给；纸色（--card）设成同一个底色，填充就只起"遮住后面的线"的作用。
    SCENES.hero = {
        seed: 97, frames: 60, view: "0 0 1000 1000",
        draw: function (c, f) {
            var O = [410, 455];
            function orbit(rx, ry, ang, th) { return rot([O[0] + rx * Math.cos(th), O[1] + ry * Math.sin(th)], ang, O); }
            // 两圈轨道（白线）
            c.loop(O[0], O[1], 255, 92, 6, 1.04, 22, "lineink");
            c.loop(O[0], O[1], 235, 84, 6, 1.04, -28, "lineink");
            // 单据：纸色打底遮住轨道中间那段，四边白线
            c.layer();
            var W = 108, H = 140, A = -8;
            function P(x, y) { return rot([O[0] + x, O[1] + y], A, O); }
            var tl = P(-W, -H), tr = P(W, -H), br = P(W, H), bl = P(-W, H);
            c.fill("paper", [tl, tr, br, bl], 0);
            var self = c;
            [[tl, tr, 10, 8, -6], [tr, br, 9, -4, 10], [br, bl, 10, 6, -2], [bl, tl, 9, -14, 4]].forEach(function (e) {
                var dx = e[1][0] - e[0][0], dy = e[1][1] - e[0][1], L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L;
                var s0 = [e[0][0] - ux * e[3], e[0][1] - uy * e[3]], s1 = [e[1][0] + ux * e[4], e[1][1] + uy * e[4]];
                self.stroke([s0, [(s0[0] + s1[0]) / 2 + self.u(-3, 3), (s0[1] + s1[1]) / 2 + self.u(-3, 3)], s1], e[2], { taper: [0.12, 0.18], jit: 1.5, kind: "lineink" });
            });
            [0.78, 0.6, 0.7].forEach(function (ln, i) {
                var y = -H + 52 + i * 40, a = P(-W + 36, y), b = P(-W + 36 + 150 * ln, y);
                c.stroke([a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + c.u(-2, 2)], b], 7, { taper: [0.2, 0.3], jit: 1.2, kind: "lineink" });
            });
            // 黑线侧脸：额头 → 眉骨 → 鼻梁 → 鼻尖 → 嘴 → 下巴 → 脖子，一笔下来，朝左看着单据
            c.layer();
            c.stroke([[960, 40], [880, 52], [818, 96], [780, 160], [756, 224], [748, 250], [756, 268], [735, 302], [700, 352], [726, 372], [742, 382],
                [728, 402], [744, 414], [730, 432], [752, 452], [744, 494], [790, 520], [808, 600], [800, 720], [820, 860], [860, 1010]],
                12, { taper: [0.1, 0.05], jit: 2 });
            // 眼睛：一小道弧 + 眼珠；第 40 格眨一下
            if (f === 40 || f === 41) c.stroke([[758, 262], [784, 262]], 8, { taper: [0.2, 0.2], jit: 0.6 });
            else {
                c.stroke([[752, 256], [768, 248], [786, 256]], 7, { taper: [0.2, 0.2], jit: 0.6 });
                c.blob(764, 264, 8, 7, 0.1, "ink");
            }
            // 黑线的手：从左下伸进来，掌心朝上平托（小指一侧朝外），指尖微微向上收；
            // 拇指在手掌另一侧，只露出一截，顺着手指方向斜伸出去
            c.stroke([[262, 1010], [278, 944], [326, 892], [418, 862], [506, 846], [562, 832], [596, 808], [604, 784], [590, 770]],
                13, { taper: [0.05, 0.25], jit: 2 });
            c.stroke([[590, 772], [560, 786], [516, 794], [470, 798], [424, 804]], 12, { taper: [0.25, 0.1], jit: 1.5 });
            c.stroke([[424, 804], [404, 776], [418, 748], [452, 730], [482, 728], [488, 744], [462, 768], [452, 798]], 12, { taper: [0.1, 0.3], jit: 1.5 });
            c.stroke([[424, 804], [360, 816], [282, 838], [212, 878], [160, 936], [128, 1010]], 13, { taper: [0.1, 0.05], jit: 2 });
            // 指尖收拢的几道短弧
            [[[566, 786], [552, 810]], [[528, 794], [516, 818]]].forEach(function (l) {
                c.stroke(l, 7, { taper: [0.3, 0.5], jit: 1 });
            });
            // 轨道上的三个小点（白），每格往前走一步
            c.layer();
            var T = 2 * Math.PI * f / 60;
            [[255, 92, 22, 2 * T], [235, 84, -28, 3 * T + 2.1], [255, 92, 22, 2 * T + 3.4]].forEach(function (d) {
                var q = orbit(d[0], d[1], d[2], d[3]);
                c.fill("lineink", ellipse(q[0], q[1], 13, 13, 8), 4);
            });
            // 白勾：第 14–16 格画出来，停到第 50 格，再清掉
            if (f >= 14 && f <= 50) {
                var ck = P(30, 70), k = f === 14 ? 0.35 : (f === 15 ? 0.7 : 1);
                c.stroke([[ck[0] - 38, ck[1] - 8], [ck[0] - 10, ck[1] + 24], [ck[0] + 48, ck[1] - 44]], 13, { taper: [0.25, 0.35], jit: 1, kind: "lineink", upto: k });
            }
        }
    };

    // 发现问题：不做动作，只有线条颤动（宣传材料用）
    SCENES.issue = {
        seed: 23, frames: 1, view: "140 180 740 700",
        draw: function (c) {
            c.blob(330, 330, 190, 10, 0.08, "soft");
            var P = c.paper([450, 520], 400, 520, 5, { lines: [0.82, 0.7, 0.88, 0.6, 0.76], gap: 62 });
            var a = P(-140, -51), b = P(-140 + 280 * 0.88, -51);
            c.loop((a[0] + b[0]) / 2 + 6, (a[1] + b[1]) / 2, 175, 34, 9, 1.12, 5, "clayink");
            c.layer();
            var mx = 690, my = 640, mr = 108;
            c.fill("paper", ellipse(mx, my, mr, mr, 18), 6);
            c.stroke([[mx - 60, my - 14], [mx - 20, my - 22], [mx + 20, my - 14], [mx + 58, my - 22]], 13, { taper: [0.15, 0.2], jit: 1.5 });
            c.stroke([[mx - 58, my + 30], [mx - 10, my + 24], [mx + 30, my + 30]], 13, { taper: [0.15, 0.2], jit: 1.5 });
            c.loop(mx, my, mr, mr, 16, 1.04);
            var ang = Math.PI / 4, hs = [mx + (mr + 6) * Math.cos(ang), my + (mr + 6) * Math.sin(ang)];
            var he = [hs[0] + 190 * Math.cos(ang), hs[1] + 190 * Math.sin(ang)], nx = -Math.sin(ang), ny = Math.cos(ang);
            c.solid([[hs[0] + nx * 13, hs[1] + ny * 13], [he[0] + nx * 19, he[1] + ny * 19], [he[0] + 8 * Math.cos(ang), he[1] + 8 * Math.sin(ang)],
                [he[0] - nx * 19, he[1] - ny * 19], [hs[0] - nx * 13, hs[1] - ny * 13]]);
        }
    };

    // 审单员（标志）：大部分时间不动，偶尔眨一下眼，看一眼纸上的勾再抬回来
    SCENES.inspector = {
        seed: 303, view: "125 85 760 895",
        build: function () {
            var s = [], i;
            for (i = 0; i < 18; i++) s.push("n");
            s.push("b");
            for (i = 0; i < 12; i++) s.push("n");
            for (i = 0; i < 9; i++) s.push("d");
            for (i = 0; i < 8; i++) s.push("n");
            s.push("b", "n", "n", "b");
            for (i = 0; i < 6; i++) s.push("n");
            return s;
        },
        draw: function (c, f) {
            var eye = this.seq[f];
            c.blob(651, 299, 175, 10, 0.12);
            c.layer();
            c.fill("paper", ellipse(500, 375, 168, 178), 6);
            c.loop(500, 375, 168, 178, 26, 1.06);
            c.stroke([[462, 214], [478, 168], [508, 196], [530, 158]], 20, { taper: [0.2, 0.4], jit: 2 });
            [-1, 1].forEach(function (sg) { c.loop(500 + sg * 62, 392, 50, 46.5, 19, 1.04); });
            c.line([484, 388], [516, 388], 15);
            c.layer();
            var P = c.paper([500, 745], 640, 420, -3, { lines: [0.72, 0.5], lineW: 26, top: 130, gap: 95, edgeW: 30 });
            c.check(P(185, 120), 2.3, 32, "clayink");
            c.layer();
            [-240, 132].forEach(function (x0) {
                for (var i = 0; i < 4; i++) {
                    var q = P(x0 + i * 36, -210);
                    c.fill("paper", ellipse(q[0], q[1] + 4, 19, 34), 6);
                    c.loop(q[0], q[1] + 4, 19, 34, 17, 1.02);
                }
            });
            // 眼睛最后画（在眼镜那一层），随机数顺序不受眨眼影响
            c.on(1);
            [-1, 1].forEach(function (sg) {
                var gx = 500 + sg * 62;
                if (eye === "b") c.stroke([[gx - 20, 401], [gx + 22, 399]], 11, { taper: [0.2, 0.2], jit: 0.6 });
                else if (eye === "d") c.blob(gx + 16, 412, 13, 7, 0.1, "ink");
                else c.blob(gx + 4, 400, 13, 7, 0.1, "ink");
            });
        }
    };
    SCENES.inspector.seq = SCENES.inspector.build();
    SCENES.inspector.frames = SCENES.inspector.seq.length;

    // ------------------------------------------------------------ 播放
    function reducedMotion() {
        if (document.documentElement.dataset.motion === "reduce") return true;
        return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    }

    function mount(box, name, opts) {
        var scene = SCENES[name];
        if (!scene || !box) return function () {};
        opts = opts || {};
        var id = "dztdd" + (++uid);
        var defs = '<defs>' +
            '<filter id="' + id + 'r" x="-5%" y="-5%" width="110%" height="110%">' +
            '<feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="3" result="n"/>' +
            '<feDisplacementMap in="SourceGraphic" in2="n" scale="3.2" xChannelSelector="R" yChannelSelector="G"/></filter>' +
            '<filter id="' + id + 'g" x="-10%" y="-10%" width="120%" height="120%">' +
            '<feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="8" result="w"/>' +
            '<feDisplacementMap in="SourceGraphic" in2="w" scale="14" xChannelSelector="R" yChannelSelector="G" result="d"/>' +
            '<feTurbulence type="fractalNoise" baseFrequency="1.4" numOctaves="1" seed="5" result="g"/>' +
            '<feColorMatrix in="g" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -5 4.15" result="m"/>' +
            '<feComposite in="d" in2="m" operator="in"/></filter></defs>';
        box.innerHTML = '<svg class="dzt-doodle" viewBox="' + (scene.view || "0 0 1000 1000") + '" role="img" aria-hidden="true">' + defs + '<g></g></svg>';
        var g = box.querySelector("g");
        var cache = {};
        function frame(f, v) {
            var key = f * BOIL + v;
            if (!cache[key]) {
                var c = new Canvas(scene.seed * 7 + v * 131);
                scene.draw(c, f);
                cache[key] = c.render(id);
            }
            return cache[key];
        }
        var N = scene.frames;
        if (reducedMotion()) {
            g.innerHTML = frame(N - 1, 0);
            return function () {};
        }

        var f = 0, v = 0, last = 0, raf = 0, stopped = false, visible = true, r = rng(scene.seed);
        function tick(now) {
            if (stopped) return;
            if (!box.isConnected) { stop(); return; }
            raf = requestAnimationFrame(tick);
            if (!visible || document.hidden || now - last < 1000 / FPS) return;
            last = now;
            g.innerHTML = frame(f, v);
            v = (v + 1 + (r() < 0.3 ? 1 : 0)) % BOIL;      // 抖动版本不按固定顺序轮换，免得看出规律
            if (f < N - 1) f++;
            else if (!opts.once) f = 0;
        }
        var io = null;
        if (window.IntersectionObserver) {
            io = new IntersectionObserver(function (es) {
                var now = es[0].isIntersecting;
                if (now && !visible) f = 0;      // 重新露出来（比如拖拽提示层再次出现）从头播
                visible = now;
            });
            io.observe(box);
        }
        function stop() {
            stopped = true;
            cancelAnimationFrame(raf);
            if (io) io.disconnect();
        }
        g.innerHTML = frame(0, 0);
        raf = requestAnimationFrame(tick);
        return stop;
    }

    // ------------------------------------------------------------ 登录卡上的审单员
    /* 标志里那个审单员，从登录卡上沿探出头、两手各四指扒着卡边（头、眼镜、手指的画法与标志同一套坐标）。
       卡边就是 HTML 卡片的上边框：头在边线以下的部分裁掉（看起来在卡后面），手指压在边线上。
       会对口令框起反应：平时眨眼、偶尔低头；点进输入框盯着看；开始输口令就闭眼把脸扭开（不偷看）；
       输错摇头，输对点一下头。用法：var p = DZTDoodle.peek(容器); p.mode("idle"|"watch"|"shy"); p.play("no"|"yes", 回调)。 */
    var EDGE = 540;
    function drawPeek(head, hands, st) {
        var hx = 500 + st.dx, hy = 375 + st.dy, fx = st.fx || 0;
        // 标志右上角那块陶土色（不跟着摇头动，像标志里一样钉在背后）
        head.blob(640, 300, 150, 10, 0.12);
        head.layer();
        head.fill("paper", ellipse(hx, hy, 168, 178), 6);
        head.loop(hx, hy, 168, 178, 26, 1.06);
        head.stroke([[hx - 38, hy - 161], [hx - 22, hy - 207], [hx + 8, hy - 179], [hx + 30, hy - 217]], 20, { taper: [0.2, 0.4], jit: 2 });
        // 眼镜和眼睛可以单独偏一点（扭头 = 脸上的东西往一边挪，头的轮廓不动）
        var gx0 = hx + fx, gy = hy + 17;
        [-1, 1].forEach(function (sg) { head.loop(gx0 + sg * 62, gy, 50, 46.5, 19, 1.04); });
        head.line([gx0 - 16, gy - 4], [gx0 + 16, gy - 4], 15);
        [-1, 1].forEach(function (sg) {
            var gx = gx0 + sg * 62;
            if (st.eye === "b") head.stroke([[gx - 20, gy + 9], [gx + 22, gy + 7]], 11, { taper: [0.2, 0.2], jit: 0.6 });
            else if (st.eye === "shut") head.stroke([[gx - 22, gy + 10], [gx, gy - 6], [gx + 22, gy + 10]], 11, { taper: [0.2, 0.2], jit: 0.6 });
            else if (st.eye === "down") head.blob(gx + 2, gy + 20, 13, 7, 0.1, "ink");
            else if (st.eye === "side") head.blob(gx + 16, gy + 4, 13, 7, 0.1, "ink");
            else if (st.eye === "look") head.blob(gx + st.ex, gy + st.ey, 13, 7, 0.1, "ink");
            else head.blob(gx + 4, gy + 8, 13, 7, 0.1, "ink");
        });
        [260, 632].forEach(function (x0) {
            for (var i = 0; i < 4; i++) {
                var q = [x0 + i * 36, EDGE + (i === 0 || i === 3 ? 3 : 0)];
                hands.fill("paper", ellipse(q[0], q[1] + 4, 19, 34), 6);
                hands.loop(q[0], q[1] + 4, 19, 34, 17, 1.02);
            }
        });
    }
    function peek(box) {
        var id = "dztdd" + (++uid);
        box.innerHTML = '<svg class="dzt-doodle" viewBox="226 140 548 460" aria-hidden="true">' +
            '<defs><filter id="' + id + 'r" x="-5%" y="-5%" width="110%" height="110%">' +
            '<feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="3" result="n"/>' +
            '<feDisplacementMap in="SourceGraphic" in2="n" scale="3.2" xChannelSelector="R" yChannelSelector="G"/></filter>' +
            '<filter id="' + id + 'g" x="-10%" y="-10%" width="120%" height="120%">' +
            '<feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="8" result="w"/>' +
            '<feDisplacementMap in="SourceGraphic" in2="w" scale="14" xChannelSelector="R" yChannelSelector="G" result="d"/>' +
            '<feTurbulence type="fractalNoise" baseFrequency="1.4" numOctaves="1" seed="5" result="g"/>' +
            '<feColorMatrix in="g" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -5 4.15" result="m"/>' +
            '<feComposite in="d" in2="m" operator="in"/></filter>' +
            '<clipPath id="' + id + 'c"><rect x="0" y="0" width="1000" height="' + EDGE + '"/></clipPath></defs>' +
            '<g clip-path="url(#' + id + 'c)"></g><g></g></svg>';
        var gs = box.querySelectorAll("g"), gHead = gs[0], gHands = gs[1];
        var cache = {};
        function show(st, v) {
            var key = [st.eye, st.dx, st.dy, st.fx || 0, st.ex || 0, st.ey || 0, v].join(",");
            if (!cache[key]) {
                var h = new Canvas(919 + v * 131), k = new Canvas(577 + v * 131);
                drawPeek(h, k, st);
                cache[key] = [h.render(id), k.render(id)];
            }
            gHead.innerHTML = cache[key][0];
            gHands.innerHTML = cache[key][1];
        }
        function S(eye, dx, dy, fx) { return { eye: eye, dx: dx || 0, dy: dy || 0, fx: fx || 0 }; }
        function rep(st, n) { var a = []; for (var i = 0; i < n; i++) a.push(st); return a; }
        // 各状态的循环：大部分时间不动，偶尔眨眼 / 看一眼别处
        var LOOPS = {
            idle: [].concat(rep(S("n"), 22), [S("b")], rep(S("n"), 14), rep(S("side"), 10), rep(S("n"), 9), [S("b"), S("n"), S("n"), S("b")], rep(S("n"), 8)),
            watch: [].concat(rep(S("down"), 26), [S("b")], rep(S("down"), 18)),
            shy: [].concat(rep(S("shut", 0, 0, -22), 30))
        };
        var ONCE = {
            no: [S("n", -14), S("n", 14), S("n", -14), S("n", 14), S("n", -7), S("n", 7), S("n")].concat(rep(S("down"), 6)),
            yes: [S("shut", 0, 12), S("shut", 0, 24), S("shut", 0, 24), S("shut", 0, 10), S("n")]
        };
        var mode = "idle", f = 0, v = 0, once = null, onceCb = null, last = 0, raf = 0, r = rng(41), visible = true;
        var still = reducedMotion();
        // 眼睛跟鼠标：鼠标最近 4 秒动过、又没在输口令时，瞳孔朝鼠标那边看（照样会眨眼）。
        // 偏移量取整到 4 个单位一档，缓存的帧数有限
        var gaze = null, gazeAt = 0;
        function look(x, y) {
            var svg = box.firstChild, rc = svg && svg.getBoundingClientRect();
            if (!rc || !rc.width) return;
            var k = rc.width / 548, cx = rc.left + (500 - 226) * k, cy = rc.top + (392 - 140) * k;
            var dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy) || 1, m = 22 * Math.min(1, d / 260);
            gaze = [Math.round(dx / d * m / 4) * 4, Math.round(dy / d * m / 4) * 4];
            gazeAt = performance.now();
            if (still) show(cur(), 0);
        }
        function cur() {
            if (once) return once[Math.min(f, once.length - 1)];
            var st = LOOPS[mode][f % LOOPS[mode].length];
            if (mode === "idle" && gaze && performance.now() - gazeAt < 4000 && st.eye !== "b") {
                return { eye: "look", dx: 0, dy: 0, fx: 0, ex: gaze[0], ey: gaze[1] };
            }
            return st;
        }
        function tick(now) {
            if (!box.isConnected) return;
            raf = requestAnimationFrame(tick);
            if (!visible || document.hidden || now - last < 1000 / FPS) return;
            last = now;
            show(cur(), v);
            v = (v + 1 + (r() < 0.3 ? 1 : 0)) % BOIL;
            f++;
            if (once && f >= once.length) {
                once = null; f = 0;
                var cb = onceCb; onceCb = null;
                if (cb) cb();
            }
        }
        if (window.IntersectionObserver) {
            new IntersectionObserver(function (es) { visible = es[0].isIntersecting; }).observe(box);
        }
        show(S("n"), 0);
        if (!still) raf = requestAnimationFrame(tick);
        return {
            look: look,
            mode: function (m) {
                if (!LOOPS[m] || m === mode) return;
                mode = m;
                if (!once) f = 0;
                if (still) show(LOOPS[m][0], 0);
            },
            play: function (name, cb) {
                if (still || !ONCE[name]) { if (cb) cb(); return; }
                once = ONCE[name]; onceCb = cb || null; f = 0;
            }
        };
    }

    // ------------------------------------------------------------ 审核结论章
    /* 报告右上角那枚批注章：四边各一笔软笔（角上出头 / 不封口），内外两道框，楷体字，
       整枚章压一层印泥质感（边缘不齐 + 没盖实的白点）。颜色 = currentColor，跟着结论走（红 = 要改，绿 = 通过）。
       出现时"落"一下：大而淡 → 略小 → 落定，每格 0.1 秒，之后不动（章是盖在纸上的，不该一直颤）。
       用法：<div class="dzt-seal" data-seal="需修改"><span>需修改</span></div>，里面的 span 是脚本没跑时的兜底。 */
    function seal(el) {
        var text = el.dataset.seal || el.textContent.trim(), n = text.length;
        var FS = 30, LS = FS * 0.14, W = Math.round(n * (FS + LS) + 46), H = 64;
        var seed = 0;
        for (var i = 0; i < text.length; i++) seed = seed * 31 + text.charCodeAt(i) | 0;
        var c = new Canvas(seed);
        function box(inset, w, over) {
            var tl = [inset + c.u(-1, 1), inset + c.u(-1, 1)], tr = [W - inset + c.u(-1, 1), inset + c.u(-1, 1)];
            var br = [W - inset + c.u(-1, 1), H - inset + c.u(-1, 1)], bl = [inset + c.u(-1, 1), H - inset + c.u(-1, 1)];
            c.line(tl, tr, w, over, -over * 0.6, 0.6, [0.1, 0.15]);
            c.line(tr, br, w * 0.92, -over * 0.4, over, 0.6, [0.1, 0.15]);
            c.line(br, bl, w, over * 0.8, -over * 0.3, 0.6, [0.1, 0.15]);
            c.line(bl, tl, w * 0.92, -over, over * 0.5, 0.6, [0.1, 0.15]);
        }
        box(4, 4.6, 4);
        box(9.5, 1.7, 1.5);
        var id = "dztse" + (++uid), ds = "";
        c.layers.forEach(function (layer) { layer.forEach(function (it) { ds += '<path d="' + it[1] + '"/>'; }); });
        el.innerHTML = '<svg viewBox="-4 -4 ' + (W + 8) + " " + (H + 8) + '" width="' + (W + 8) + '" height="' + (H + 8) + '" aria-hidden="true">' +
            '<defs><filter id="' + id + '" x="-5%" y="-5%" width="110%" height="110%">' +
            '<feTurbulence type="fractalNoise" baseFrequency="0.09" numOctaves="2" seed="' + (Math.abs(seed) % 97) + '" result="w"/>' +
            '<feDisplacementMap in="SourceGraphic" in2="w" scale="1.3" xChannelSelector="R" yChannelSelector="G" result="d"/>' +
            '<feTurbulence type="fractalNoise" baseFrequency="0.45" numOctaves="2" seed="' + (Math.abs(seed) % 89 + 3) + '" result="g"/>' +
            '<feColorMatrix in="g" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -9 7.4" result="m"/>' +
            '<feComposite in="d" in2="m" operator="in"/></filter></defs>' +
            '<g filter="url(#' + id + ')" fill="currentColor">' + ds +
            '<text x="' + (W / 2 + LS / 2) + '" y="' + (H / 2 + FS * 0.36) + '" text-anchor="middle" font-size="' + FS + '" letter-spacing="' + LS + '"' +
            ' font-family="&quot;DZT Kai&quot;, &quot;LXGW WenKai&quot;, KaiTi, &quot;Kaiti SC&quot;, STKaiti, serif">' + esc(text) + "</text></g></svg>";
        var svg = el.firstChild;
        if (reducedMotion()) return;
        // 落章：等它第一次露出来再播（翻历史、滚动到报告时也看得到这一下）
        svg.style.opacity = "0";
        var steps = [["scale(1.28)", "0.3"], ["scale(0.95)", "1"], ["scale(1)", "1"]];
        function play() {
            steps.forEach(function (st, k) {
                setTimeout(function () { svg.style.transform = st[0]; svg.style.opacity = st[1]; }, 100 * k);
            });
        }
        if (window.IntersectionObserver) {
            var io = new IntersectionObserver(function (es) {
                if (!es[0].isIntersecting) return;
                io.disconnect();
                play();
            });
            io.observe(el);
        } else play();
    }
    function esc(t) { return String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

    // ------------------------------------------------------------ 自动挂载
    function scan(root) {
        var seals = [];
        if (root.matches && root.matches(".dzt-seal[data-seal]")) seals.push(root);
        if (root.querySelectorAll) seals = seals.concat([].slice.call(root.querySelectorAll(".dzt-seal[data-seal]")));
        seals.forEach(function (el) {
            if (el.dataset.ddOn) return;
            el.dataset.ddOn = "1";
            seal(el);
        });
        var list = [];
        if (root.matches && root.matches(".dzt-dd[data-doodle]")) list.push(root);
        if (root.querySelectorAll) list = list.concat([].slice.call(root.querySelectorAll(".dzt-dd[data-doodle]")));
        list.forEach(function (el) {
            if (el.dataset.ddOn) return;
            el.dataset.ddOn = "1";
            mount(el, el.dataset.doodle, { once: el.hasAttribute("data-once") });
        });
    }
    function start() {
        scan(document);
        if (window.MutationObserver) {
            new MutationObserver(function (ms) {
                ms.forEach(function (m) { [].forEach.call(m.addedNodes, function (n) { if (n.nodeType === 1) scan(n); }); });
            }).observe(document.body, { childList: true, subtree: true });
        }
    }
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();

    window.DZTDoodle = { mount: mount, scan: scan, seal: seal, peek: peek, names: Object.keys(SCENES) };
})();
