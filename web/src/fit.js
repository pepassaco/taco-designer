// Finds how an uploaded 3D model is oriented and fits the kneepad parameters to it.
// Pure computation, no DOM: runs in a Web Worker and in the tests.
import { DEFAULTS, LIMITS, SHAPE, surface, clamp } from './model.js';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = Math.hypot(...a) || 1; return a.map(v => v / l); };
const half = v => Math.round(v * 2) / 2;

/** mm per model unit, guessed from the size: a kneepad is 120 to 600 mm long. */
export function guessUnit(size) {
  for (const u of [1, 10, 1000, 25.4]) if (size * u >= 120 && size * u <= 600) return u;
  return 1;
}

export function extent(pos) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i++) { const k = i % 3, v = pos[i]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
  return { lo, hi, size: Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) };
}

// Directions that could be "up": the biggest flat areas of the model, both ways round, plus the axes.
function upCandidates(pos) {
  const bins = new Map();
  for (let i = 0; i < pos.length; i += 9) {
    const n = cross([pos[i + 3] - pos[i], pos[i + 4] - pos[i + 1], pos[i + 5] - pos[i + 2]], [pos[i + 6] - pos[i], pos[i + 7] - pos[i + 1], pos[i + 8] - pos[i + 2]]);
    const l = Math.hypot(...n);
    if (!(l > 0)) continue;
    const key = n.map(v => Math.round(v / l * 6)).join();
    let b = bins.get(key);
    if (!b) bins.set(key, b = [0, 0, 0, 0]);
    b[0] += n[0]; b[1] += n[1]; b[2] += n[2]; b[3] += l;
  }
  const list = [...bins.values()].sort((a, b) => b[3] - a[3]), dirs = list.map(b => unit(b.slice(0, 3))), out = [];
  const add = d => { for (const s of [1, -1]) { const u = d.map(v => v * s); if (!out.some(o => dot(o, u) > 0.998)) out.push(u); } };
  for (const c of dirs.slice(0, 40)) {
    if (out.length >= 12) break;
    // average everything within 10 degrees, so noisy flats give one clean direction
    const s = [0, 0, 0];
    list.forEach((e, i) => { if (dot(dirs[i], c) > 0.985) { s[0] += e[0]; s[1] += e[1]; s[2] += e[2]; } });
    add(unit(s));
  }
  for (const a of [[0, 0, 1], [0, 1, 0], [1, 0, 0]]) add(a);
  return out;
}

const frame = up => { const a = unit(cross(Math.abs(up[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], up)); return [a, cross(up, a), up]; };
const spin = ([x, y, z], a) => { const c = Math.cos(a), s = Math.sin(a); return [x.map((v, i) => c * v + s * y[i]), y.map((v, i) => c * v - s * x[i]), z]; };

// Angle of the smallest rectangle around the model seen from above.
function rectAngle(pos, [ex, ey]) {
  const pts = [], stride = Math.max(1, Math.floor(pos.length / 3 / 20000)) * 3;
  for (let i = 0; i < pos.length; i += stride) { const v = [pos[i], pos[i + 1], pos[i + 2]]; pts.push([dot(v, ex), dot(v, ey)]); }
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const side = list => { const h = []; for (const q of list) { while (h.length > 1) { const [a, b] = [h[h.length - 2], h[h.length - 1]]; if ((b[0] - a[0]) * (q[1] - a[1]) - (b[1] - a[1]) * (q[0] - a[0]) > 0) break; h.pop(); } h.push(q); } h.pop(); return h; };
  const hull = [...side(pts), ...side(pts.reverse())];
  let best = [Infinity, 0];
  hull.forEach((a, i) => {
    const b = hull[(i + 1) % hull.length], t = Math.atan2(b[1] - a[1], b[0] - a[0]), c = Math.cos(t), s = Math.sin(t);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y] of hull) { const u = c * x + s * y, v = c * y - s * x; x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v); }
    const area = (x1 - x0) * (y1 - y0);
    if (area < best[0]) best = [area, t];
  });
  return best[1];
}

// Highest point of the model over a grid, in the given frame. NaN where there is no material.
export function heightmap(pos, [ex, ey, ez], step) {
  const n = pos.length / 3, P = new Float32Array(pos.length);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity;
  for (let i = 0; i < n; i++) {
    const a = pos[3 * i], b = pos[3 * i + 1], c = pos[3 * i + 2];
    const x = a * ex[0] + b * ex[1] + c * ex[2], y = a * ey[0] + b * ey[1] + c * ey[2], z = a * ez[0] + b * ez[1] + c * ez[2];
    P[3 * i] = x; P[3 * i + 1] = y; P[3 * i + 2] = z;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z;
  }
  const nx = Math.max(2, Math.floor((x1 - x0) / step)), ny = Math.max(2, Math.floor((y1 - y0) / step));
  const sx = (x1 - x0) / nx, sy = (y1 - y0) / ny, h = new Float32Array(nx * ny).fill(NaN);
  const put = (i, j, z) => { const k = j * nx + i; if (!(h[k] >= z)) h[k] = z; };
  for (let i = 0; i < P.length; i += 9) { // cell centres covered by each triangle
    const ax = (P[i] - x0) / sx - 0.5, ay = (P[i + 1] - y0) / sy - 0.5, az = P[i + 2], bx = (P[i + 3] - x0) / sx - 0.5, by = (P[i + 4] - y0) / sy - 0.5, bz = P[i + 5];
    const cx = (P[i + 6] - x0) / sx - 0.5, cy = (P[i + 7] - y0) / sy - 0.5, cz = P[i + 8];
    const i0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 1e-4)), i1 = Math.min(nx - 1, Math.floor(Math.max(ax, bx, cx) + 1e-4));
    const j0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 1e-4)), j1 = Math.min(ny - 1, Math.floor(Math.max(ay, by, cy) + 1e-4));
    if (i1 < i0 || j1 < j0) continue;
    const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(den) < 1e-9) continue;
    for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) {
      const u = ((by - cy) * (k - cx) + (cx - bx) * (j - cy)) / den, v = ((cy - ay) * (k - cx) + (ax - cx) * (j - cy)) / den, w = 1 - u - v;
      if (u > -1e-3 && v > -1e-3 && w > -1e-3) put(k, j, u * az + v * bz + w * cz);
    }
  }
  return { h, nx, ny, sx, sy, W: x1 - x0, L: y1 - y0, z0 };
}

// Turns a height map into "depth below the top of the block".
function relief(m) {
  const v = m.h.filter(z => z === z).sort();
  if (v.length < 30) return null;
  const lo = v[Math.floor(v.length * 0.005)], hi = v[Math.floor(v.length * 0.995)];
  if (hi - lo < 8) return null;
  const bins = new Map();
  for (const z of v) if (z > lo + (hi - lo) * 0.5) { const b = Math.round(z); bins.set(b, (bins.get(b) || 0) + 1); }
  let top = hi, most = 0;
  for (const b of bins.keys()) { const c = (bins.get(b - 1) || 0) + bins.get(b) + (bins.get(b + 1) || 0); if (c > most) { most = c; top = b; } }
  const near = v.filter(z => Math.abs(z - top) < 1.5);
  const flat = most / v.length > 0.12;
  top = flat ? near.reduce((s, z) => s + z, 0) / near.length : hi;
  const d = Float32Array.from(m.h, z => top - z);
  let vol = 0;
  for (const e of d) if (e > 1) vol += e * m.sx * m.sy;
  return { ...m, d, top, flat, vol, full: v.length / m.h.length };
}

// Points to fit: depth, and a weight that turns vertical error into distance square to the surface.
function samples(r, spacing) {
  const kx = Math.max(1, Math.round(spacing / r.sx)), ky = Math.max(1, Math.round(spacing / r.sy)), out = [];
  const at = (i, j) => r.d[clamp(j, 0, r.ny - 1) * r.nx + clamp(i, 0, r.nx - 1)];
  const gi = Math.max(1, Math.round(1 / r.sx)), gj = Math.max(1, Math.round(1 / r.sy));
  for (let j = ky >> 1; j < r.ny; j += ky) for (let i = kx >> 1; i < r.nx; i += kx) {
    const d = at(i, j);
    if (d !== d) continue;
    const gx = (at(i + gi, j) - at(i - gi, j)) / (2 * gi * r.sx) || 0, gy = (at(i, j + gj) - at(i, j - gj)) / (2 * gj * r.sy) || 0;
    out.push([(i + 0.5) * r.sx - r.W / 2, (j + 0.5) * r.sy, Math.max(d, 0), 1 / Math.sqrt(1 + gx * gx + gy * gy)]);
  }
  return out;
}

function solve(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    if (Math.abs(A[i][i]) < 1e-12) return null;
    for (let k = i + 1; k < n; k++) { const f = A[k][i] / A[i][i]; for (let j = i; j < n; j++) A[k][j] -= f * A[i][j]; b[k] -= f * b[i]; }
  }
  for (let i = n - 1; i >= 0; i--) { for (let j = i + 1; j < n; j++) b[i] -= A[i][j] * b[j]; b[i] /= A[i][i]; }
  return b;
}

// Pose corrections, only for models without a clean rectangular block: turn and two tilts.
const POSE = ['yaw', 'ta', 'tb'], POSE_LIM = { yaw: [-0.6, 0.6], ta: [-0.3, 0.3], tb: [-0.3, 0.3] };
const lim = k => LIMITS[k] || POSE_LIM[k];
const size = k => (POSE_LIM[k] ? 0.05 : 5);
// How strongly a parameter is held at its start: tilts only when the model clearly asks for them.
const hold = k => (k === 'ta' || k === 'tb' ? 2e-2 : k === 'yaw' ? 2e-3 : 2e-5);

/** Robust Levenberg-Marquardt. `sharp` > 0 makes local damage (cracks, dents) count for almost nothing. */
function optimise(pts, start, keys, rounds, scale, sharp) {
  const n = keys.length, m = pts.length, r = new Float64Array(m), J = keys.map(() => new Float64Array(m));
  const resid = (q, out) => {
    const c = Math.cos(q.yaw || 0), s = Math.sin(q.yaw || 0), a = q.ta || 0, b = q.tb || 0, px = q.px || 0, py = q.py || 0;
    for (let i = 0; i < m; i++) {
      const [x, y, d, w] = pts[i], u = x - px, v = y - py;
      out[i] = (Math.max(-surface(q, px + c * u + s * v, py + c * v - s * u), 0) - Math.max(d + a * u + b * v, 0)) * w;
    }
    return out;
  };
  const rho = e => { const z = (e / scale) ** 2; return sharp ? Math.log1p(z / sharp) * sharp : 2 * (Math.sqrt(1 + z) - 1); };
  const wt = e => { const z = (e / scale) ** 2; return sharp ? 1 / (1 + z / sharp) : 1 / Math.sqrt(1 + z); };
  // A faint pull towards the start keeps parameters the model says nothing about from drifting.
  const pull = q => keys.reduce((s, k) => s + hold(k) * ((q[k] - start[k]) / size(k)) ** 2, 0) * m;
  const cost = (q, e) => e.reduce((s, v) => s + rho(v), 0) + pull(q);
  let q = { ...start }, best = cost(q, resid(q, r)), mu = 1e-2;
  for (let it = 0; it < rounds; it++) {
    keys.forEach((k, j) => {
      const h = size(k) * 0.01, up = q[k] + h > lim(k)[1] ? -h : h, e = resid({ ...q, [k]: q[k] + up }, J[j]);
      for (let i = 0; i < m; i++) e[i] = (e[i] - r[i]) / up * size(k);
    });
    const A = keys.map(() => new Float64Array(n)), g = new Float64Array(n);
    for (let i = 0; i < m; i++) { const w = wt(r[i]); for (let a = 0; a < n; a++) { const v = J[a][i] * w; g[a] -= v * r[i]; for (let b = a; b < n; b++) A[a][b] += v * J[b][i]; } }
    for (let a = 0; a < n; a++) { const e = m * hold(keys[a]) * scale * scale; A[a][a] += e; g[a] -= e * (q[keys[a]] - start[keys[a]]) / size(keys[a]); for (let b = 0; b < a; b++) A[a][b] = A[b][a]; }
    let gain = 0;
    for (let tries = 0; tries < 8; tries++) {
      const M = A.map((row, i) => { const c = Array.from(row); c[i] += mu * (row[i] + 1e-6); return c; }), d = solve(M, Array.from(g));
      if (d) {
        const t = { ...q };
        keys.forEach((k, i) => { t[k] = clamp(q[k] + d[i] * size(k), ...lim(k)); });
        if (t.cupDepth < t.outerDepth + 2) t.outerDepth = Math.max(LIMITS.outerDepth[0], t.cupDepth - 2);
        const e = resid(t, new Float64Array(m)), c = cost(t, e);
        if (c < best) { gain = (best - c) / best; best = c; q = t; r.set(e); mu = Math.max(mu / 5, 1e-7); break; }
      }
      mu *= 6;
    }
    if (gain < 1e-5) break;
  }
  return { q, cost: best, r };
}

// Starting values read from the relief itself.
function firstGuess(r, pts) {
  const ds = pts.map(p => p[2]).sort((a, b) => a - b), deep = ds[Math.floor(ds.length * 0.997)];
  let x = 0, y = 0, n = 0;
  for (const p of pts) if (p[2] > deep * 0.85) { x += p[0]; y += p[1]; n++; }
  const s = { ...DEFAULTS, blockHeight: 0, blockWidth: r.W, blockLength: r.L, cupDepth: deep, outerDepth: deep * 0.5, kneeOffset: x / n, shinOffset: x / n, kneePos: y / n };
  for (const k of SHAPE) s[k] = clamp(s[k], ...LIMITS[k]);
  return s;
}

const explained = (pts, e) => { let a = 0, b = 0; pts.forEach((p, i) => { const s = p[2] * p[3]; a += s * s; b += Math.min(e[i] * e[i], s * s + 25); }); return 1 - b / (a || 1); };

/**
 * pos: Float32Array of triangle corners (9 numbers per triangle), in mm.
 * turn: quarter turns to add when the automatic direction was wrong (needs `pose` from the previous fit).
 */
export function fit(pos, { turn = 0, pose = null, progress = () => {} } = {}) {
  const long = extent(pos).size;
  if (long < 90 || long > 1500) throw new Error(`With these units the model would be ${long < 1000 ? Math.round(long) + ' mm' : (long / 1000).toFixed(1) + ' m'} long. Choose the units of your file.`);
  let cands = [];
  if (pose && turn) cands = [{ f: spin(pose.frame, turn * Math.PI / 2) }];
  else {
    const ups = upCandidates(pos);
    ups.forEach((up, i) => {
      progress(0.05 + 0.5 * i / ups.length, 'Finding which way up it is');
      const f0 = frame(up), f = spin(f0, rectAngle(pos, f0)), r = relief(heightmap(pos, f, 5));
      if (!r || r.vol < 60e3 || r.W < 90 || r.L < 90) return;
      const turns = r.full > 0.93 ? 4 : 12;
      for (let k = 0; k < turns; k++) {
        const g = spin(f, k * 2 * Math.PI / turns), q = k ? relief(heightmap(pos, g, 5)) : r;
        if (!q) continue;
        const pts = samples(q, 10), s = firstGuess(q, pts), o = optimise(pts, s, SHAPE, 7, 3, 0);
        cands.push({ f: g, score: explained(pts, o.r), start: o.q });
      }
    });
  }
  if (!cands.length) throw new Error('No knee-shaped hollow was found in this model.');
  cands.sort((a, b) => b.score - a.score);
  let best = null;
  const short = cands.slice(0, 4).filter(c => !(c.score < cands[0].score - 0.06));
  short.forEach((c, i) => {
    progress(0.6 + 0.3 * i / short.length, 'Fitting the shape');
    let f = c.f, r = relief(heightmap(pos, f, 2)), o, pts, start = c.start;
    if (!r) return;
    const tidy = r.flat && r.full > 0.93; // a proper block: its own faces give the exact pose
    for (let pass = 0; pass < (tidy ? 1 : 3); pass++) {
      pts = samples(r, 5);
      const g = firstGuess(r, pts), keys = tidy ? SHAPE : [...SHAPE, ...POSE];
      for (const s of [start, g, { ...g, cupWidth: 75, outerDepth: g.cupDepth * 0.35 }]) {
        if (!s) continue;
        const t = optimise(pts, { ...s, blockHeight: 0, yaw: 0, ta: 0, tb: 0, px: g.kneeOffset, py: g.kneePos }, keys, 25, 1.5, 0);
        if (!o || t.cost < o.cost || o.pass !== pass) { if (!o || o.pass !== pass || t.cost < o.cost) o = { ...t, pass }; }
      }
      if (!tidy && pass < 2) { // apply the pose correction to the model itself and look again
        const [x, y, z] = spin(f, -o.q.yaw), a = o.q.ta, b = o.q.tb;
        const c0 = Math.cos(o.q.yaw), s0 = Math.sin(o.q.yaw), ax = a * c0 + b * s0, by = b * c0 - a * s0;
        const up = unit(z.map((v, k) => v - ax * x[k] - by * y[k])), xx = unit(x.map((v, k) => v - dot(x, up) * up[k]));
        f = [xx, cross(up, xx), up];
        const next = relief(heightmap(pos, f, 2));
        if (!next) break;
        r = next; start = null;
      }
    }
    const score = explained(pts, o.r);
    if (!best || score > best.score) best = { f, r, o, score, tidy };
  });
  if (!best || best.score < 0.5) throw new Error('This does not look like a kneepad: no cup with a shin channel was found.');
  progress(0.92, 'Polishing');
  const fine = heightmap(pos, best.f, 1), top = best.r.top, d = Float32Array.from(fine.h, z => top - z), r = { ...fine, d };
  const pts = samples(r, 2.5), start = { ...best.o.q, blockHeight: 0, yaw: 0, ta: 0, tb: 0 };
  const o = optimise(pts, optimise(pts, start, SHAPE, 15, 1, 0).q, SHAPE, 25, 1.2, 3);
  const params = {};
  for (const k of SHAPE) params[k] = clamp(half(o.q[k]), ...LIMITS[k]);
  const deep = top - fine.z0, notes = [];
  params.blockWidth = half(fine.W); params.blockLength = half(fine.L); params.blockHeight = half(deep);
  if (deep < params.cupDepth + 10) { params.blockHeight = Math.ceil(params.cupDepth + 30); notes.push('Your model has no solid base, so the block size is a suggestion.'); }
  if (!best.tidy) { // no clean block around the seat: leave some foam on every side
    params.blockWidth = Math.max(params.blockWidth, Math.ceil(params.outerWidth + 2 * Math.abs(params.kneeOffset) + 40));
    params.blockLength = Math.max(params.blockLength, Math.ceil(params.kneePos + params.frontReach + 20));
  }
  for (const k of ['blockWidth', 'blockLength', 'blockHeight']) params[k] = clamp(params[k], ...LIMITS[k]);
  // The model itself as depth below the top (0.01 mm, -32768 = no material), for comparing.
  const ref = { nx: fine.nx, ny: fine.ny, sx: fine.sx, sy: fine.sy, W: fine.W, L: fine.L, d: Int16Array.from(d, v => (v === v ? clamp(Math.round(v * 100), -3000, 32000) : -32768)) };
  progress(1, 'Done');
  return { params, ref, notes, pose: { frame: best.f }, score: best.score, size: [fine.W, fine.L, deep] };
}

/** Depth of the uploaded model below the top at a point of the block, NaN outside it. */
export function refDepth(ref, x, y) {
  const u = (x + ref.W / 2) / ref.sx - 0.5, v = y / ref.sy - 0.5;
  if (u < -0.51 || v < -0.51 || u > ref.nx - 0.49 || v > ref.ny - 0.49) return NaN;
  const a = clamp(u, 0, ref.nx - 1.001), b = clamp(v, 0, ref.ny - 1.001), i = a | 0, j = b | 0, s = a - i, t = b - j, k = j * ref.nx + i, d = ref.d;
  const p = d[k], q = d[k + 1], r = d[k + ref.nx], w = d[k + ref.nx + 1];
  if (p === -32768 || q === -32768 || r === -32768 || w === -32768) return NaN;
  return ((p * (1 - s) + q * s) * (1 - t) + (r * (1 - s) + w * s) * t) / 100;
}

/** Distance between design and model, square to the surface. Positive: the design has more foam. */
export function deviation(p, ref, x, y) {
  const d = refDepth(ref, x, y);
  if (d !== d) return NaN;
  const gx = (refDepth(ref, x + 1, y) - refDepth(ref, x - 1, y)) / 2 || 0, gy = (refDepth(ref, x, y + 1) - refDepth(ref, x, y - 1)) / 2 || 0;
  return (Math.max(d, 0) - Math.max(p.blockHeight - surface(p, x, y), 0)) / Math.sqrt(1 + gx * gx + gy * gy);
}

/** Median and 95th percentile of the deviation over the seat. */
export function quality(p, ref) {
  const e = [];
  for (let y = 1; y < ref.L; y += 2) for (let x = -ref.W / 2 + 1; x < ref.W / 2; x += 2) {
    if (refDepth(ref, x, y) < 1 && p.blockHeight - surface(p, x, y) < 1) continue;
    const v = deviation(p, ref, x, y);
    if (v === v) e.push(Math.abs(v));
  }
  e.sort((a, b) => a - b);
  return e.length ? { median: e[e.length >> 1], p95: e[Math.floor(e.length * 0.95)] } : null;
}
