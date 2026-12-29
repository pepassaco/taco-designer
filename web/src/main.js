import * as T from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { DEFAULTS, LIMITS, SHAPE, clamp, surface, mesh, stl } from './model.js';
import { guessUnit, extent, refDepth, deviation, quality } from './fit.js';
import { engraver, pockets, sizeOf, depthAt, flatShape } from './engrave.js';
import { loadModel, loadArt, loadText, showFont, FONTS, MODEL_TYPES, extension } from './importers.js';
import { references, snapMove, snapAngle, turn } from './snap.js';

const $ = id => document.getElementById(id), KEY = 'kneepad-v2';
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, touch = matchMedia('(pointer: coarse)').matches;

// ---- State ----
const PARAMS = [
  ['main', 'cupWidth', 'Cup width', 'Inner suction cup, side to side'],
  ['main', 'cupDepth', 'Cup depth', 'Top of the block to the lowest point'],
  ['main', 'outerWidth', 'Outer cup width', 'Upper level, measured at the top'],
  ['main', 'outerDepth', 'Outer cup depth', 'Depth of the upper level and shin channel'],
  ['main', 'kneePos', 'Knee position', 'Shin edge to the centre of the cup'],
  ['fine', 'frontReach', 'Front reach', 'Cup centre to the front rim'],
  ['fine', 'shinWidth', 'Shin width', 'Channel width where the shin leaves the block'],
  ['fine', 'shinLip', 'Shin-side softness', 'Low: sharp lip all round. High: gentle ramp for the shin'],
  ['fine', 'kneeOffset', 'Knee left / right', 'Negative moves the cup left'],
  ['fine', 'shinOffset', 'Shin left / right', 'Negative moves the channel left'],
  ['block', 'blockWidth', 'Block width', ''], ['block', 'blockLength', 'Block length', ''], ['block', 'blockHeight', 'Block height', ''],
];
const finite = v => typeof v === 'number' && Number.isFinite(v);
const cleanParams = o => Object.fromEntries(Object.keys(DEFAULTS).map(k => [k, finite(o?.[k]) ? clamp(o[k], ...LIMITS[k]) : DEFAULTS[k]]));
let home = { ...DEFAULTS };   // where Reset goes: the starting shape, or the uploaded kneepad
let target = { ...DEFAULTS }; // what the sliders say
let cur = { ...target };      // what is drawn (moves towards target)
let ref = null;               // the uploaded model, for comparing
let fitInfo = null;           // { name, unit, notes }
let items = [], open = null, nextId = 1, cutOff = [];

const ITEM = { size: [3, 200, 0.5], depth: [0.5, 20, 0.5], rot: [-180, 180, 1], x: [-200, 200, 0.5], y: [0, 500, 0.5], line: [0.5, 8, 0.1] };
const pathOk = p => Array.isArray(p) && p.every(q => Array.isArray(q) && finite(q[0]) && finite(q[1]));
function cleanItem(o) {
  const a = o?.art, ok = a && Array.isArray(a.areas) && a.areas.every(pathOk) && Array.isArray(a.lines) && a.lines.every(l => pathOk(l.pts) && finite(l.w)) && finite(a.w) && finite(a.h);
  const it = { id: nextId++, kind: o?.kind === 'text' ? 'text' : 'image', name: String(o?.name || '').slice(0, 80), text: String(o?.text || '').slice(0, 200), font: FONTS[o?.font] ? o.font : Object.keys(FONTS)[0], mode: o?.mode === 'lines' ? 'lines' : 'fill', art: ok ? a : null, note: '' };
  if (it.kind === 'text' && it.art && !finite(it.art.cap)) it.art = null;
  if (it.kind === 'image' && !it.art) return null;
  const def = { size: 15, depth: 3, rot: 0, x: 0, y: 200, line: 1.5 };
  for (const k in ITEM) it[k] = finite(o[k]) ? clamp(o[k], ITEM[k][0], ITEM[k][1]) : def[k];
  return it;
}
const packItems = () => items.map(({ kind, name, text, font, art, size, depth, rot, x, y, mode, line }) => ({ kind, name, text, font, art, size, depth, rot, x, y, mode, line }));
const b64 = b => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
let saveTimer;
function remember() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const data = { target, home, fitInfo, items: packItems() };
    const withRef = ref && { ...ref, d: b64(new Uint8Array(ref.d.buffer, ref.d.byteOffset, ref.d.byteLength)) };
    // The browser may refuse large data: then keep at least the design itself.
    for (const d of [{ ...data, ref: withRef }, { ...data, fitInfo: null }, { target, home }]) try { localStorage.setItem(KEY, JSON.stringify(d)); return; } catch { /* try less */ }
  }, 400);
}
try {
  const s = JSON.parse(localStorage.getItem(KEY));
  if (s) {
    home = cleanParams(s.home); target = cleanParams(s.target); cur = { ...target };
    items = (s.items || []).map(cleanItem).filter(Boolean);
    if (s.ref) { ref = { ...s.ref, d: new Int16Array(Uint8Array.from(atob(s.ref.d), c => c.charCodeAt(0)).buffer) }; fitInfo = s.fitInfo; }
  }
} catch { ref = null; }

// ---- Sliders ----
let count = 0;
/** One labelled slider with a number box. get/set work in mm (or degrees). */
function slider(label, help, [min, max, step], get, set, unit = 'mm') {
  const id = 'i' + count++, num = el('input', { type: 'number', id, min, max, step, inputMode: min < 0 ? 'text' : 'decimal' }), range = el('input', { type: 'range', min, max, step });
  range.setAttribute('aria-label', label); num.setAttribute('aria-label', `${label} in ${unit}`);
  const l = el('label', { htmlFor: id }, label);
  if (help) l.append(el('small', {}, help));
  const box = el('div', { className: 'p' }, l, num, range);
  range.oninput = () => { num.value = range.value; set(+range.value, false); };
  num.oninput = () => { const v = num.valueAsNumber; if (v >= min && v <= max) { range.value = v; set(v, true); } };
  num.onchange = () => { const v = num.valueAsNumber; if (Number.isFinite(v)) set(clamp(v, min, max), true); box.show(); };
  box.show = () => { const v = +get().toFixed(2); if (num !== document.activeElement || num.valueAsNumber !== v) num.value = v; range.value = v; };
  box.show();
  return box;
}
const boxes = {};
for (const [group, k, label, help] of PARAMS) $(group).append(boxes[k] = slider(label, help, [...LIMITS[k], group === 'block' ? 1 : 0.5], () => target[k], (v, smooth) => { target[k] = v; smooth ? morph() : jump(); }));
function show() {
  for (const k in boxes) { boxes[k].show(); boxes[k].classList.toggle('on', target[k] !== home[k]); }
  $('reset').disabled = Object.keys(home).every(k => target[k] === home[k]);
  $('reset').textContent = ref ? 'Reset to my kneepad' : 'Reset to the starting shape';
  remember();
}
let anim = null;
function jump() { anim = null; cur = { ...target }; moving(); show(); }
function morph() { show(); if (calm) return jump(); anim = { from: { ...cur }, t0: performance.now() }; wake(); }
$('reset').onclick = () => { target = { ...home }; morph(); };

// ---- Tabs ----
const TABS = ['shape', 'engrave', 'export'];
function tab(name, focus) {
  const enter = name === 'engrave' && $('p-engrave').hidden;
  for (const t of TABS) { const on = t === name; $('t-' + t).setAttribute('aria-selected', on); $('t-' + t).tabIndex = on ? 0 : -1; $('p-' + t).hidden = !on; }
  if (focus) $('t-' + name).focus();
  $('scroll').scrollTop = 0;
  if (name === 'export') stats();
  if (enter) { spin(false); setMode('pad'); look(0, -1, 620, true); } // engravings are placed from above
  wake();
}
TABS.forEach((t, i) => {
  $('t-' + t).onclick = () => tab(t);
  $('t-' + t).onkeydown = e => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (d) tab(TABS[(i + d + 3) % 3], true); };
});

// ---- 3D ----
const view = $('view');
let R = null;
try { R = new T.WebGLRenderer({ antialias: true }); } catch { $('nogl').hidden = false; }
const sc = new T.Scene(), cam = new T.PerspectiveCamera(35, 1, 10, 4000), pad = new T.Group();
let ctl = null, dirty = true, fine = false, settle = 0, frame = 0, mode = 'pad', cutOn = false, last = null;
cam.up.set(0, 0, 1);
const plane = new T.Plane(new T.Vector3(1, 0, 0), 0);
const mat = (color, o) => new T.MeshStandardMaterial({ color, roughness: 0.85, side: T.DoubleSide, ...o });
const M = { seat: mat('#e9e1cf'), top: mat('#d8cdb6'), side: mat('#cbbfa6'), eng: mat('#b9835a'), diff: mat('#ffffff', { vertexColors: true }), scan: mat('#d98a5b') };
const parts = {};
for (const k of ['seat', 'top', 'side', 'eng']) { const m = parts[k] = new T.Mesh(new T.BufferGeometry(), M[k]); m.castShadow = m.receiveShadow = true; pad.add(m); }
parts.top.castShadow = false; // its long thin triangles would leave specks of shadow on itself
const cap = new T.Mesh(new T.BufferGeometry(), new T.MeshBasicMaterial({ color: '#b98d5e', side: T.DoubleSide }));
cap.visible = false;
pad.add(cap);
if (R) {
  R.setPixelRatio(Math.min(devicePixelRatio, 2));
  R.shadowMap.enabled = true; R.localClippingEnabled = true;
  view.prepend(R.domElement);
  sc.background = new T.Color('#101216');
  sc.add(pad, new T.HemisphereLight('#ffffff', '#8f939c', 1.7));
  const fill = new T.DirectionalLight('#dfe3ea', 0.9); fill.position.set(200, -400, 150);
  const sun = new T.DirectionalLight('#fff3df', 2.6), size = touch ? 1024 : 2048; sun.position.set(-260, 60, 330); sun.castShadow = true;
  sun.shadow.mapSize.set(size, size); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 2.5; sun.shadow.radius = 4;
  Object.assign(sun.shadow.camera, { left: -330, right: 330, top: 330, bottom: -330, near: 10, far: 1000 });
  const floor = new T.Mesh(new T.PlaneGeometry(3000, 3000), new T.ShadowMaterial({ opacity: 0.28 })); floor.position.z = -0.5; floor.receiveShadow = true;
  sc.add(fill, sun, sun.target, floor);
  ctl = new OrbitControls(cam, R.domElement);
  Object.assign(ctl, { enableDamping: true, maxPolarAngle: 1.5, minDistance: 150, maxDistance: 1600, autoRotateSpeed: 1.2 });
  ctl.addEventListener('change', wake);
  ctl.addEventListener('start', () => { glide = null; spin(false); });
}
/** Draw only when something changes: phones get warm otherwise. */
function wake() { if (!frame && R) frame = requestAnimationFrame(tick); }
/** The shape is changing: coarse mesh now, detailed one when it stops. */
function moving() { dirty = true; fine = false; clearTimeout(settle); settle = setTimeout(() => { dirty = fine = true; wake(); }, 200); wake(); }
function tick(now) {
  frame = 0;
  if (anim) {
    const t = clamp((now - anim.t0) / 600, 0, 1), s = t * t * (3 - 2 * t);
    for (const k in cur) cur[k] = anim.from[k] + (target[k] - anim.from[k]) * s;
    if (t === 1) { cur = { ...target }; anim = null; }
    moving();
  }
  if (dirty) { dirty = false; build(); }
  if (glide) {
    const t = clamp((now - glide.t0) / 450, 0, 1), s = t * t * (3 - 2 * t);
    cam.position.lerpVectors(glide.p0, glide.p1, s); ctl.target.lerpVectors(glide.q0, glide.q1, s);
    if (t === 1) glide = null;
  }
  if (ctl.update() || anim || glide || ctl.autoRotate) wake();
  R.render(sc, cam);
  gizmo();
}
const UP = Symbol('faces up');
function setGeometry(m, pos, index, flat, colors) {
  m.geometry.dispose();
  let g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(pos, 3));
  g.setIndex(index);
  if (flat === UP) { const n = new Float32Array(pos.length); for (let i = 2; i < n.length; i += 3) n[i] = 1; g.setAttribute('normal', new T.BufferAttribute(n, 3)); } // thin triangles would shade as specks
  else if (index.length) { if (flat) g = g.toNonIndexed(); g.computeVertexNormals(); }
  if (colors) g.setAttribute('color', new T.BufferAttribute(colors, 3));
  m.geometry = g; m.visible = index.length > 0;
}
function build() {
  const scan = mode === 'scan' && ref, p = scan ? { ...home, blockWidth: ref.W, blockLength: ref.L } : cur, H = p.blockHeight;
  const step = fine ? (touch ? 1.5 : 1) : 2.5;
  const m = mesh(p, step, scan ? (x, y) => { const d = refDepth(ref, x, y); return d > 0.3 ? H - d : H + 1; } : (x, y) => surface(p, x, y), scan ? null : engraver(items.filter(i => i !== drag?.it || !drag.ghost), c => { cutOff = c; }));
  last = m;
  const diff = mode === 'diff' && ref;
  let colors = null;
  if (diff) {
    const n = m.pos.length / 3, lo = [0.05, 0.17, 0.65], hi = [0.68, 0.04, 0.02], mid = [0.9, 0.87, 0.8];
    colors = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) { const e = clamp((deviation(p, ref, m.pos[3 * i], m.pos[3 * i + 1]) || 0) / 5, -1, 1), q = e < 0 ? lo : hi, t = Math.abs(e); for (let h = 0; h < 3; h++) colors[3 * i + h] = mid[h] + (q[h] - mid[h]) * t; }
  }
  setGeometry(parts.seat, m.pos, m.seat, false, colors);
  setGeometry(parts.top, m.pos, m.top, UP); setGeometry(parts.side, m.pos, m.side, true); setGeometry(parts.eng, m.pos, m.eng, true);
  parts.seat.material = scan ? M.scan : diff ? M.diff : M.seat;
  parts.seat.receiveShadow = !diff;
  if (cutOn) { // solid face where the pad is cut in half
    const n = Math.ceil(p.blockLength * 2), c = [], ix = [], x = p.kneeOffset;
    for (let i = 0; i <= n; i++) {
      const y = p.blockLength * i / n, d = scan ? refDepth(ref, x, y) || 0 : H - surface(p, x, y);
      c.push(x, y, 0, x, y, clamp(H - Math.max(d, depthAt(m.layers, x, y)), 1, H));
      if (i) ix.push(2 * i - 2, 2 * i, 2 * i - 1, 2 * i - 1, 2 * i, 2 * i + 1);
    }
    setGeometry(cap, new Float32Array(c), ix);
  }
  cap.visible = cutOn;
  pad.position.y = -p.blockLength / 2;
  plane.constant = -p.kneeOffset;
  sections();
  if (fine) stats();
  for (const it of items) it.box?.flag();
}
function setMode(m) { mode = m; for (const k of ['pad', 'diff', 'scan']) $('m-' + k).setAttribute('aria-pressed', k === m); $('key').hidden = m !== 'diff'; dirty = fine = true; wake(); }
for (const k of ['pad', 'diff', 'scan']) $('m-' + k).onclick = () => setMode(k);
function spin(on) { if (!ctl) return; ctl.autoRotate = on; $('spin').setAttribute('aria-pressed', on); wake(); }
$('spin').onclick = () => spin(!ctl.autoRotate);
$('cut').onclick = () => {
  cutOn = !cutOn; $('cut').setAttribute('aria-pressed', cutOn);
  for (const k in M) { M[k].clippingPlanes = cutOn ? [plane] : null; M[k].needsUpdate = true; }
  if (cutOn) { spin(false); look(-480, -60, 230); }
  dirty = true; wake();
};
let glide = null; // the camera on its way to another view
function look(x, y, z, smooth) {
  if (!ctl) return;
  const k = Math.max(1, 1.15 / cam.aspect) * Math.max(cur.blockWidth, cur.blockLength) / 225;
  const to = new T.Vector3(x * k, y * k, z * k), at = new T.Vector3(0, 0, cur.blockHeight * 0.4);
  if (smooth && !calm) glide = { p0: cam.position.clone(), p1: to, q0: ctl.target.clone(), q1: at, t0: performance.now() };
  else { glide = null; cam.position.copy(to); ctl.target.copy(at); ctl.update(); }
  wake();
}
$('c-iso').onclick = () => look(-230, -330, 360, true);
$('c-top').onclick = () => { spin(false); look(0, -1, 620, true); };
function fitView() { if (!R) return; const w = view.clientWidth, h = view.clientHeight; if (!w || !h) return; R.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); wake(); }
fitView(); look(-230, -330, 360);
new ResizeObserver(fitView).observe(view);

// ---- Handling engravings on the kneepad ----
// Drag to move, round handle to turn, corners to resize; a second finger turns and resizes at once.
const ray = new T.Raycaster(), deck = new T.Plane(), hit = new T.Vector3(), SVG = 'http://www.w3.org/2000/svg';
const svg = (tag, at, ...kids) => { const e = document.createElementNS(SVG, tag); for (const k in at) e.setAttribute(k, at[k]); e.append(...kids); return e; };
const gz = $('gizmo'), gRefs = svg('g', {}), gBox = svg('polygon', { class: 'box' }), gStem = svg('line', { class: 'stem' });
const gTurn = svg('g', { 'data-op': 'turn' }, svg('circle', { r: 24, class: 'touch' }), svg('circle', { r: 14, class: 'knob' }), svg('path', { d: 'M6 -3.5A7 7 0 1 0 7 1M7 -7V-3H3', class: 'icon' }));
const gSize = [0, 1, 2, 3].map(() => svg('g', { 'data-op': 'size' }, svg('circle', { r: 20, class: 'touch' }), svg('rect', { x: -7, y: -7, width: 14, height: 14, rx: 3, class: 'knob' })));
gz.append(gRefs, gStem, gBox, ...gSize, gTurn);
let drag = null, turnSide = 1;

/** Point on the top of the block under a finger, in block coordinates. */
function onTop(e) {
  const b = view.getBoundingClientRect();
  ray.setFromCamera(new T.Vector2((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2), cam);
  deck.set(new T.Vector3(0, 0, 1), -cur.blockHeight);
  return ray.ray.intersectPlane(deck, hit) ? [hit.x, hit.y + cur.blockLength / 2] : null;
}
const flat = new T.Vector3();
function toScreen(x, y) { flat.set(x, y - cur.blockLength / 2, cur.blockHeight).project(cam); return [(flat.x + 1) / 2 * view.clientWidth, (1 - flat.y) / 2 * view.clientHeight]; }
/** Screen pixels per mm around a point. */
function zoomAt(x, y) { const a = toScreen(x, y), b = toScreen(x + 5, y), c = toScreen(x, y + 5); return Math.max(0.05, Math.sqrt(Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))) / 5); }
/** Half width and height of the frame around an engraving: some air, and never too small to grab. */
function frameOf(it) {
  const [w, h] = drag?.it === it ? drag.wh.map(v => v * it.size / drag.from.size) : sizeOf(it), z = zoomAt(it.x, it.y);
  return [Math.max(w / 2 + 7 / z, 24 / z), Math.max(h / 2 + 7 / z, 18 / z)];
}
const local = (it, [u, v]) => { const a = it.rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [it.x + c * u - s * v, it.y + s * u + c * v]; };
function under(q) {
  for (const it of [...items].reverse()) {
    if (!it.art) continue;
    const a = -it.rot * Math.PI / 180, dx = q[0] - it.x, dy = q[1] - it.y, [w, h] = frameOf(it);
    if (Math.abs(Math.cos(a) * dx - Math.sin(a) * dy) <= w && Math.abs(Math.sin(a) * dx + Math.cos(a) * dy) <= h) return it;
  }
  return null;
}
function gizmo() {
  const it = open, on = it?.art && mode === 'pad' && !$('p-engrave').hidden;
  gz.toggleAttribute('hidden', !on);
  if (!on) { gRefs.replaceChildren(); return; }
  const [w, h] = frameOf(it), c = [[-w, -h], [w, -h], [w, h], [-w, h]].map(q => toScreen(...local(it, q)));
  gBox.setAttribute('points', c.map(q => q.join()).join(' '));
  c.forEach(([x, y], i) => gSize[i].setAttribute('transform', `translate(${x} ${y})`));
  const knob = side => { const a = toScreen(...local(it, [0, side * h])), m = toScreen(it.x, it.y), l = Math.hypot(a[0] - m[0], a[1] - m[1]) || 1; return [a, [a[0] + (a[0] - m[0]) / l * 34, a[1] + (a[1] - m[1]) / l * 34]]; };
  // The turning handle goes to the other side when it would sit under the buttons or off the screen
  const room = ([, [x, y]]) => x > 18 && x < view.clientWidth - 18 && y > ($('modes').hidden ? 18 : 74) && y < view.clientHeight - 70;
  if (!drag) turnSide = room(knob(1)) || !room(knob(-1)) ? 1 : -1;
  const [a, b] = knob(turnSide);
  for (const [k, v] of Object.entries({ x1: a[0], y1: a[1], x2: b[0], y2: b[1] })) gStem.setAttribute(k, v);
  gTurn.setAttribute('transform', `translate(${b[0]} ${b[1]})`);
  const lines = [], line = (p, q, cls) => { const s = toScreen(...p), e = toScreen(...q); lines.push(svg('line', { x1: s[0], y1: s[1], x2: e[0], y2: e[1], class: cls })); };
  if (drag?.ghost && drag.refs) {
    const W = cur.blockWidth / 2, L = cur.blockLength;
    for (const r of drag.refs.x) if (!r.other || r === drag.gx) line([r.v, 0], [r.v, L], r === drag.gx ? 'hit' : 'ref');
    for (const r of drag.refs.y) if (!r.other || r === drag.gy) line([-W, r.v], [W, r.v], r === drag.gy ? 'hit' : 'ref');
    if (drag.angleHit) line(local(it, [-150, 0]), local(it, [150, 0]), 'hit');
  }
  gRefs.replaceChildren(...lines);
}
const ghost = new T.Mesh(new T.BufferGeometry(), new T.MeshBasicMaterial({ color: '#a8673d', side: T.DoubleSide }));
ghost.visible = false; pad.add(ghost);
function hint(text) { $('hint').hidden = !text; $('hint').textContent = text || ''; }
/** Measures the fingers: middle point, direction and distance (one finger is measured against the centre). */
function grip() {
  const [a, b] = [...drag.pts.values()], c = b || [drag.it.x, drag.it.y];
  return { mid: b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] : a, ang: Math.atan2(a[1] - c[1], a[0] - c[0]) * 180 / Math.PI, dist: Math.hypot(a[0] - c[0], a[1] - c[1]) || 1 };
}
function begin() { const { it } = drag; drag.from = { x: it.x, y: it.y, rot: it.rot, size: it.size }; drag.g0 = grip(); }
view.addEventListener('pointerdown', e => {
  if (!R || mode === 'scan' || (e.target !== R.domElement && !gz.contains(e.target))) return;
  const q = onTop(e);
  if (!q) return;
  if (drag) { // second finger
    if (drag.pts.size === 1 && drag.op === 'move') { drag.pts.set(e.pointerId, q); drag.op = 'both'; drag.wh = sizeOf(drag.it); begin(); view.setPointerCapture(e.pointerId); }
    e.stopPropagation();
    return;
  }
  if (e.button) return;
  const op = e.target.closest?.('[data-op]')?.dataset.op, it = op ? open : under(q);
  if (!it) { tap = open ? [e.clientX, e.clientY] : null; return; }
  if (it !== open) { open = it; cards(); }
  if ($('p-engrave').hidden) { tab('engrave'); e.stopPropagation(); return; } // first touch from another tab only selects it
  drag = { it, op: op || 'move', pts: new Map([[e.pointerId, q]]), at: [e.clientX, e.clientY], wh: sizeOf(it), ghost: false, refs: references(cur, items.filter(i => i !== it && i.art)) };
  begin();
  glide = null; ctl.enabled = false; spin(false);
  view.setPointerCapture(e.pointerId);
  e.stopPropagation(); wake();
}, true);
let tap = null; // a click on empty foam puts the engraving down
view.addEventListener('pointermove', e => {
  if (!drag?.pts.has(e.pointerId)) return;
  const q = onTop(e), { it, op, from } = drag;
  if (!q) return;
  if (!drag.ghost) {
    if (Math.hypot(e.clientX - drag.at[0], e.clientY - drag.at[1]) < (e.pointerType === 'touch' ? 6 : 3)) return; // still a tap
    const s = flatShape(it);
    drag.wh = sizeOf(it); drag.size0 = it.size; setGeometry(ghost, s.pos, s.index, UP); drag.ghost = true; moving();
  }
  drag.pts.set(e.pointerId, q);
  const g = grip(), snap = $('snap').checked && !e.altKey, two = op === 'both', says = [];
  drag.gx = drag.gy = null; drag.angleHit = false;
  if (op === 'size' || two) { it.size = clamp(Math.round(from.size * g.dist / drag.g0.dist * 2) / 2, ...ITEM.size); says.push(it.kind === 'text' ? `Letters ${it.size} mm` : `${it.size} mm wide`); }
  if (op === 'turn' || two) { const a = snapAngle(from.rot + g.ang - drag.g0.ang, snap ? 5 : 0); it.rot = a.rot; drag.angleHit = a.hit && snap; says.push(`${it.rot}°`); }
  if (op === 'move' || two) {
    const m = snapMove(from.x + g.mid[0] - drag.g0.mid[0], from.y + g.mid[1] - drag.g0.mid[1], snap ? drag.refs : { x: [], y: [] }, (e.pointerType === 'touch' ? 10 : 7) / zoomAt(it.x, it.y));
    it.x = clamp(m.x, -cur.blockWidth / 2, cur.blockWidth / 2); it.y = clamp(m.y, 0, cur.blockLength); drag.gx = m.gx; drag.gy = m.gy;
    if (!two) says.push(...new Set([m.gx?.label, m.gy?.label].filter(Boolean)));
  }
  ghost.position.set(it.x, it.y, cur.blockHeight + 0.4); ghost.rotation.z = it.rot * Math.PI / 180; ghost.scale.set(it.size / drag.size0, it.size / drag.size0, 1);
  hint(says.join(' · ')); it.box?.show(); wake();
}, true);
function drop(e) {
  if (tap && e.type === 'pointerup' && !drag) { if (Math.hypot(e.clientX - tap[0], e.clientY - tap[1]) < 5 && !$('p-engrave').hidden) { open = null; cards(); wake(); } tap = null; }
  if (!drag?.pts.has(e.pointerId)) return;
  const moved = drag.ghost;
  drag = null; ctl.enabled = true; ghost.visible = false; hint('');
  if (moved) { moving(); remember(); } else wake();
}
for (const t of ['pointerup', 'pointercancel']) view.addEventListener(t, drop, true);
view.addEventListener('dblclick', e => { const q = R && (e.target === R.domElement || e.target === view) && onTop(e), it = q && under(q); if (it?.kind === 'text') { const t = $('items').querySelector('textarea'); t?.focus(); t?.select(); } });

// ---- Sections and numbers ----
function section(id, len, f, g) {
  const c = $(id), w = c.clientWidth, h = c.clientHeight;
  if (!w) return;
  const r = devicePixelRatio || 1, x = c.getContext('2d'), k = Math.min((w - 4) / len, (h - 6) / cur.blockHeight), ox = (w - len * k) / 2, Y = z => h - 3 - z * k;
  c.width = w * r; c.height = h * r; x.scale(r, r);
  const path = q => { let on = false; for (let s = 0; s <= len; s += 1) { const z = q(s); if (z !== z) { on = false; continue; } x[on ? 'lineTo' : 'moveTo'](ox + s * k, Y(z)); on = true; } };
  x.beginPath(); path(f); x.lineTo(ox + len * k, Y(f(len))); x.lineTo(ox + len * k, Y(0)); x.lineTo(ox, Y(0)); x.closePath();
  const css = getComputedStyle(c);
  x.fillStyle = css.getPropertyValue('--foam'); x.fill(); x.lineWidth = 2; x.strokeStyle = css.color; x.stroke();
  if (g) { x.beginPath(); path(g); x.setLineDash([5, 4]); x.lineWidth = 1.5; x.strokeStyle = css.getPropertyValue('--brand'); x.stroke(); }
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => sections());
function sections() {
  const p = cur, H = p.blockHeight, z = (x, y) => clamp(surface(p, x, y), 0, H), s = ref && ((x, y) => H - Math.max(refDepth(ref, x, y), 0));
  section('s1', p.blockLength, t => z(p.kneeOffset, t), s && (t => s(p.kneeOffset, t)));
  section('s2', p.blockWidth, t => z(t - p.blockWidth / 2, p.kneePos), s && (t => s(t - p.blockWidth / 2, p.kneePos)));
  $('sec-key').hidden = !ref;
}
new ResizeObserver(sections).observe($('s1'));
function stats() {
  const p = target, H = p.blockHeight;
  let v = 0, low = H;
  for (let y = 1; y < p.blockLength; y += 2) for (let x = -p.blockWidth / 2 + 1; x < p.blockWidth / 2; x += 2) { const z = Math.min(surface(p, x, y), H); v += (H - z) * 4; low = Math.min(low, z); }
  const rows = [['Block', `${p.blockWidth} × ${p.blockLength} × ${H} mm`], ['Foam left under the knee', low.toFixed(1) + ' mm'], ['Foam milled away', (v / 1000).toFixed(0) + ' cm³']];
  const q = ref && quality(p, ref);
  if (q) rows.push(['Typical difference from my kneepad', q.median.toFixed(1) + ' mm'], ['95% of the seat is within', q.p95.toFixed(1) + ' mm']);
  $('stats').replaceChildren(...rows.flatMap(([a, b]) => [el('span', {}, a), el('b', {}, b)]));
  const w = [];
  if (low < 10) w.push('Less than 10 mm of foam under the knee: raise the block height or reduce the cup depth.');
  if (p.blockWidth / 2 - p.outerWidth / 2 - Math.abs(p.kneeOffset) < 8 || p.blockWidth / 2 - p.shinWidth / 2 - Math.abs(p.shinOffset) < 8) w.push('The seat is within 8 mm of the side of the block.');
  if (p.blockLength - p.kneePos - p.frontReach < 8) w.push('The seat is within 8 mm of the front of the block.');
  if (p.cupDepth < p.outerDepth + 12) w.push('The cup is barely deeper than the outer level, so there is little suction lip.');
  $('warn').textContent = w.join(' ');
  if (cutOff.length) w.push('Part of an engraving falls outside the flat top and is left out.');
  if (items.some(i => i.depth > low - 5)) w.push('An engraving is deeper than the block allows.');
  $('warn2').textContent = w.join(' ');
}

// ---- Upload and automatic fit ----
let worker = null;
function runFit(msg, transfer = []) {
  $('fit-error').textContent = ''; $('busy').hidden = false; $('bar').removeAttribute('value'); $('busy-text').textContent = 'Reading the model';
  for (const b of ['pick', 'turn', 'unit']) $(b).disabled = true;
  const stop = () => { $('busy').hidden = true; for (const b of ['pick', 'turn', 'unit']) $(b).disabled = false; };
  worker.onerror = () => { stop(); $('fit-error').textContent = 'The fit stopped unexpectedly. The model may be too large for this device.'; };
  worker.onmessage = ({ data }) => {
    if (data.progress) { $('bar').value = data.progress; $('busy-text').textContent = data.text; return; }
    stop();
    if (data.error) { $('fit-error').textContent = data.error; return; }
    ref = data.done.ref; home = cleanParams(data.done.params); target = { ...home };
    fitInfo = { name: worker.name0, unit: msg.unit, notes: data.done.notes, live: true };
    showFit(); morph(); look(-230, -330, 360);
  };
  worker.postMessage({ ...msg }, transfer);
}
function showFit() {
  const on = !!(ref && fitInfo);
  $('fitted').hidden = $('modes').hidden = !on; $('up-help').hidden = on;
  if (!on) return;
  const q = quality(home, ref), bad = q && q.median > 2.5;
  $('fit-text').textContent = `Matched to ${fitInfo.name}: typical difference ${q.median.toFixed(1)} mm, 95% within ${q.p95.toFixed(1)} mm. ` + (bad ? 'That is a loose match, so your kneepad may have a different kind of shape. Check it with Compare. ' : '') + (fitInfo.notes || []).join(' ');
  $('pick').textContent = 'Upload another kneepad';
  $('unit').value = fitInfo.unit;
  $('unit').closest('.row').hidden = !fitInfo.live; // the model itself is not kept after a reload
}
async function openModel(file) {
  tab('shape');
  $('fit-error').textContent = ''; $('busy').hidden = false; $('bar').removeAttribute('value'); $('busy-text').textContent = 'Reading the file';
  await new Promise(r => setTimeout(r, 30));
  try {
    const pos = await loadModel(file);
    worker?.terminate();
    worker = new Worker(new URL('fit-worker.js', document.baseURI), { type: 'module' });
    worker.name0 = file.name;
    runFit({ pos, unit: guessUnit(extent(pos).size) }, [pos.buffer]);
  } catch (e) { $('busy').hidden = true; $('fit-error').textContent = e.message; }
}
$('unit').onchange = () => runFit({ unit: +$('unit').value });
$('turn').onclick = () => runFit({ unit: fitInfo.unit, turn: 1 });

// ---- Engravings ----
function addItem(o) {
  const p = target, front = p.kneePos + p.frontReach, strip = p.blockLength - front;
  // First free place: in front of the knee, then along each side
  const flatWidth = d => p.blockWidth / 2 - p.outerWidth / 2 - d * p.kneeOffset; // flat width on the right (1) or left (-1)
  const along = [0.5, 0.17, 0.84].flatMap(k => [[1, k], [-1, k]]);
  const spots = [{ x: 0, y: front + strip / 2, rot: 0, h: strip, w: p.blockWidth }, ...along.map(([d, k]) => ({ x: d * (p.blockWidth / 2 - flatWidth(d) / 2), y: p.blockLength * k, rot: 90, h: flatWidth(d), w: p.blockLength / 3 + 20 }))];
  const free = spots.filter(s => s.h > 14 && !items.some(i => Math.hypot(i.x - s.x, i.y - s.y) < 25)), s = free[0] || spots[0];
  const it = cleanItem({ size: 15, depth: 3, line: 1.5, mode: 'fill', ...o, x: Math.round(s.x), y: Math.round(s.y), rot: s.rot });
  if (it.art) { const [w, h] = sizeOf(it), k = Math.min((s.w - 30) / w, (s.h - 12) / h); it.size = clamp(Math.round(it.size * (it.kind === 'text' ? Math.min(k, 1) : k) * 2) / 2, ...ITEM.size); }
  items.push(it); open = it;
  tab('engrave'); cards(); setMode('pad'); moving(); remember();
  return it;
}
function setText(it) {
  const job = it.job = {}; // only the latest keystroke counts
  return loadText(it.font, it.text).then(({ art, missing }) => {
    if (it.job !== job) return;
    it.art = art; it.note = missing.length ? `This font has no “${missing.join('')}”.` : ''; it.box?.flag(); moving(); remember();
  }, e => { it.note = e.message; it.box?.flag(); });
}
/** Folded list of fonts, each written in itself. Samples load when it is opened. */
function fontList(it) {
  const now = el('span', {}, it.font), list = el('div', { className: 'fonts', role: 'radiogroup', ariaLabel: 'Font' }), box = el('details', { className: 'font' }, el('summary', {}, 'Font: ', now), list), name = 'font' + it.id;
  box.ontoggle = () => {
    if (!box.open || list.children.length) return;
    list.append(...Object.keys(FONTS).map(f => {
      const radio = el('input', { type: 'radio', name, value: f, checked: f === it.font }), sample = el('span', {}, f.replace(/ \(.*/, ''));
      showFont(f).then(() => { sample.style.fontFamily = `"${f}"`; });
      radio.onchange = () => { it.font = f; now.textContent = f; setText(it); };
      return el('label', {}, radio, sample);
    }));
  };
  return box;
}
function cards() {
  wake();
  $('items').replaceChildren(...items.map(it => {
    const on = it === open, title = el('span', {}, it.kind === 'text' ? it.text || 'Text' : it.name), depth = el('small', {}, it.depth + ' mm deep');
    const head = el('button', { onclick: () => { open = on ? null : it; cards(); } }, title, depth);
    head.setAttribute('aria-expanded', on);
    const box = it.box = el('div', { className: 'item' }, head), warn = el('p', { className: 'warn' }), all = [];
    box.flag = () => { warn.textContent = [it.note, cutOff.includes(it.id) && 'Part of this falls outside the flat top and is left out. Move it or make it smaller.'].filter(Boolean).join(' '); };
    box.show = () => all.forEach(b => b.show());
    box.flag();
    if (!on) { box.append(warn); return box; }
    const body = el('div'), field = (label, input) => { input.id = 'i' + count++; body.append(el('label', { className: 'f', htmlFor: input.id }, label), input); };
    const add = (label, help, k, unit, into = body) => { const b = slider(label, help, ITEM[k], () => it[k], v => { it[k] = v; depth.textContent = it.depth + ' mm deep'; moving(); remember(); }, unit); all.push(b); into.append(b); };
    const go = () => { box.show(); moving(); remember(); }, btn = (text, onclick, cls = '') => el('button', { onclick, className: cls }, text);
    if (it.kind === 'text') {
      const t = el('textarea', { rows: 2, maxLength: 200, value: it.text });
      t.oninput = () => { it.text = t.value; title.textContent = it.text || 'Text'; setText(it); };
      field('Text', t);
      body.append(fontList(it));
    }
    body.append(warn);
    add('Depth', 'How deep it is engraved', 'depth');
    add('Size', it.kind === 'text' ? 'Height of a capital letter' : 'Width of the image', 'size');
    if (it.kind === 'image') {
      const s = el('select', {}, el('option', { value: 'fill', selected: it.mode === 'fill' }, 'Filled shapes'), el('option', { value: 'lines', selected: it.mode === 'lines' }, 'Outlines only'));
      s.onchange = () => { it.mode = s.value; go(); };
      field('Style', s);
      add('Line width', 'For outlines and single lines', 'line');
    }
    body.append(el('div', { className: 'io three' }, btn('Turn 45°', () => { it.rot = turn(Math.round(it.rot / 45) * 45 - 45); go(); }), btn('Centre', () => { it.x = 0; go(); }), btn('Copy', () => {
      const c = cleanItem(packItems()[items.indexOf(it)]); c.note = it.note; c.x = Math.abs(it.x) > 15 ? -it.x : it.x; c.y = Math.abs(it.x) > 15 ? it.y : Math.max(0, it.y - 20); items.push(c); open = c; cards(); moving(); remember();
    })));
    const exact = el('details', {}, el('summary', {}, 'Exact position'));
    body.append(exact);
    add('Turn', 'In degrees', 'rot', 'degrees', exact); add('Left / right', 'From the middle of the block', 'x', 'mm', exact); add('Back / front', 'From the shin edge', 'y', 'mm', exact);
    body.append(btn('Remove', () => { items = items.filter(i => i !== it); open = null; cutOff = []; cards(); moving(); remember(); }, 'del'));
    box.append(body);
    return box;
  }));
}
$('add-text').onclick = async () => {
  $('art-error').textContent = '';
  const text = 'YOUR NAME';
  try { const { art } = await loadText(Object.keys(FONTS)[0], text); addItem({ kind: 'text', text, art }); const t = $('items').querySelector('textarea'); if (t && !touch) { t.focus(); t.select(); } }
  catch (e) { $('art-error').textContent = e.message; }
};
async function openArt(file) {
  tab('engrave'); $('art-error').textContent = '';
  try { const { art, notes } = await loadArt(file); const it = addItem({ kind: 'image', name: file.name, art, size: 40 }); it.note = notes.join(' '); it.box?.flag(); }
  catch (e) { $('art-error').textContent = e.message; }
}

// ---- Files ----
function give(data, name, type) { const a = el('a', { href: URL.createObjectURL(new Blob([data], { type })), download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000); }
const finalMesh = step => mesh(target, step, (x, y) => surface(target, x, y), engraver(items));
$('stl').onclick = () => give(stl(finalMesh(0.75)), 'kneepad.stl', 'model/stl');
$('save').onclick = () => give(JSON.stringify({ version: 2, params: target, home, items: packItems(), pockets: pockets(finalMesh(2).layers) }), 'kneepad.json', 'application/json');
async function openDesign(file) {
  try {
    const d = JSON.parse(await file.text()), p = d.params || d;
    if (!SHAPE.some(k => finite(p[k]))) throw 0;
    target = cleanParams(p); if (!ref) home = cleanParams(d.home || p);
    items = (Array.isArray(d.items) ? d.items : []).map(cleanItem).filter(Boolean); open = null; cutOff = [];
    cards(); morph();
  } catch { tab('export'); $('warn2').textContent = 'That file is not a saved kneepad design.'; }
}
const pickers = { 'f-model': ['pick', openModel], 'f-art': ['add-img', openArt], 'f-design': ['load', openDesign] };
for (const id in pickers) { const [b, run] = pickers[id]; $(b).onclick = () => $(id).click(); $(id).onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) run(f); }; }
addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); document.body.classList.add('drop'); } });
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
addEventListener('drop', e => { e.preventDefault(); document.body.classList.remove('drop'); const f = e.dataTransfer.files[0]; if (f) (MODEL_TYPES.includes(extension(f.name)) ? openModel : extension(f.name) === 'json' ? openDesign : openArt)(f); });

if (fitInfo) fitInfo.live = false;
showFit(); show(); cards(); stats(); moving();
