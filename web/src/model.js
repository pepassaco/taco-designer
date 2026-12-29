// The parametric kneepad. The same formula lives in kneepad_step.py: change both together.
// Axes: x across the block (0 = middle), y from the shin edge, z up from the base. Units: mm.

export const DEFAULTS = {
  cupWidth: 88, cupDepth: 64, outerWidth: 106, outerDepth: 33, kneePos: 102,
  frontReach: 74.5, shinWidth: 86, shinLip: 22.5, kneeOffset: 0, shinOffset: 0,
  blockWidth: 205, blockLength: 225, blockHeight: 100,
};
// Limits of every parameter: used by the sliders and by the automatic fit.
export const LIMITS = {
  cupWidth: [50, 130], cupDepth: [25, 110], outerWidth: [70, 180], outerDepth: [8, 70], kneePos: [40, 220],
  frontReach: [40, 140], shinWidth: [50, 160], shinLip: [0, 40], kneeOffset: [-40, 40], shinOffset: [-40, 40],
  blockWidth: [120, 400], blockLength: [130, 500], blockHeight: [40, 200],
};
export const SHAPE = ['cupWidth', 'cupDepth', 'outerWidth', 'outerDepth', 'kneePos', 'frontReach', 'shinWidth', 'shinLip', 'kneeOffset', 'shinOffset'];

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const WALL = 75 * Math.PI / 180, SW = Math.sin(WALL), CW = Math.cos(WALL), LIP = 1;

// Sphere of radius R measured from its lowest point, straight wall once steeper than WALL.
function bowl(rho, R) {
  return rho < R * SW ? R - Math.sqrt(R * R - rho * rho) : R - R * CW + (rho - R * SW) * SW / CW;
}

/** Height of the seat above the base, not limited to the top of the block. */
export function surface(p, x, y) {
  const D = p.outerDepth, H = p.blockHeight, t = clamp(y / p.kneePos, 0, 1);
  const R0 = (p.shinWidth * p.shinWidth / 4 + D * D) / (2 * D), R1 = (p.outerWidth * p.outerWidth / 4 + D * D) / (2 * D);
  const xc = p.shinOffset * (1 - t) + p.kneeOffset * t;
  const dy = Math.max(y - p.kneePos, 0) * p.outerWidth / 2 / p.frontReach, dx = x - xc;
  const outer = H - D + bowl(Math.sqrt(dx * dx + dy * dy), R0 * (1 - t) + R1 * t);
  const r = p.cupWidth / 2, ex = x - p.kneeOffset, ey = y - p.kneePos;
  const inner = H - p.cupDepth + bowl(Math.sqrt(ex * ex + ey * ey), r);
  const k = LIP + p.shinLip * clamp(-ey / r, 0, 1) ** 2;
  return Math.min(outer, inner) - k * Math.log1p(Math.exp(-Math.abs(outer - inner) / k));
}

/**
 * Closed mesh of the block. The top is a grid whose triangles are cut exactly along the rim of the seat.
 * `engrave(top)` may replace the flat top: it receives { pos, tris, H } and returns { top, eng, pos } (see engrave.js).
 */
export function mesh(p, step, f, engrave) {
  const W = p.blockWidth, L = p.blockLength, H = p.blockHeight;
  const nx = Math.ceil(W / step), ny = Math.ceil(L / step), N = (nx + 1) * (ny + 1);
  const pos = [], F = new Float64Array(N), seat = [], side = [], cuts = new Map();
  let top = [], eng = [];
  for (let j = 0, n = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, n++) {
    const x = -W / 2 + W * i / nx, y = L * j / ny;
    let z = f(x, y);
    if (Math.abs(z - H) < 1e-3) z = H + 1e-3;
    F[n] = z;
    pos.push(x, y, clamp(z, 1, H));
  }
  const cut = (a, b) => {
    if (a > b) [a, b] = [b, a];
    const key = a * N + b;
    let v = cuts.get(key);
    if (v === undefined) {
      const t = (H - F[a]) / (F[b] - F[a]);
      v = pos.length / 3;
      pos.push(pos[3 * a] + t * (pos[3 * b] - pos[3 * a]), pos[3 * a + 1] + t * (pos[3 * b + 1] - pos[3 * a + 1]), H);
      cuts.set(key, v);
    }
    return v;
  };
  const tri = (a, b, c) => {
    const n = (F[a] < H) + (F[b] < H) + (F[c] < H);
    if (n === 3) return seat.push(a, b, c);
    if (n === 0) return top.push(a, b, c);
    const odd = n === 1;
    while ((F[a] < H) !== odd || (F[b] < H) === odd || (F[c] < H) === odd) [a, b, c] = [b, c, a];
    const u = cut(a, b), v = cut(a, c), one = odd ? seat : top, two = odd ? top : seat;
    one.push(a, u, v);
    two.push(u, b, c, u, c, v);
  };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 2, d = a + nx + 1;
    if ((i + j) & 1) { tri(a, b, d); tri(b, c, d); } else { tri(a, b, c); tri(a, c, d); }
  }
  // Outer walls and base.
  const ring = [], id = (i, j) => j * (nx + 1) + i;
  const go = (a, b) => { ring.push(a); if ((F[a] < H) !== (F[b] < H)) ring.push(cut(a, b)); };
  for (let i = 0; i < nx; i++) go(id(i, 0), id(i + 1, 0));
  for (let j = 0; j < ny; j++) go(id(nx, j), id(nx, j + 1));
  for (let i = nx; i > 0; i--) go(id(i, ny), id(i - 1, ny));
  for (let j = ny; j > 0; j--) go(id(0, j), id(0, j - 1));
  const base = pos.length / 3;
  for (const v of ring) pos.push(pos[3 * v], pos[3 * v + 1], 0);
  const mid = pos.length / 3;
  pos.push(0, L / 2, 0);
  ring.forEach((v, i) => {
    const j = (i + 1) % ring.length, w = ring[j];
    side.push(v, base + i, w, w, base + i, base + j, mid, base + j, base + i);
  });
  let layers = [];
  if (engrave) {
    const r = engrave({ pos, tris: top, H });
    if (r) ({ top, eng, layers } = r); // new vertices were appended to pos
  }
  return { pos: new Float32Array(pos), seat, top, side, eng, layers };
}

/** Binary STL of a mesh. */
export function stl(m) {
  const P = m.pos, groups = [m.seat, m.top, m.side, m.eng], n = groups.reduce((s, g) => s + g.length / 3, 0);
  const buf = new ArrayBuffer(84 + 50 * n), d = new DataView(buf);
  d.setUint32(80, n, true);
  let o = 84;
  for (const g of groups) for (let i = 0; i < g.length; i += 3, o += 50) {
    const a = g[i] * 3, b = g[i + 1] * 3, c = g[i + 2] * 3;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
    const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
    d.setFloat32(o, nx / l, true); d.setFloat32(o + 4, ny / l, true); d.setFloat32(o + 8, nz / l, true);
    let q = o + 12;
    for (const v of [a, b, c]) for (let h = 0; h < 3; h++, q += 4) d.setFloat32(q, P[v + h], true);
  }
  return buf;
}
