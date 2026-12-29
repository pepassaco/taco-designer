import fs from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';

/** Triangle corners of the example scan (3MF). */
export function loadScan() {
  const zip = unzipSync(new Uint8Array(fs.readFileSync(new URL('../examples/3D_scan.3mf', import.meta.url))));
  const xml = strFromU8(zip[Object.keys(zip).find(n => n.endsWith('.model'))]);
  const v = [...xml.matchAll(/<vertex\s+x="([^"]+)"\s+y="([^"]+)"\s+z="([^"]+)"/g)].map(m => [+m[1], +m[2], +m[3]]);
  const out = [];
  for (const m of xml.matchAll(/<triangle\s+v1="(\d+)"\s+v2="(\d+)"\s+v3="(\d+)"/g)) out.push(...v[m[1]], ...v[m[2]], ...v[m[3]]);
  return new Float32Array(out);
}
/** Rotate about an arbitrary axis, scale and move. */
export function place(pos, axis, angle, scale = 1, move = [0, 0, 0]) {
  const l = Math.hypot(...axis), [x, y, z] = axis.map(v => v / l), c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
  const R = [[t * x * x + c, t * x * y - s * z, t * x * z + s * y], [t * x * y + s * z, t * y * y + c, t * y * z - s * x], [t * x * z - s * y, t * y * z + s * x, t * z * z + c]];
  const o = new Float32Array(pos.length);
  for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) o[i + k] = (R[k][0] * pos[i] + R[k][1] * pos[i + 1] + R[k][2] * pos[i + 2]) * scale + move[k];
  return o;
}
export const corners = m => { const out = []; for (const g of [m.seat, m.top, m.side, m.eng]) for (const v of g) out.push(m.pos[3 * v], m.pos[3 * v + 1], m.pos[3 * v + 2]); return new Float32Array(out); };
