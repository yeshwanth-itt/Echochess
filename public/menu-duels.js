// Decorative menu vignettes: stick fighters with chess-piece heads drop in, brawl, and the winner consumes the loser.
const NS = 'http://www.w3.org/2000/svg';
const circle = (cx, cy, r) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
const BASE = 'M21 79c0-5 5-8 11-8h36c6 0 11 3 11 8v7H21Z';
// Outlines traced from pieces.svg so the heads match the board pieces.
const SHAPES = {
  pawn: ['M37 32a13 13 0 1 1 26 0c0 5-2 8-6 11l2 5c2 5 5 9 10 13 5 4 8 11 8 18H23c0-7 3-14 8-18 5-4 8-8 10-13l2-5c-4-3-6-6-6-11Z', 'M34 48c4-3 10-4 16-4s12 1 16 4c-2 4-8 6-16 6s-14-2-16-6Z', 'M24 79c0-5 5-8 11-8h30c6 0 11 3 11 8v7H24Z'],
  rook: ['M29 36h42l-4 10 4 27H29l4-27Z', 'M25 14h12v10h8V12h10v12h8V14h12l-2 18c0 4-4 7-8 7H35c-4 0-8-3-8-7Z', BASE],
  bishop: ['M45 18a7 7 0 1 1 10 0c12 10 20 24 20 35 0 9-5 16-12 20H37c-7-4-12-11-12-20 0-12 9-27 20-35Z', 'M57 23c-5 8-8 17-8 27h-7c0-11 3-22 9-31', BASE],
  knight: ['M30 73c2-9 10-15 17-20-6 3-12 5-18 3l-9-5c-3-2-3-5-1-8l9-12 5-13 6-6 5 7c14 1 25 8 30 19 5 10 3 23-1 35Z', 'M38 31l4-2', 'M48 53c4-3 7-7 8-12', BASE],
  queen: [circle(17, 27, 6), circle(40, 18, 6), circle(60, 18, 6), circle(83, 27, 6), 'M28 66 17 33l18 13 5-22 10 21 10-21 5 22 18-13-11 33Z', 'M28 66c8-4 36-4 44 0l-2 9H30Z', 'M21 80c0-5 5-8 11-8h36c6 0 11 3 11 8v6H21Z']
};
const TYPES = Object.keys(SHAPES);
const GROUND = 100, BASE_X = [98, 142], HEAD = 0.3;
const THIGH = 16, SHIN = 16, TORSO = 24, UPPER = 12, FORE = 12;
const rad = deg => deg * Math.PI / 180;
const ease = {
  inOut: t => t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2,
  out: t => 1 - (1 - t) ** 3,
  in: t => t * t,
  back: t => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2
};
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Limb angles are in degrees from straight down; positive points toward the opponent. k/e bend the knee/elbow.
const pose = limbs => ({ dx: 0, y: 0, ...limbs });
const POSES = {
  fall: pose({ y: -175, lean: 0, a1: 155, e1: 15, a2: -150, e2: -15, t1: 22, k1: -35, t2: -14, k2: -30 }),
  land: pose({ lean: 12, a1: 70, e1: 30, a2: -45, e2: 30, t1: 55, k1: -100, t2: -30, k2: -60 }),
  guard: pose({ lean: 6, a1: 60, e1: 100, a2: 35, e2: 115, t1: 18, k1: -14, t2: -16, k2: -10 }),
  wind1: pose({ dx: -3, lean: -3, a1: 35, e1: 125, a2: 40, e2: 110, t1: 14, k1: -12, t2: -18, k2: -10 }),
  jab1: pose({ dx: 8, lean: 14, a1: 90, e1: 0, a2: 45, e2: 105, t1: 30, k1: -12, t2: -24, k2: -4 }),
  wind2: pose({ dx: -3, lean: -4, a1: 60, e1: 100, a2: 15, e2: 125, t1: 14, k1: -12, t2: -18, k2: -10 }),
  jab2: pose({ dx: 9, lean: 16, a1: 50, e1: 100, a2: 90, e2: 0, t1: 30, k1: -12, t2: -24, k2: -4 }),
  kickWind: pose({ dx: -2, lean: -6, a1: 65, e1: 95, a2: 25, e2: 110, t1: 60, k1: -90, t2: -6, k2: -4 }),
  kick: pose({ dx: 2, lean: -16, a1: 75, e1: 80, a2: 15, e2: 100, t1: 88, k1: 0, t2: -4, k2: 0 }),
  hit: pose({ dx: -7, lean: -18, a1: 30, e1: 70, a2: 10, e2: 80, t1: 22, k1: -20, t2: -10, k2: -6 }),
  gut: pose({ dx: -8, lean: 26, a1: 30, e1: 40, a2: 20, e2: 50, t1: 26, k1: -30, t2: -12, k2: -10 }),
  crouch: pose({ dx: -2, lean: 18, a1: 30, e1: 125, a2: 40, e2: 110, t1: 45, k1: -75, t2: -30, k2: -45 }),
  uppercut: pose({ dx: 10, y: -5, lean: 4, a1: 165, e1: 0, a2: 40, e2: 110, t1: 10, k1: -4, t2: -30, k2: -10 }),
  knocked: pose({ dx: -16, y: -12, lean: -40, a1: -30, e1: 40, a2: -60, e2: 30, t1: 40, k1: -10, t2: 10, k2: -20 }),
  slumped: pose({ dx: -14, lean: -8, a1: 8, e1: 5, a2: -6, e2: 5, t1: 50, k1: -100, t2: 30, k2: -90 }),
  absorb: pose({ lean: -6, a1: 115, e1: 20, a2: 125, e2: 15, t1: 14, k1: -6, t2: -14, k2: -6 }),
  cheer: pose({ lean: 0, a1: 140, e1: 15, a2: -140, e2: -15, t1: 8, k1: -3, t2: -8, k2: -3 })
};

function svg(tag, attrs = {}) {
  const el = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  return el;
}

function fighter(slot) {
  const group = svg('g');
  const shadow = svg('ellipse', { class: 'duel-shadow', ry: 1.6 });
  const body = svg('path', { class: 'duel-body', pathLength: 1 });
  const head = svg('g', { class: 'duel-head' });
  group.append(shadow, body, head);
  return { slot, dir: slot === 0 ? 1 : -1, group, shadow, body, head, pose: { ...POSES.guard, headScale: 1, opacity: 1, unravel: 0, pull: 0 }, tween: null, points: {} };
}

function setHead(f, type) {
  f.type = type;
  f.head.replaceChildren(...SHAPES[type].map(d => svg('path', { d })));
}

function tween(f, target, ms, easing = ease.inOut) {
  f.tween?.resolve();
  return new Promise(resolve => {
    f.tween = { from: { ...f.pose }, to: { ...f.pose, ...target }, start: performance.now(), ms, easing, resolve };
  });
}

function draw(f, now, partner) {
  const p = f.pose, s = f.dir;
  const breathe = Math.sin(now / 520 + f.slot * 2.1) * 1.2;
  const lean = rad(p.lean + breathe);
  const drop = (t, k) => THIGH * Math.cos(rad(t)) + SHIN * Math.cos(rad(t + k));
  const hip = { x: BASE_X[f.slot] + p.dx * s, y: GROUND - Math.max(drop(p.t1, p.k1), drop(p.t2, p.k2)) + p.y };
  const along = len => ({ x: hip.x + Math.sin(lean) * len * s, y: hip.y - Math.cos(lean) * len });
  const seg = (o, len, deg) => ({ x: o.x + Math.sin(rad(deg)) * len * s, y: o.y + Math.cos(rad(deg)) * len });
  const neck = along(TORSO), shoulder = along(TORSO - 4);
  const knee1 = seg(hip, THIGH, p.t1), foot1 = seg(knee1, SHIN, p.t1 + p.k1);
  const knee2 = seg(hip, THIGH, p.t2), foot2 = seg(knee2, SHIN, p.t2 + p.k2);
  const elbow1 = seg(shoulder, UPPER, p.a1 + p.lean), hand1 = seg(elbow1, FORE, p.a1 + p.e1 + p.lean);
  const elbow2 = seg(shoulder, UPPER, p.a2 + p.lean), hand2 = seg(elbow2, FORE, p.a2 + p.e2 + p.lean);
  const pt = q => `${q.x.toFixed(2)} ${q.y.toFixed(2)}`;
  f.body.setAttribute('d', `M${pt(foot1)}L${pt(knee1)}L${pt(hip)}L${pt(knee2)}L${pt(foot2)}M${pt(hip)}L${pt(neck)}M${pt(hand1)}L${pt(elbow1)}L${pt(shoulder)}L${pt(elbow2)}L${pt(hand2)}`);
  f.body.style.strokeDashoffset = -p.unravel;

  let anchor = along(TORSO + 1), scale = HEAD * p.headScale, headOpacity = 1;
  if (p.pull > 0 && partner) {
    const target = partner.points.anchor, t = ease.inOut(p.pull);
    anchor = { x: anchor.x + (target.x - anchor.x) * t, y: anchor.y + (target.y - anchor.y) * t - Math.sin(Math.PI * t) * 14 };
    scale *= 1 - 0.8 * p.pull;
    headOpacity = 1 - p.pull ** 4;
  }
  // The source art faces left, so the head is mirrored for a fighter facing right.
  f.head.setAttribute('transform', `translate(${pt(anchor)}) rotate(${((p.lean + breathe) * s).toFixed(2)}) scale(${(-s * scale).toFixed(4)} ${scale.toFixed(4)}) translate(-50 -86)`);
  f.head.setAttribute('opacity', headOpacity);
  f.points = { anchor, head: along(TORSO + 14), chest: along(TORSO - 8) };

  const air = Math.min(1, Math.max(0, -p.y / 120));
  f.shadow.setAttribute('cx', hip.x.toFixed(2));
  f.shadow.setAttribute('cy', GROUND + 1);
  f.shadow.setAttribute('rx', (13 * (1 - air * 0.7) * (1 - p.unravel * 0.8)).toFixed(2));
  f.shadow.setAttribute('opacity', (0.18 * (1 - air)).toFixed(3));
  f.group.setAttribute('opacity', p.opacity.toFixed(3));
}

function step(f, now) {
  const tw = f.tween;
  if (!tw) return;
  const t = Math.min(1, (now - tw.start) / tw.ms), e = tw.easing(t);
  for (const key of Object.keys(tw.to)) {
    const progress = key === 'opacity' ? ease.out(t) : e;
    f.pose[key] = tw.from[key] + (tw.to[key] - tw.from[key]) * progress;
  }
  if (t >= 1) {
    f.tween = null;
    tw.resolve();
  }
}

// A short travelling segment of thread along a gentle curve.
function strand(stage, from, to, bend, side, { duration, delay = 0, length = 0.4 }) {
  const dx = to.x - from.x, dy = to.y - from.y;
  const cx = (from.x + to.x) / 2 - dy * bend, cy = (from.y + to.y) / 2 + dx * bend;
  const path = svg('path', {
    d: `M${from.x} ${from.y}Q${cx} ${cy} ${to.x} ${to.y}`, pathLength: 1, class: `duel-strand duel-${side}`,
    style: `stroke-dasharray: ${length} 2; stroke-dashoffset: ${length}`
  });
  stage.fx.append(path);
  path.animate([{ strokeDashoffset: length }, { strokeDashoffset: -1 }], { duration, delay, easing: 'cubic-bezier(.65, 0, .35, 1)', fill: 'both' })
    .finished.then(() => path.remove());
}

function spark(stage, at, dir, side = 'spark') {
  for (let i = 0; i < 5; i++) {
    const angle = (dir > 0 ? 0 : Math.PI) + (i - 2) * 0.5;
    const reach = 8 + Math.random() * 6;
    strand(stage, at, { x: at.x + Math.cos(angle) * reach, y: at.y + Math.sin(angle) * reach }, 0, side, { duration: 380, delay: i * 18, length: 0.7 });
  }
}

function dust(stage, f) {
  const x = BASE_X[f.slot];
  for (const dir of [-1, 1]) for (let i = 0; i < 2; i++) {
    strand(stage, { x: x + dir * 4, y: GROUND }, { x: x + dir * (14 + i * 6), y: GROUND - 3 - i * 3 }, 0.2 * dir, 'spark', { duration: 460, delay: i * 40, length: 0.6 });
  }
}

function createStage(position) {
  const stage = document.createElement('div');
  stage.className = `duel-stage duel-${position}`;
  stage.setAttribute('aria-hidden', 'true');
  const art = svg('svg', { class: 'duel-svg', viewBox: '50 12 140 94' });
  const fighters = [fighter(0), fighter(1)];
  const fx = svg('g');
  art.append(...fighters.map(f => f.group), fx);
  stage.append(art);
  return { stage, fx, fighters };
}

async function exchange(stage, att, def, wind, strike, recoil, target) {
  await tween(att, wind, 240, ease.out);
  tween(att, strike, 140, ease.out);
  await wait(100);
  const at = def.points[target];
  spark(stage, { x: at.x + def.dir * 6, y: at.y }, att.dir);
  await tween(def, recoil, 180, ease.out);
  await Promise.all([tween(att, POSES.guard, 420), tween(def, POSES.guard, 540)]);
  await wait(160);
}

async function round(stage) {
  const [a, b] = stage.fighters;
  const types = [...TYPES].sort(() => Math.random() - 0.5).slice(0, 2);
  const sides = Math.random() < 0.5 ? ['white', 'black'] : ['black', 'white'];
  stage.fighters.forEach((f, i) => {
    f.side = sides[i];
    f.group.setAttribute('class', `duel-${sides[i]}`);
    setHead(f, types[i]);
    Object.assign(f.pose, POSES.fall, { opacity: 0, headScale: 1, unravel: 0, pull: 0 });
  });

  const dropIn = async (f, delay) => {
    await wait(delay);
    await tween(f, { ...POSES.fall, y: 0, opacity: 1 }, 640, ease.in);
    dust(stage, f);
    await tween(f, POSES.land, 130, ease.out);
    await tween(f, POSES.guard, 480, ease.out);
  };
  await Promise.all([dropIn(a, 0), dropIn(b, 380)]);
  await wait(500);

  await exchange(stage, a, b, POSES.wind1, POSES.jab1, POSES.hit, 'head');
  await exchange(stage, b, a, POSES.wind2, POSES.jab2, POSES.hit, 'head');
  await exchange(stage, b, a, POSES.kickWind, POSES.kick, POSES.gut, 'chest');
  await exchange(stage, a, b, POSES.wind2, POSES.jab2, POSES.hit, 'head');
  await wait(200);

  const w = Math.random() < 0.5 ? 0 : 1;
  const winner = stage.fighters[w], loser = stage.fighters[1 - w];
  await tween(winner, POSES.crouch, 300, ease.out);
  tween(winner, POSES.uppercut, 160, ease.out);
  await wait(110);
  spark(stage, loser.points.head, winner.dir);
  await tween(loser, POSES.knocked, 260, ease.out);
  await Promise.all([tween(loser, POSES.slumped, 560, ease.in), tween(winner, POSES.guard, 500)]);
  await wait(350);

  // The loser unravels into threads that flow into the winner, its head drawn into the winner's.
  tween(winner, POSES.absorb, 600, ease.out);
  for (let i = 0; i < 8; i++) {
    const from = loser.points.chest, to = winner.points.chest;
    strand(stage, { x: from.x + (Math.random() - 0.5) * 16, y: from.y + (Math.random() - 0.3) * 24 }, to, (i % 2 ? 0.4 : -0.4), loser.side, { duration: 900, delay: 100 + i * 110, length: 0.45 });
  }
  await tween(loser, { unravel: 1, pull: 1 }, 1400, ease.inOut);
  loser.pose.opacity = 0;

  await tween(winner, { headScale: 0 }, 220, ease.in);
  setHead(winner, types[1 - w]);
  const head = winner.points.anchor;
  for (let i = 0; i < 8; i++) {
    const angle = (Math.PI * 2 * i) / 8;
    strand(stage, { x: head.x, y: head.y - 10 }, { x: head.x + Math.cos(angle) * 18, y: head.y - 10 + Math.sin(angle) * 18 }, 0.3, winner.side, { duration: 620, length: 0.5 });
  }
  await tween(winner, { headScale: 1 }, 560, ease.back);
  await tween(winner, POSES.cheer, 420, ease.out);
  for (let i = 0; i < 2; i++) {
    await tween(winner, { y: -9 }, 230, ease.out);
    await tween(winner, { y: 0 }, 230, ease.in);
  }
  await tween(winner, POSES.guard, 500);
  await wait(1300);
  await tween(winner, { opacity: 0 }, 700);
  await wait(500);
}

export function startMenuDuels(container) {
  const stages = ['left', 'right'].map(createStage);
  for (const s of stages) container.append(s.stage);
  const visible = s => !document.hidden && s.stage.offsetParent !== null;
  const render = now => {
    for (const s of stages) {
      if (!visible(s)) continue;
      for (const f of s.fighters) step(f, now);
      s.fighters.forEach((f, i) => draw(f, now, s.fighters[1 - i]));
    }
  };
  if (reducedMotion.matches) {
    const poses = [[['knight', 'rook'], ['white', 'black']], [['bishop', 'queen'], ['black', 'white']]];
    stages.forEach((s, i) => s.fighters.forEach((f, j) => {
      f.group.setAttribute('class', `duel-${poses[i][1][j]}`);
      setHead(f, poses[i][0][j]);
    }));
    // Draw once the stages are laid out; the poses stay still.
    const still = () => stages.some(visible) ? render(0) : setTimeout(still, 500);
    still();
    return;
  }
  for (const s of stages) for (const f of s.fighters) f.pose.opacity = 0;
  const frame = now => {
    render(now);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  const run = async (s, delay) => {
    await wait(delay);
    for (;;) {
      while (!visible(s)) await wait(600);
      await round(s);
    }
  };
  run(stages[0], 300);
  run(stages[1], 2200);
}
