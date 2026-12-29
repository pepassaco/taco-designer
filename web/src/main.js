import * as T from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { DEFAULTS, LIMITS, SHAPE, clamp, surface, mesh, stl } from './model.js';
import { guessUnit, extent, refDepth, deviation, quality } from './fit.js';
import { engraver, pockets, sizeOf, depthAt } from './engrave.js';
import { loadModel, loadArt, loadText, FONTS, MODEL_TYPES, extension } from './importers.js';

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
  for (const t of TABS) { const on = t === name; $('t-' + t).setAttribute('aria-selected', on); $('t-' + t).tabIndex = on ? 0 : -1; $('p-' + t).hidden = !on; }
  if (focus) $('t-' + name).focus();
  $('scroll').scrollTop = 0;
  if (name === 'export') stats();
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
const cap = new T.Mesh(new T.BufferGeometry(), new T.MeshBasicMaterial({ color: '#b98d5e', side: T.DoubleSide }));
cap.visible = false;
pad.add(cap);
if (R) {
  R.setPixelRatio(Math.min(devicePixelRatio, 2));
  R.shadowMap.enabled = true; R.localClippingEnabled = true;
  view.prepend(R.domElement);
  sc.background = new T.Color('#0f4a55');
  sc.add(pad, new T.HemisphereLight('#ffffff', '#8aa3a8', 1.7));
  const fill = new T.DirectionalLight('#cfe6ea', 0.9); fill.position.set(200, -400, 150);
  const sun = new T.DirectionalLight('#fff3df', 2.6), size = touch ? 1024 : 2048; sun.position.set(-260, 60, 330); sun.castShadow = true;
  sun.shadow.mapSize.set(size, size); sun.shadow.bias = -0.0005; sun.shadow.normalBias = 2.5; sun.shadow.radius = 4;
  Object.assign(sun.shadow.camera, { left: -330, right: 330, top: 330, bottom: -330, near: 10, far: 1000 });
  const floor = new T.Mesh(new T.PlaneGeometry(3000, 3000), new T.ShadowMaterial({ opacity: 0.28 })); floor.position.z = -0.5; floor.receiveShadow = true;
  sc.add(fill, sun, sun.target, floor);
  ctl = new OrbitControls(cam, R.domElement);
  Object.assign(ctl, { enableDamping: true, maxPolarAngle: 1.5, minDistance: 150, maxDistance: 1600, autoRotateSpeed: 1.2 });
  ctl.addEventListener('change', wake);
  ctl.addEventListener('start', () => spin(false));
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
  if (ctl.update() || anim || ctl.autoRotate) wake();
  R.render(sc, cam);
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
  const m = mesh(p, step, scan ? (x, y) => { const d = refDepth(ref, x, y); return d > 0.3 ? H - d : H + 1; } : (x, y) => surface(p, x, y), scan ? null : engraver(items, c => { cutOff = c; }));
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
function look(x, y, z) {
  if (!ctl) return;
  const k = Math.max(1, 1.15 / cam.aspect) * Math.max(cur.blockWidth, cur.blockLength) / 225;
  cam.position.set(x * k, y * k, z * k); ctl.target.set(0, 0, cur.blockHeight * 0.4); ctl.update(); wake();
}
$('c-iso').onclick = () => look(-230, -330, 360);
$('c-top').onclick = () => { spin(false); look(0, -1, 620); };
function fitView() { if (!R) return; const w = view.clientWidth, h = view.clientHeight; if (!w || !h) return; R.setSize(w, h); cam.aspect = w / h; cam.updateProjectionMatrix(); wake(); }
fitView(); look(-230, -330, 360);
new ResizeObserver(fitView).observe(view);

// Drag an engraving with a finger or the mouse.
const ray = new T.Raycaster(), deck = new T.Plane(), hit = new T.Vector3();
function onTop(e) {
  const b = view.getBoundingClientRect();
  ray.setFromCamera(new T.Vector2((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2), cam);
  deck.set(new T.Vector3(0, 0, 1), -cur.blockHeight);
  return ray.ray.intersectPlane(deck, hit) ? [hit.x, hit.y + cur.blockLength / 2] : null;
}
let drag = null;
view.addEventListener('pointerdown', e => {
  if (!R || e.target !== R.domElement || mode === 'scan' || !e.isPrimary) return;
  const q = onTop(e);
  if (!q) return;
  for (const it of [...items].reverse()) {
    if (!it.art) continue;
    const a = -it.rot * Math.PI / 180, dx = q[0] - it.x, dy = q[1] - it.y, u = Math.cos(a) * dx - Math.sin(a) * dy, v = Math.sin(a) * dx + Math.cos(a) * dy, [w, h] = sizeOf(it), m = touch ? 8 : 3;
    if (Math.abs(u) > w / 2 + m || Math.abs(v) > h / 2 + m) continue;
    drag = { it, dx, dy, id: e.pointerId }; ctl.enabled = false; spin(false);
    R.domElement.setPointerCapture(e.pointerId);
    if (open !== it) { open = it; cards(); }
    if ($('p-engrave').hidden) tab('engrave');
    e.stopPropagation();
    return;
  }
}, true);
view.addEventListener('pointermove', e => {
  if (!drag || e.pointerId !== drag.id) return;
  const q = onTop(e);
  if (!q) return;
  drag.it.x = clamp(Math.round((q[0] - drag.dx) * 2) / 2, -cur.blockWidth / 2, cur.blockWidth / 2);
  drag.it.y = clamp(Math.round((q[1] - drag.dy) * 2) / 2, 0, cur.blockLength);
  drag.it.box?.show(); moving();
}, true);
for (const t of ['pointerup', 'pointercancel']) view.addEventListener(t, e => { if (drag && e.pointerId === drag.id) { drag = null; ctl.enabled = true; remember(); } }, true);

// ---- Sections and numbers ----
function section(id, len, f, g) {
  const c = $(id), w = c.clientWidth, h = c.clientHeight;
  if (!w) return;
  const r = devicePixelRatio || 1, x = c.getContext('2d'), k = Math.min((w - 4) / len, (h - 6) / cur.blockHeight), ox = (w - len * k) / 2, Y = z => h - 3 - z * k;
  c.width = w * r; c.height = h * r; x.scale(r, r);
  const path = q => { let on = false; for (let s = 0; s <= len; s += 1) { const z = q(s); if (z !== z) { on = false; continue; } x[on ? 'lineTo' : 'moveTo'](ox + s * k, Y(z)); on = true; } };
  x.beginPath(); path(f); x.lineTo(ox + len * k, Y(f(len))); x.lineTo(ox + len * k, Y(0)); x.lineTo(ox, Y(0)); x.closePath();
  x.fillStyle = '#e9e1cf'; x.fill(); x.lineWidth = 2; x.strokeStyle = '#0f4a55'; x.stroke();
  if (g) { x.beginPath(); path(g); x.setLineDash([5, 4]); x.lineWidth = 1.5; x.strokeStyle = '#d9421c'; x.stroke(); }
}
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
function cards() {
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
    const add = (label, help, k, unit) => { const b = slider(label, help, ITEM[k], () => it[k], v => { it[k] = v; depth.textContent = it.depth + ' mm deep'; moving(); remember(); }, unit); all.push(b); body.append(b); };
    if (it.kind === 'text') {
      const t = el('textarea', { rows: 2, maxLength: 200, value: it.text });
      t.oninput = () => { it.text = t.value; title.textContent = it.text || 'Text'; setText(it); };
      field('Text', t);
      const f = el('select', {}, ...Object.keys(FONTS).map(n => el('option', { value: n, selected: n === it.font }, n)));
      f.onchange = () => { it.font = f.value; setText(it); };
      field('Font', f);
    }
    body.append(warn);
    add('Depth', 'How deep it is engraved', 'depth');
    add('Size', it.kind === 'text' ? 'Height of a capital letter' : 'Width of the image', 'size');
    add('Turn', 'In degrees', 'rot', 'degrees');
    add('Left / right', '', 'x'); add('Back / front', 'From the shin edge', 'y');
    if (it.kind === 'image') {
      const s = el('select', {}, el('option', { value: 'fill', selected: it.mode === 'fill' }, 'Filled shapes'), el('option', { value: 'lines', selected: it.mode === 'lines' }, 'Outlines only'));
      s.onchange = () => { it.mode = s.value; moving(); remember(); };
      field('Style', s);
      add('Line width', 'For outlines and single lines', 'line');
    }
    body.append(el('button', { className: 'del', onclick: () => { items = items.filter(i => i !== it); open = null; cutOff = []; cards(); moving(); remember(); } }, 'Remove'));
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
