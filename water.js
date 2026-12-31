// 一番上の、水に浮かぶ名前。HTMLの h1 の文字を、1字ずつ線で描く。
// 文字は、重さと浮く力だけで動く。空中では落ち、水の中では沈んだ分だけ押し上げられる。
// つかんで投げられる。だれもさわらないと、水が静まって、描くのも止まる。
// 動かないときは、h1 の文字がそのまま見える。
(() => {
  const hero = document.querySelector(".hero");
  const title = hero.querySelector("h1");
  const canvas = hero.querySelector("canvas");
  const g = canvas.getContext("2d");
  const under = document.createElement("canvas"); // 水の中の文字を描いておく紙
  const ug = under.getContext("2d");
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const wide = matchMedia("(min-width: 68.75rem)");
  const TAU = Math.PI * 2;
  const clamp = (v, low, high) => Math.max(low, Math.min(high, v));

  // 1秒60こまで数える。単位は px とこま
  const GRAVITY = 0.4;
  const BUOYANCY = 1.5; // 全部沈んだとき、重さの何倍で押し上げるか
  const DRAG = 0.045; // 水の抵抗
  const CELL = 6; // 水面を計算する間隔

  // 色。water の2つ目は style.css の .hero の背景と同じ
  const LIGHT = { paper: "#fdfdfc", water: ["#dfe9ea", "#d0dfe3"], line: "#2a3140", must: "#d9b464", fur: "#fdfdfb" };
  const DARK = { paper: "#1a1d26", water: ["#1f2d37", "#233640"], line: "#e9ebf0", must: "#be9f5b", fur: "#35495a" };
  const dark = () => document.documentElement.dataset.theme === "dark";
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const mix = (a, b, p) => (Array.isArray(a) ? a.map((v, i) => mix(v, b[i], p)) : `rgb(${rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * p))})`);
  const colors = () => Object.fromEntries(Object.keys(LIGHT).map((key) => [key, mix(LIGHT[key], DARK[key], sky.night)]));

  // ---- 文字の形。小文字の高さを100とした線で、左下が (0, 0) ----
  const STROKE = 10.5;
  const GAP = 33;
  const WIDTH = { k: 64, a: 94, m: 148, o: 98, n: 80, h: 80, s: 62, i: 4 };
  const arch = (q, x, w) => { q.moveTo(x, -56); q.bezierCurveTo(x, -113, x + w, -113, x + w, -56); q.lineTo(x + w, 0); };
  const line = (q, ...points) => points.forEach(([x, y], i) => (i ? q.lineTo(x, y) : q.moveTo(x, y)));
  const SHAPE = {
    k(q) { line(q, [0, -186], [0, 0]); line(q, [58, -96], [2, -38]); line(q, [20, -56], [62, 0]); },
    a(q) { q.moveTo(94, -48); q.arc(47, -48, 47, 0, TAU); line(q, [94, -97], [94, 0]); },
    m(q) { line(q, [0, -97], [0, 0]); arch(q, 0, 74); arch(q, 74, 74); },
    n(q) { line(q, [0, -97], [0, 0]); arch(q, 0, 80); },
    h(q) { line(q, [0, -186], [0, 0]); arch(q, 0, 80); },
    o(q) { q.arc(49, -48, 49, 0, TAU); },
    s(q) { q.moveTo(57, -79); q.bezierCurveTo(50, -105, 7, -105, 7, -73); q.bezierCurveTo(7, -42, 60, -60, 60, -26); q.bezierCurveTo(60, 5, 10, 5, 2, -22); },
    i(q) { line(q, [2, -95], [2, 0]); line(q, [2, -134], [2.01, -134]); },
  };
  const WORD = [...title.textContent.trim()];
  if (!g || !WORD.every((ch) => SHAPE[ch])) return; // 描けない字があるときは、HTMLの文字のまま見せる

  const paint = (q, l, c) => {
    q.save();
    q.translate(l.x, l.y);
    q.scale(l.u, l.u);
    q.translate(0, -48);
    q.rotate(l.a);
    q.translate(-l.w / 2, 48);
    q.lineCap = q.lineJoin = "round";
    q.strokeStyle = c.line;
    q.lineWidth = l.ring ? STROKE + 6.5 : STROKE;
    q.beginPath();
    SHAPE[l.ch](q);
    q.stroke();
    if (l.ring) { // 最初の o は浮き輪
      q.strokeStyle = c.must;
      q.lineWidth = STROKE + 3.5;
      q.stroke();
      q.strokeStyle = c.fur;
      q.lineCap = "butt";
      for (let k = 0; k < 4; k += 1) { q.beginPath(); q.arc(49, -48, 49, k * TAU / 4 + .55, k * TAU / 4 + .95); q.stroke(); }
    }
    q.restore();
  };

  // ---- 並べる。広い画面は1行、せまい画面は2行 ----
  let W, H, dpr, letters, pools, animal;
  let drops = [];
  let hold = null;
  let mouse = null;
  let idle = 0; // さわってからのこま数
  let time = 0;
  const REST = { y: [-2, 4, -3, 12, 0, -8, 2, 5, -4, 0, -6], a: [-3, 2, -1, 0, 3, 0, -2, 3, -4, 2, 6] };
  const layout = () => {
    const box = hero.getBoundingClientRect();
    const area = title.getBoundingClientRect();
    const top = area.top - box.top;
    W = box.width;
    H = box.height;
    dpr = Math.min(devicePixelRatio || 1, 2);
    for (const c of [canvas, under]) { c.width = W * dpr; c.height = H * dpr; }
    const one = wide.matches || WORD.length < 7;
    const side = wide.matches ? W * .07 : 26;
    letters = [];
    pools = [];
    drops = [];
    hold = null;
    (one ? [WORD] : [WORD.slice(0, 6), WORD.slice(6)]).forEach((word, row) => {
      const total = word.reduce((sum, ch) => sum + WIDTH[ch] + GAP, -GAP);
      const tall = one ? .0029 : [.00116, .0021][row];
      const u = Math.min((W - 2 * side) / total, area.height * tall);
      const base = top + area.height * (one ? .58 : [.23, .66][row]);
      const count = Math.ceil(W / CELL) + 2;
      const pool = { y: base - 20 * u, u, h: new Float32Array(count), v: new Float32Array(count) };
      pools.push(pool);
      let x = (W - total * u) / 2;
      for (const ch of word) {
        const i = letters.length;
        const w = WIDTH[ch];
        const home = x + w * u / 2;
        const deep = (20 + REST.y[i % 11]) * u; // 静かなとき、水に入っている深さ
        const tilt = REST.a[i % 11] * Math.PI / 180;
        letters.push({ ch, w, u, pool, home, deep, tilt, ring: i === WORD.indexOf("o"), x: home, y: pool.y + deep, a: tilt, vx: 0, vy: 0, va: 0, wet: true });
        x += (w + GAP) * u;
      }
    });
    const pool = pools.at(-1);
    const goal = W * .6;
    animal = { x: goal, y: pool.y + Math.min(wide.matches ? 140 : 86, (top + area.height - pool.y) * .62), v: 0, face: 1, to: 1, goal };
    scatter();
  };

  // ---- 水面 ----
  const surface = (pool, x) => {
    const at = clamp(x / CELL, 0, pool.h.length - 2);
    const i = Math.floor(at);
    return pool.y + pool.h[i] + (pool.h[i + 1] - pool.h[i]) * (at - i);
  };
  const press = (pool, x, power, radius = 8) => {
    const c = x / CELL;
    for (let i = Math.max(0, Math.ceil(c - radius)); i <= Math.min(pool.h.length - 1, c + radius); i += 1) pool.v[i] += power * (1 + Math.cos((i - c) / radius * Math.PI)) / 2;
  };
  const flow = (pool) => {
    const { h, v } = pool;
    const last = h.length - 1;
    const calm = idle > 240 ? .96 : .988;
    let most = 0;
    for (let i = 0; i <= last; i += 1) v[i] = (v[i] + (h[Math.max(0, i - 1)] + h[Math.min(last, i + 1)] - 2 * h[i]) * .24 - h[i] * .0008) * calm;
    for (let i = 0; i <= last; i += 1) { h[i] = clamp(h[i] + v[i], -16, 16); most = Math.max(most, Math.abs(v[i])); }
    return most;
  };

  // ---- 文字の動き ----
  const move = (l) => {
    if (hold?.l === l) {
      l.vx = (mouse.x - hold.dx - l.x) * .3;
      l.vy = (mouse.y - hold.dy - l.y) * .3;
      l.va = (l.va + l.vx * .0007 - l.a * .015) * .92;
    } else {
      const level = surface(l.pool, l.x);
      const depth = l.y - level;
      const sunk = clamp(depth / l.deep, 0, BUOYANCY);
      const wet = depth > 0;
      if (wet && !l.wet && l.vy > 2) {
        press(l.pool, l.x, Math.min(3, l.vy * .22), Math.max(5, l.w * l.u / CELL * .6));
        for (let k = 0; k < Math.min(5, l.vy * .5 - 1); k += 1) drops.push({ pool: l.pool, x: l.x + (Math.random() - .5) * l.w * l.u, y: level, vx: (Math.random() - .5) * 3, vy: -l.vy * (.25 + Math.random() * .25), r: 1.5 + Math.random() * 1.8 });
      }
      l.wet = wet;
      if (wet) {
        // 水の中では、まわりの水も一緒に動かすので、ゆっくりになる
        l.vy += GRAVITY * (1 - sunk) * .45;
        l.vy *= 1 - DRAG;
        // つないだ舟のように、もとの場所へゆっくり流れる
        l.vx = (l.vx + clamp((l.home - l.x) * .0005, -.04, .04)) * (1 - DRAG);
        const reach = 34 * l.u;
        const slope = (surface(l.pool, l.x + reach) - surface(l.pool, l.x - reach)) / (2 * reach);
        l.a = Math.atan2(Math.sin(l.a), Math.cos(l.a));
        l.va = (l.va + (l.tilt + slope * .6 - l.a) * .005) * .95;
      } else {
        l.vy += GRAVITY;
      }
    }
    l.x += l.vx;
    l.y += l.vy;
    l.a += l.va;
    if ((l.x < 30 && l.vx < 0) || (l.x > W - 30 && l.vx > 0)) { l.x = clamp(l.x, 30, W - 30); l.vx *= -.4; }
    return Math.max(Math.abs(l.vx) * 2, Math.abs(l.vy), Math.abs(l.va) * 60);
  };
  /** 水面で重なった文字は、そっと押し合う */
  const part = () => {
    letters.forEach((a, i) => letters.slice(i + 1).forEach((b) => {
      if (a.pool !== b.pool || !a.wet || !b.wet || Math.abs(a.y - b.y) > 70 * a.u) return;
      const gap = b.x - a.x;
      const near = (a.w + b.w) / 2 * a.u + STROKE * a.u - Math.abs(gap);
      if (near <= 0) return;
      const push = Math.min(.022, near * .001) * (Math.sign(gap) || 1);
      a.vx -= push;
      b.vx += push;
    }));
  };

  // ---- 空。明るい画面は太陽、暗い画面は月と星。up は 0 で水の中、1 で空の上 ----
  const sky = { night: 0, sun: { up: 0, v: 0 }, moon: { up: 0, v: 0 }, stars: [] };
  const scatter = () => {
    let seed = 11;
    const next = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    for (let k = 0; k < 20; k += 1) next();
    const count = wide.matches ? 34 : 16;
    const top = pools[0].y;
    sky.stars = Array.from({ length: count }, (_, k) => ({ x: (k + .15 + next() * .7) / count * W, y: top * (.06 + next() * .75), r: 1 + next() * 1.1, phase: next() * TAU, speed: .02 + next() * .02 }));
    for (const x of wide.matches ? [.11, .33, .53, .9] : [.12, .55]) sky.stars.push({ x: x * W, y: top * (.2 + next() * .35), r: 6 + next() * 3, phase: next() * TAU, speed: .02, cross: true });
  };
  const place = () => {
    const { y, u } = pools[0];
    return { x: W * (wide.matches ? .735 : .8), sunR: 126 * u, sunY: y - 42 * u + (1 - sky.sun.up) * 190 * u, moonR: 30 * u, moonY: y - 172 * u + (1 - sky.moon.up) * 215 * u };
  };
  const rise = (body, to) => {
    const from = body.up;
    body.v = (body.v + (to - body.up) * .0016) * .92;
    body.up += body.v;
    if (Math.abs(to - body.up) < .002 && Math.abs(body.v) < .001) { body.up = to; body.v = 0; }
    if ((from - .3) * (body.up - .3) < 0) press(pools[0], place().x, body.v > 0 ? -.5 : .5, 14);
    return body.v !== 0;
  };
  const turnSky = () => {
    const night = dark();
    const change = clamp((night ? 1 : 0) - sky.night, -.04, .04);
    sky.night = Math.abs(change) < .04 ? Number(night) : sky.night + change;
    // 沈むほうが先。水に入ってから、次が昇る
    const sun = rise(sky.sun, night || sky.moon.up > .2 ? 0 : 1);
    const moon = rise(sky.moon, night && sky.sun.up < .2 ? 1 : 0);
    return change !== 0 || sun || moon || (night && idle < 280);
  };
  const circle = (x, y, r) => { g.beginPath(); g.arc(x, y, Math.max(0, r), 0, TAU); };
  const drawSky = (c) => {
    const p = place();
    if (sky.night > .02) {
      g.fillStyle = "#f4ecd0";
      for (const s of sky.stars) {
        const near = mouse ? Math.max(0, 1 - Math.hypot(mouse.x - s.x, mouse.y - s.y) / 150) : 0;
        const glow = .5 + .5 * Math.sin(time * s.speed + s.phase);
        g.globalAlpha = sky.night * Math.min(1, .3 + .55 * glow + near * .4);
        if (s.cross) {
          const r = s.r * (.7 + .3 * glow + near * .4);
          const q = r * .13;
          g.beginPath();
          g.moveTo(s.x, s.y - r);
          for (const [a, b, x, y] of [[q, -q, r, 0], [q, q, 0, r], [-q, q, -r, 0], [-q, -q, 0, -r]]) g.quadraticCurveTo(s.x + a, s.y + b, s.x + x, s.y + y);
        } else circle(s.x, s.y, s.r);
        g.fill();
      }
      g.globalAlpha = 1;
    }
    if (sky.sun.up > .01) {
      circle(p.x, p.sunY, p.sunR);
      g.fillStyle = "#f0d99f";
      g.fill();
      g.strokeStyle = c.line;
      g.lineWidth = 1.5;
      g.stroke();
    }
    if (sky.moon.up > .01) {
      g.save();
      g.translate(p.x, p.moonY);
      g.rotate(-.35);
      g.fillStyle = "#e8dcb4";
      g.beginPath();
      g.arc(0, 0, p.moonR, .9, TAU - .9);
      g.quadraticCurveTo(-p.moonR * .42, 0, Math.cos(.9) * p.moonR, Math.sin(.9) * p.moonR);
      g.fill();
      g.restore();
    }
  };

  // ---- カモノハシ。水の中にマウスを入れると、ゆっくり寄ってくる ----
  const swim = () => {
    const far = animal.goal - animal.x;
    const want = Math.abs(far) > 50 ? Math.sign(far) * Math.min(1.5, Math.abs(far) * .008) : 0;
    animal.v += (want - animal.v) * .02;
    animal.x += animal.v;
    if (Math.abs(animal.v) > .15) animal.to = Math.sign(animal.v);
    const turn = animal.to - animal.face;
    animal.face = Math.abs(turn) < .02 ? animal.to : animal.face + turn * .05;
    return Math.abs(animal.v) > .03 || animal.face !== animal.to;
  };
  const drawAnimal = (c) => {
    const duck = animal;
    const s = clamp(W / 1250, .62, 1.15);
    g.save();
    g.translate(duck.x, duck.y + Math.sin(duck.x * .012) * 6);
    g.rotate(Math.cos(duck.x * .012) * .04 * Math.sign(duck.face));
    g.scale((duck.face < 0 ? -1 : 1) * Math.max(.2, Math.abs(duck.face)) * s, s);
    g.strokeStyle = c.line;
    g.lineJoin = g.lineCap = "round";
    g.lineWidth = 1.6 / s;
    const k=Math.sin(duck.x*.09)*.5,pa=(f,z)=>{g.beginPath();f();g.fillStyle=z;g.fill();g.stroke()};
    const foot=(x,y,a,z)=>{g.save();g.translate(x,y);g.rotate(a);g.scale(z,z);pa(()=>{g.moveTo(-9,-4);g.bezierCurveTo(-14,10,-24,20,-32,26);g.quadraticCurveTo(-24,28,-22,33);g.quadraticCurveTo(-14,30,-9,34);g.bezierCurveTo(0,24,8,10,9,-2)},c.must);
    g.restore();};
    foot(44,12,-k*.8,.8);pa(()=>{g.moveTo(-66,-10);g.bezierCurveTo(-92,-20,-134,-20,-146,-8);g.quadraticCurveTo(-150,0,-144,7);g.bezierCurveTo(-124,16,-92,14,-66,12)},c.fur);
    g.lineWidth=1/s;for(const q of [-122,-106,-90]){g.beginPath();g.moveTo(q-7,-8);g.lineTo(q+7,5);g.moveTo(q+7,-10);g.lineTo(q-7,7);g.stroke()}g.lineWidth=1.6/s;
    pa(()=>{g.moveTo(-80,2);g.bezierCurveTo(-72,-26,-20,-34,24,-26);g.bezierCurveTo(48,-23,64,-25,82,-20);g.bezierCurveTo(98,-15,102,-4,98,4);g.bezierCurveTo(92,14,74,15,58,17);g.bezierCurveTo(20,27,-58,26,-80,2)},c.fur);
    pa(()=>{g.moveTo(96,-10);g.bezierCurveTo(112,-9,126,-6,140,-6);g.bezierCurveTo(150,-5,150,5,140,6);g.bezierCurveTo(124,8,108,9,95,8);g.quadraticCurveTo(101,0,96,-10)},c.line);
    foot(38,14,k*.8,1);foot(-48,16,-k*.6+.3,.72);g.fillStyle=c.line;g.beginPath();g.arc(84,-8,2.6,0,TAU);g.fill();
    g.restore();
  };

  // ---- 描く ----
  const draw = () => {
    const c = colors();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    ug.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = c.paper;
    g.fillRect(0, 0, W, H);
    pools.forEach((pool, row) => {
      if (!row) drawSky(c);
      const mine = letters.filter((l) => l.pool === pool);
      ug.clearRect(0, 0, W, H);
      for (const l of mine) { paint(g, l, c); paint(ug, l, c); }
      const edge = () => {
        g.beginPath();
        g.moveTo(-4, pool.y + pool.h[0]);
        for (let i = 0; i < pool.h.length - 1; i += 1) g.quadraticCurveTo(i * CELL, pool.y + pool.h[i], (i + .5) * CELL, pool.y + (pool.h[i] + pool.h[i + 1]) / 2);
        g.lineTo(W + 8, pool.y + pool.h.at(-1));
      };
      g.save();
      edge();
      g.lineTo(W + 8, H + 4);
      g.lineTo(-4, H + 4);
      g.closePath();
      g.fillStyle = c.water[pools.length === 1 ? 1 : row];
      g.fill();
      g.clip();
      // 水の中の文字は、うすく、少しずれて見える
      g.globalAlpha = .66;
      const bottom = Math.min(H, Math.max(...mine.map((l) => l.y)) + 110 * pool.u);
      for (let y = Math.floor(pool.y - 18); y < bottom; y += 3) g.drawImage(under, 0, y * dpr, W * dpr, 3 * dpr, 2 + Math.sin(y * .1) * Math.min(2, Math.max(0, y - pool.y) * .06), y, W, 3);
      g.globalAlpha = 1;
      if (row === pools.length - 1) drawAnimal(c);
      g.restore();
      edge();
      g.lineWidth = 1.5;
      g.strokeStyle = c.line;
      g.stroke();
      g.fillStyle = c.water[1];
      g.lineWidth = 1.25;
      for (const d of drops) if (d.pool === pool) { circle(d.x, d.y, d.r); g.fill(); g.stroke(); }
    });
  };

  // ---- 動かす。動くものがなくなったら止める ----
  let running = false;
  let seen = true;
  let last = 0;
  let spare = 0;
  const STEP = 1000 / 60;
  const step = () => {
    time += 1;
    idle += 1;
    let busy = turnSky();
    for (const pool of pools) busy = flow(pool) > .012 || busy;
    part();
    for (const l of letters) busy = move(l) > .03 || busy;
    for (const d of drops) { d.vy += GRAVITY; d.x += d.vx; d.y += d.vy; }
    drops = drops.filter((d) => d.vy < 0 || d.y < surface(d.pool, d.x));
    return swim() || drops.length > 0 || hold !== null || busy;
  };
  const frame = (now) => {
    if (!running) return;
    spare = Math.min(spare + now - last, STEP * 4);
    last = now;
    let busy = true;
    for (; spare >= STEP; spare -= STEP) busy = step();
    draw();
    if (busy && seen) requestAnimationFrame(frame); else running = false;
  };
  const wake = () => {
    if (running || still || !seen) return;
    running = true;
    last = performance.now();
    spare = STEP;
    requestAnimationFrame(frame);
  };

  // ---- さわる ----
  const point = (event) => {
    const box = hero.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top, vx: 0, vy: 0 };
  };
  const find = (p, pad) => letters.findLast((l) => {
    const dx = (p.x - l.x) / l.u;
    const dy = (p.y - l.y) / l.u + 48;
    const x = dx * Math.cos(l.a) + dy * Math.sin(l.a);
    const y = dy * Math.cos(l.a) - dx * Math.sin(l.a);
    const more = STROKE / 2 + pad / l.u;
    return Math.abs(x) < l.w / 2 + more && y < 48 + more && y > ("kh".includes(l.ch) ? -138 : l.ch === "i" ? -92 : -50) - more;
  });
  const onSky = (p) => {
    const q = place();
    return p.y < pools[0].y && (dark() ? Math.hypot(p.x - q.x, p.y - q.moonY) < Math.max(24, q.moonR * 1.3) : Math.hypot(p.x - q.x, p.y - q.sunY) < q.sunR);
  };
  const touch = (p, power) => {
    for (const pool of pools) {
      const near = 1 - Math.abs(p.y - surface(pool, p.x)) / 90;
      if (near > 0) press(pool, p.x, power * near);
    }
  };
  if (!still) {
    hero.addEventListener("pointermove", (event) => {
      const p = point(event);
      if (mouse) {
        const vx = p.x - mouse.x;
        const vy = p.y - mouse.y;
        p.vx = mouse.vx * .6 + vx * .4;
        p.vy = mouse.vy * .6 + vy * .4;
        if (hold) hold.far += Math.hypot(vx, vy); else touch(p, clamp(vy * .02 + Math.abs(vx) * .006, -.4, .4));
      }
      mouse = p;
      idle = 0;
      if (p.y > pools.at(-1).y) animal.goal = p.x;
      hero.style.cursor = hold ? "grabbing" : find(p, 0) ? "grab" : onSky(p) ? "pointer" : "";
      wake();
    }, { passive: true });
    hero.addEventListener("pointerdown", (event) => {
      if (event.button || event.target.closest(".self")) return;
      const p = point(event);
      const l = find(p, event.pointerType === "mouse" ? 4 : 14);
      mouse = p;
      idle = 0;
      if (l) {
        hold = { l, dx: p.x - l.x, dy: p.y - l.y, far: 0 };
        hero.setPointerCapture(event.pointerId);
        hero.classList.add("played");
        hero.style.cursor = "grabbing";
      } else if (onSky(p)) document.querySelector(".theme").click();
      else touch(p, 1.5);
      wake();
    });
    // スマホで縦になぞったときは、ページが動く（pointercancel）。文字はその場で放す
    const release = () => {
      if (!hold) return;
      const { l, far } = hold;
      hold = null;
      hero.style.cursor = "";
      l.vx = far < 7 ? 0 : clamp(mouse.vx, -18, 18);
      l.vy = far < 7 ? 2.5 : clamp(mouse.vy, -16, 14); // 押しただけなら、少し沈む
      l.va = far < 7 ? 0 : clamp(l.vx * .005, -.08, .08);
      wake();
    };
    hero.addEventListener("pointerup", release);
    hero.addEventListener("pointercancel", release);
    hero.addEventListener("pointerleave", () => { if (!hold) mouse = null; });
  }

  // ---- はじめる ----
  const settle = () => { sky.night = Number(dark()); sky.sun.up = 1 - sky.night; sky.moon.up = sky.night; };
  hero.classList.add("wet");
  layout();
  if (still) settle();
  else {
    sky.night = Number(dark());
    animal.x = W * .36;
    hero.classList.add("fun");
  }
  draw();
  wake();
  new ResizeObserver(() => {
    const box = hero.getBoundingClientRect();
    if (Math.abs(box.width - W) < 1 && Math.abs(box.height - H) < 1) return;
    layout();
    draw();
    wake();
  }).observe(hero);
  new IntersectionObserver(([entry]) => { seen = entry.isIntersecting; wake(); }).observe(hero);
  new MutationObserver(() => { idle = 0; if (still) settle(); draw(); wake(); }).observe(document.documentElement, { attributeFilter: ["data-theme"] });
})();
