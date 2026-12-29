// Text and pictures engraved in the flat top of the block: vector outlines -> pockets with a flat floor.
// Outlines are kept exact (not on the grid of the seat), so letters come out crisp in the STL.
import ClipperLib from 'clipper-lib';
import cdt2d from 'cdt2d';

const K = 1e4;            // Clipper works with integers: 0.0001 mm
const MARGIN = 2;         // foam left between an engraving and any edge, mm
const LEDGE = 0.01 * K;   // where two depths meet, keeps their outlines from coinciding
const { ClipType: CT, PolyType: PT, PolyFillType: FT, JoinType: JT, EndType: ET } = ClipperLib;

const toC = (path, s = K) => path.map(([x, y]) => ({ X: Math.round(x * s), Y: Math.round(y * s) }));
const fromC = path => path.map(p => [p.X / K, p.Y / K]);
function bool(type, a, b, fill = FT.pftNonZero) {
  const c = new ClipperLib.Clipper(), out = [];
  if (a.length) c.AddPaths(a, PT.ptSubject, true);
  if (b.length) c.AddPaths(b, PT.ptClip, true);
  c.Execute(type, out, fill, FT.pftNonZero);
  return out;
}
const union = (a, b = [], fill) => bool(CT.ctUnion, a, b, fill);
function grow(paths, d, end = ET.etClosedPolygon, join = JT.jtRound) {
  const o = new ClipperLib.ClipperOffset(2, 0.02 * K), out = [];
  o.AddPaths(paths, join, end);
  o.Execute(out, d);
  return out;
}
const tidy = paths => ClipperLib.Clipper.CleanPolygons(paths, 0.005 * K).filter(p => p.length > 2 && Math.abs(ClipperLib.Clipper.Area(p)) > 0.01 * K * K);

/** Outlines that touch in a single point (pixel letters, chequered logos) cannot be a solid: part them by a hair. */
function apart(paths) {
  for (let k = 1; k <= 3; k++) {
    const seen = new Set();
    let touch = false;
    for (const p of paths) for (const q of p) { const id = q.X * 1e8 + q.Y; if (seen.has(id)) touch = true; seen.add(id); }
    if (!touch) break;
    paths = tidy(grow(paths, -0.002 * K * k, ET.etClosedPolygon, JT.jtMiter)); // stays well inside LEDGE
  }
  return paths;
}

/**
 * Art = { areas: [[x, y]...] closed outlines already merged (even-odd), lines: [{ pts, closed, w }], box }
 * in the units of the file, y up. Every importer below returns one.
 */
function art(areas, lines) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const path of [...areas, ...lines.map(l => l.pts)]) for (const [x, y] of path) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (!(x1 - x0 > 0 || y1 - y0 > 0)) throw new Error('No shapes were found in this file.');
  const w = x1 - x0, h = y1 - y0, s = 100 / Math.max(w, h), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const r = path => path.map(([x, y]) => [+((x - cx) * s).toFixed(4), +((y - cy) * s).toFixed(4)]);
  return { areas: areas.map(r), lines: lines.map(l => ({ pts: r(l.pts), closed: l.closed, w: (l.w || 0) * s })), w: w * s, h: h * s };
}
// Boolean work on file units happens at a scale where 1/100000 of the drawing is one integer step.
const fileScale = paths => { let m = 0; for (const p of paths) for (const [x, y] of p) m = Math.max(m, Math.abs(x), Math.abs(y)); return 1e8 / (m || 1); };

export function textArt(font, text) {
  const lines = String(text).split('\n'), size = 100, areas = [];
  const missing = [...new Set([...text.replace(/\s/g, '')].filter(c => font.charToGlyphIndex(c) === 0))];
  const rows = lines.map(t => ({ t, w: font.getAdvanceWidth(t, size) })), wide = Math.max(...rows.map(r => r.w));
  rows.forEach(({ t, w }, i) => {
    let pts = [], at = [0, 0];
    const flush = () => { if (pts.length > 2) areas.push(pts); pts = []; };
    for (const c of font.getPath(t, (wide - w) / 2, i * size * 1.15, size).commands) {
      const q = [c.x, -c.y];
      if (c.type === 'M') { flush(); pts = [q]; }
      else if (c.type === 'L') pts.push(q);
      else if (c.type === 'Q') for (let k = 1; k <= 8; k++) { const u = k / 8, v = 1 - u; pts.push([v * v * at[0] + 2 * u * v * c.x1 + u * u * q[0], v * v * at[1] - 2 * u * v * c.y1 + u * u * q[1]]); }
      else if (c.type === 'C') for (let k = 1; k <= 10; k++) { const u = k / 10, v = 1 - u; pts.push([v ** 3 * at[0] + 3 * v * v * u * c.x1 + 3 * v * u * u * c.x2 + u ** 3 * q[0], v ** 3 * at[1] - 3 * v * v * u * c.y1 - 3 * v * u * u * c.y2 + u ** 3 * q[1]]); }
      else if (c.type === 'Z') flush();
      if (c.type !== 'Z') at = q;
    }
    flush();
  });
  if (!areas.length) return { art: null, missing };
  const s = fileScale(areas), a = art(union(areas.map(p => toC(p, s))).map(p => p.map(q => [q.X / s, q.Y / s])), []);
  // `cap` = height of a capital letter in art units, so the size slider means letter height
  const box = font.charToGlyph('H').getBoundingBox(), cap = box.y2 - box.y1 || font.unitsPerEm * 0.7; // measured: the stated height is wrong in some fonts
  let y0 = Infinity, y1 = -Infinity;
  for (const p of areas) for (const [x, y] of p) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  a.cap = cap / font.unitsPerEm * size * (a.h / (y1 - y0));
  return { art: a, missing };
}

/** shapes: [{ paths: [{ pts, closed }], fill: null | brightness 0..1, evenodd, stroke: null | brightness, width }] in paint order, y up. */
export function paintedArt(shapes) {
  const all = shapes.flatMap(s => s.paths.map(p => p.pts)), s = fileScale(all);
  const tones = shapes.flatMap(q => [q.fill, q.stroke]).filter(v => v !== null);
  const light = tones.some(v => v < 0.85) ? 0.85 : Infinity; // white on top of dark cuts out, all-white art is kept
  let area = [];
  const lines = [];
  const apply = (paths, tone) => { area = tone < light ? union(area, paths) : bool(CT.ctDifference, area, paths); };
  const painted = shapes.some(q => q.fill !== null && q.fill < light);
  for (const q of shapes) {
    if (q.fill !== null) { const c = q.paths.filter(p => p.pts.length > 2).map(p => toC(p.pts, s)); apply(union(c, [], q.evenodd ? FT.pftEvenOdd : FT.pftNonZero), q.fill); }
    if (q.stroke !== null && q.width > 0) {
      if (!painted && q.stroke < light) for (const p of q.paths) lines.push({ pts: p.pts, closed: p.closed, w: q.width });
      else for (const p of q.paths) apply(grow([toC(p.pts, s)], q.width / 2 * s, p.closed ? ET.etClosedLine : ET.etOpenRound), q.stroke);
    }
  }
  return art(area.map(p => p.map(v => [v.X / s, v.Y / s])), lines);
}

/** Loose polylines (DXF): ends that touch are joined; closed outlines become areas, the rest are lines. */
export function polylineArt(polys) {
  let m = 0;
  for (const p of polys) for (const [x, y] of p) m = Math.max(m, Math.abs(x), Math.abs(y));
  let lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (const p of polys) for (const q of p) for (const k of [0, 1]) { lo[k] = Math.min(lo[k], q[k]); hi[k] = Math.max(hi[k], q[k]); }
  const tol = Math.max(hi[0] - lo[0], hi[1] - lo[1]) * 1e-4 || 1e-6, same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;
  const open = [], closed = [], put = p => (p.length > 3 && same(p[0], p[p.length - 1]) ? closed.push(p.slice(0, -1)) : open.push(p));
  polys.map(p => p.filter((q, i) => !i || !same(q, p[i - 1]))).filter(p => p.length > 1).forEach(put);
  for (let i = 0; i < open.length; i++) {
    for (let j = i + 1; j < open.length; j++) {
      const a = open[i], b = open[j], e = a[a.length - 1];
      let c = null;
      if (same(e, b[0])) c = [...a, ...b.slice(1)];
      else if (same(e, b[b.length - 1])) c = [...a, ...b.slice(0, -1).reverse()];
      else if (same(a[0], b[b.length - 1])) c = [...b, ...a.slice(1)];
      else if (same(a[0], b[0])) c = [...b.slice(1).reverse(), ...a];
      if (!c) continue;
      open.splice(j, 1);
      if (c.length > 3 && same(c[0], c[c.length - 1])) { closed.push(c.slice(0, -1)); open.splice(i--, 1); break; }
      open[i] = c; j = i;
    }
  }
  const s = fileScale(closed.length ? closed : [[[1, 1]]]);
  const areas = union(closed.map(p => toC(p, s)), [], FT.pftEvenOdd).map(p => p.map(q => [q.X / s, q.Y / s]));
  return art(areas, open.map(pts => ({ pts, closed: false, w: 0 })));
}

/** Photo or bitmap logo: outlines where the brightness crosses the middle. `g` is brightness 0..1, row by row from the top. */
export function bitmapArt(g, w, h) {
  let lo = 1, hi = 0;
  for (const v of g) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  if (hi - lo < 0.1) throw new Error('This picture has too little contrast to engrave.');
  let level = (lo + hi) / 2; // two-means threshold
  for (let i = 0; i < 12; i++) { let a = 0, b = 0, m = 0, n = 0; for (const v of g) if (v < level) { a += v; m++; } else { b += v; n++; } level = (a / m + b / n) / 2; }
  let edge = 0, cnt = 0;
  for (let i = 0; i < w; i++) { edge += (g[i] < level) + (g[(h - 1) * w + i] < level); cnt += 2; }
  for (let j = 0; j < h; j++) { edge += (g[j * w] < level) + (g[j * w + w - 1] < level); cnt += 2; }
  const flip = edge > cnt / 2 ? -1 : 1; // the border is background, whatever its colour
  const at = (i, j) => (i < 0 || j < 0 || i >= w || j >= h ? -0.5 : (level - g[j * w + i]) * flip || 1e-9);
  const next = new Map(), key = (i, j, v) => (j + 1) * (w + 2) * 2 + (i + 1) * 2 + v, pt = new Map();
  const cross = (i, j, v) => { const k = key(i, j, v), a = at(i, j), b = v ? at(i, j + 1) : at(i + 1, j), t = a / (a - b); pt.set(k, v ? [i, -(j + t)] : [i + t, -j]); return k; };
  for (let j = -1; j < h; j++) for (let i = -1; i < w; i++) {
    const c = [at(i, j) > 0, at(i + 1, j) > 0, at(i + 1, j + 1) > 0, at(i, j + 1) > 0], e = [];
    const side = [() => cross(i, j, 0), () => cross(i + 1, j, 1), () => cross(i, j + 1, 0), () => cross(i, j, 1)];
    for (let k = 0; k < 4; k++) if (c[k] !== c[(k + 1) % 4]) e.push([c[k], side[k]()]);
    // walk each cell from "leaving the shape" to "entering it"
    for (let k = 0; k < e.length; k++) if (e[k][0]) next.set(e[k][1], e[(k + e.length - 1) % e.length][1]);
  }
  const areas = [];
  while (next.size) {
    const loop = [];
    let k = next.keys().next().value;
    while (next.has(k)) { loop.push(pt.get(k)); const n = next.get(k); next.delete(k); k = n; }
    if (loop.length > 5) areas.push(loop);
  }
  if (!areas.length) throw new Error('No shapes were found in this picture.');
  const s = fileScale(areas), px = ClipperLib.Clipper.CleanPolygons(areas.map(p => toC(p, s)), 0.08 * s).filter(p => p.length > 2 && Math.abs(ClipperLib.Clipper.Area(p)) > 6 * s * s);
  return art(union(px, [], FT.pftEvenOdd).map(p => p.map(q => [q.X / s, q.Y / s])), []);
}

const cache = new WeakMap();
/** Outline of one engraving in mm, around its own centre. Item: { art, kind, size, mode, line }. */
function outline(item) {
  const id = [item.size, item.mode, item.line].join(), hit = cache.get(item.art);
  if (hit && hit.id === id) return hit.paths;
  const a = item.art, s = item.kind === 'text' ? item.size / a.cap : item.size / a.w || item.size / a.h, w = Math.max(item.line || 1, 0.2);
  const m = path => toC(path, s * K), areas = a.areas.map(m);
  let out = item.mode === 'lines' ? [] : union(areas, [], FT.pftEvenOdd);
  const strokes = a.lines.map(l => ({ p: m(l.pts), closed: l.closed, w: Math.max(l.w * s, w) }));
  if (item.mode === 'lines') areas.forEach(p => strokes.push({ p, closed: true, w }));
  const byWidth = new Map();
  for (const l of strokes) { const k = l.w + (l.closed ? 'c' : 'o'); if (!byWidth.has(k)) byWidth.set(k, { ...l, ps: [] }); byWidth.get(k).ps.push(l.p); }
  for (const l of byWidth.values()) out = union(out, grow(l.ps, l.w / 2 * K, l.closed ? ET.etClosedLine : ET.etOpenRound));
  const paths = tidy(out);
  cache.set(a, { id, paths });
  return paths;
}
/** Width and height in mm before turning it. */
export function sizeOf(item) {
  const b = ClipperLib.Clipper.GetBounds(outline(item));
  return [(b.right - b.left) / K, (b.bottom - b.top) / K];
}
function placed(item) {
  const c = Math.cos(item.rot * Math.PI / 180), s = Math.sin(item.rot * Math.PI / 180), x = item.x * K, y = item.y * K;
  return outline(item).map(p => p.map(q => ({ X: Math.round(c * q.X - s * q.Y + x), Y: Math.round(s * q.X + c * q.Y + y) })));
}

// Closed loops around a set of triangles, as vertex numbers.
function boundary(tris) {
  const E = new Map(), n = 1e8;
  for (let i = 0; i < tris.length; i += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { const u = tris[i + a], v = tris[i + b]; if (!E.delete(v * n + u)) E.set(u * n + v, [u, v]); }
  return [...E.values()];
}
function loops(edges) {
  const next = new Map(), out = [];
  for (const [a, b] of edges) next.has(a) ? next.get(a).push(b) : next.set(a, [b]);
  for (const [a] of edges) { let k = a; const l = []; while (next.get(k)?.length) { l.push(k); k = next.get(k).pop(); } if (l.length > 2) out.push(l); }
  return out;
}

/**
 * Layers from shallow to deep: [{ depth, paths }], each one inside the one before.
 * region: Clipper paths of the flat top. Also reports which items lost part of their shape.
 */
function stack(items, region) {
  const safe = grow(region, -MARGIN * K, ET.etClosedPolygon, JT.jtMiter), area = p => Math.abs(p.reduce((s, q) => s + ClipperLib.Clipper.Area(q), 0));
  const cutOff = [], depths = new Map();
  for (const it of items) {
    const full = placed(it), inside = bool(CT.ctIntersection, full, safe);
    if (area(inside) < area(full) * 0.995) cutOff.push(it.id);
    if (inside.length) depths.set(it.depth, union(depths.get(it.depth) || [], inside));
  }
  const layers = [];
  let deeper = [];
  for (const depth of [...depths.keys()].sort((a, b) => b - a)) {
    const paths = apart(tidy(union(depths.get(depth), deeper.length ? grow(deeper, LEDGE, ET.etClosedPolygon, JT.jtMiter) : [])));
    if (paths.length) { layers.unshift({ depth, paths }); deeper = paths; }
  }
  return { layers, cutOff };
}

/** Replacement for the flat top of `mesh()`, with the pockets cut in. */
export function engraver(items, report = () => {}) {
  const live = items.filter(i => i.art && i.depth > 0 && i.size > 0);
  if (!live.length) { report([]); return null; }
  return ({ pos, tris, H }) => {
    const rim = boundary(tris), region = union(loops(rim).map(l => l.map(v => ({ X: Math.round(pos[3 * v] * K), Y: Math.round(pos[3 * v + 1] * K) }))), [], FT.pftEvenOdd);
    const { layers, cutOff } = stack(live, region);
    report(cutOff);
    if (!layers.length) return null;
    const eng = [];
    // Triangulates everything between the given closed loops at one height. verts: [[x, y, vertex number]]
    const flat = (verts, edges, out) => {
      for (const [a, b, c] of cdt2d(verts, edges, { exterior: false, delaunay: false })) {
        const [p, q, r] = [verts[a], verts[b], verts[c]], up = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]) > 0;
        up ? out.push(p[2], q[2], r[2]) : out.push(p[2], r[2], q[2]);
      }
    };
    const ring = (paths, z) => { // adds the outlines at height z
      const verts = [], edges = [];
      for (const p of paths) { const s = verts.length; p.forEach((q, i) => { const n = pos.length / 3; pos.push(q.X / K, q.Y / K, z); verts.push([q.X / K, q.Y / K, n]); edges.push([s + i, s + (i + 1) % p.length]); }); }
      return { verts, edges };
    };
    const join = (a, b) => ({ verts: [...a.verts, ...b.verts], edges: [...a.edges, ...b.edges.map(([u, v]) => [u + a.verts.length, v + a.verts.length])] });
    const index = new Map(), outer = { verts: [], edges: [] }, no = v => { if (!index.has(v)) { index.set(v, outer.verts.length); outer.verts.push([pos[3 * v], pos[3 * v + 1], v]); } return index.get(v); };
    for (const [a, b] of rim) outer.edges.push([no(a), no(b)]);
    const top = [];
    let above = outer, z = H, out = top;
    for (const l of layers) {
      const hi = ring(l.paths, z), j = join(above, hi);
      flat(j.verts, j.edges, out);
      z = H - Math.min(l.depth, H - 3);
      const lo = ring(l.paths, z);
      // Clipper outlines run anticlockwise around material removed, clockwise around islands: the wall faces the pocket
      hi.edges.forEach(([a, b]) => { const A = hi.verts[a][2], B = hi.verts[b][2], C = lo.verts[a][2], D = lo.verts[b][2]; eng.push(A, B, C, B, D, C); });
      above = lo; out = eng;
    }
    flat(above.verts, above.edges, out);
    return { top, eng, layers: layers.map(l => ({ depth: l.depth, paths: l.paths })) };
  };
}

/** Pockets for the saved file and the STEP script: [{ depth, outer, holes }] in mm. */
export function pockets(layers) {
  const out = [];
  for (const l of layers) {
    const c = new ClipperLib.Clipper(), tree = new ClipperLib.PolyTree();
    c.AddPaths(l.paths, PT.ptSubject, true);
    c.Execute(CT.ctUnion, tree, FT.pftEvenOdd, FT.pftEvenOdd);
    const r = p => fromC(p).map(q => q.map(v => +v.toFixed(3)));
    for (const e of ClipperLib.JS.PolyTreeToExPolygons(tree)) out.push({ depth: l.depth, outer: r(e.outer), holes: e.holes.map(r) });
  }
  return out;
}

/** Depth of the engraving at one point, for the cut view. */
export function depthAt(layers, x, y) {
  const p = { X: Math.round(x * K), Y: Math.round(y * K) };
  let depth = 0;
  for (const l of layers) { let n = 0; for (const q of l.paths) if (ClipperLib.Clipper.PointInPolygon(p, q) === 1) n++; if (n & 1) depth = l.depth; }
  return depth;
}

/** Flat triangles of one engraving around its own centre, to show it while it is being moved. */
export function flatShape(item) {
  const verts = [], edges = [];
  for (const p of apart(outline(item))) { const s = verts.length; p.forEach((q, i) => { verts.push([q.X / K, q.Y / K]); edges.push([s + i, s + (i + 1) % p.length]); }); }
  return { pos: new Float32Array(verts.flatMap(([x, y]) => [x, y, 0])), index: cdt2d(verts, edges, { exterior: false, delaunay: false }).flat() };
}
