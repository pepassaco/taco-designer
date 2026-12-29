import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import opentype from 'opentype.js';
import { DEFAULTS, mesh, surface, stl } from '../web/src/model.js';
import { textArt, polylineArt, paintedArt, bitmapArt, engraver, sizeOf } from '../web/src/engrave.js';

/** Every edge must be used once in each direction; returns the volume in mm3. */
export function solid(m) {
  const t = [m.seat, m.top, m.side, m.eng].flat(), E = new Set(), P = m.pos;
  let v = 0;
  for (let i = 0; i < t.length; i += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { const k = t[i + a] * 1e7 + t[i + b]; assert(!E.has(k), 'edge used twice'); E.add(k); }
  let open = 0;
  for (const k of E) { const a = Math.floor(k / 1e7), b = k - a * 1e7; if (!E.has(b * 1e7 + a)) open++; }
  assert.equal(open, 0, 'open edges');
  for (let i = 0; i < t.length; i += 3) { const [a, b, c] = [t[i] * 3, t[i + 1] * 3, t[i + 2] * 3]; v += (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) / 6; }
  return v;
}
const build = (items, p = DEFAULTS, step = 1.5) => { let cut; const m = mesh(p, step, (x, y) => surface(p, x, y), engraver(items, c => { cut = c; })); return { m, cut, v: solid(m) }; };
const plain = build([]).v, near = (a, b, tol, msg) => assert(Math.abs(a - b) <= tol, `${msg || ''} ${a} vs ${b}`);
const square = (n = 1) => [[0, 0], [n, 0], [n, n], [0, n], [0, 0]];
const base = { kind: 'image', mode: 'fill', line: 1, size: 20, x: 0, y: 200, rot: 0, depth: 3 };
const fonts = fs.readdirSync('web/fonts').filter(f => f.endsWith('.ttf')).map(f => { const b = fs.readFileSync('web/fonts/' + f); return [f, opentype.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length))]; });

test('no engraving leaves a closed block', () => assert(plain > 4e6));
test('a DXF square removes exactly its volume, at any angle', () => {
  const art = polylineArt([square()]);
  for (const rot of [0, 33, 90]) near(plain - build([{ ...base, art, rot }]).v, 20 * 20 * 3, 2);
});
test('separate lines are joined into an area; open lines get the line width', () => {
  const q = square();
  near(plain - build([{ ...base, art: polylineArt([[q[2], q[1]], [q[0], q[1]], [q[3], q[2]], [q[3], q[0]]]) }]).v, 1200, 2);
  near(plain - build([{ ...base, art: polylineArt([[[0, 0], [10, 0]]]), line: 2 }]).v, (20 * 2 + Math.PI) * 3, 2);
});
test('a ring keeps its island', () => {
  const art = polylineArt([square(20), square(10).map(([x, y]) => [x + 5, y + 5])]);
  near(plain - build([{ ...base, art }]).v, (400 - 100) * 3, 2);
});
test('overlapping engravings: the deeper one wins', () => {
  const art = polylineArt([square()]);
  near(plain - build([{ ...base, art, depth: 2 }, { ...base, art, depth: 6, x: 10 }]).v, 400 * 6 + 200 * 2, 6);
  near(plain - build([{ ...base, art, depth: 2 }, { ...base, art, depth: 6 }]).v, 400 * 6, 6, 'same place');
  near(plain - build([{ ...base, art, depth: 2 }, { ...base, art, depth: 6, size: 10 }]).v, 100 * 6 + 300 * 2, 6, 'inside');
});
test('engravings never cut into the seat or out of the block', () => {
  const art = polylineArt([square()]);
  for (const o of [{ y: 160 }, { x: 100 }, { y: 0, x: 45 }, { size: 180, y: 110 }]) assert.equal(build([{ ...base, art, id: 7, ...o }]).cut[0], 7);
  assert.equal(build([{ ...base, art, y: 100 }]).v, plain, 'inside the seat: nothing left to engrave');
});
test('text in every font gives a closed mesh and the asked letter height', () => {
  for (const [f, font] of fonts) {
    const { art, missing } = textArt(font, 'Ñandú 8B%&@\nKAYAK');
    assert.deepEqual(missing, [], f);
    const { m, v } = build([{ ...base, kind: 'text', art, size: 9, y: 200 }]);
    assert(plain - v > 200, f);
    assert.equal(stl(m).byteLength, 84 + 50 * (m.seat.length + m.top.length + m.side.length + m.eng.length) / 3);
    const h = textArt(font, 'H').art; near(sizeOf({ ...base, kind: 'text', art: h, size: 20 })[1], 20, 1, f);
  }
  assert.deepEqual(textArt(fonts[0][1], 'A漢').missing, ['漢']);
});
test('white painted over black is left standing', () => {
  const sq = (n, o) => ({ paths: [{ pts: square(n).map(([x, y]) => [x + o, y + o]), closed: true }], evenodd: false, stroke: null, width: 0 });
  near(plain - build([{ ...base, art: paintedArt([{ ...sq(20, 0), fill: 0 }, { ...sq(10, 5), fill: 1 }]) }]).v, 900, 2);
  near(plain - build([{ ...base, art: paintedArt([{ ...sq(20, 0), fill: 1 }]) }]).v, 1200, 2, 'all white');
});
test('a bitmap ring is traced, dark on light and light on dark', () => {
  const n = 120, g = new Float32Array(n * n);
  for (const flip of [0, 1]) {
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const r = Math.hypot(i - 60, j - 60), a = Math.min(1, Math.max(0, 40.5 - r)) * Math.min(1, Math.max(0, r - 19.5)); g[j * n + i] = flip ? a : 1 - a; }
    near(plain - build([{ ...base, art: bitmapArt(g, n, n) }]).v, Math.PI * (100 - 25) * 3, 15);
  }
});
test('many engravings with many block shapes stay closed', () => {
  const [, font] = fonts[0], t = textArt(font, 'OPEN 2026 &8').art, art = polylineArt([square(20), square(10).map(([x, y]) => [x + 5, y + 5])]);
  for (let i = 0; i < 25; i++) {
    const p = { ...DEFAULTS, blockWidth: 150 + i * 7, kneePos: 80 + i * 3, kneeOffset: i - 12, blockLength: 200 + i * 5 };
    build([{ ...base, kind: 'text', art: t, size: 8 + i, rot: i * 17, x: i * 3 - 40, y: 20 + i * 8, depth: 1 + i / 5 }, { ...base, art, size: 30, rot: i * 11, x: 60 - i * 5, y: p.blockLength - 30, depth: 4 }, { ...base, art, size: 12, x: -60, y: 60, depth: 4 }], p, 2);
  }
});
test('shapes that touch only at a corner still give a closed solid', () => {
  const cells = [];
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) if ((i + j) & 1) cells.push(square(5).map(([x, y]) => [x + 5 * i, y + 5 * j]));
  const art = polylineArt(cells);
  for (const rot of [0, 30, 45]) near(plain - build([{ ...base, art, size: 30, rot }]).v, 18 * 25 * 3, 5);
  build([{ ...base, art, size: 30, depth: 2 }, { ...base, art, size: 30, depth: 5, x: 5 }]);
});
test('every font, many letters and angles', () => {
  const words = ['ABCDEFGHIJKLM', 'NOPQRSTUVWXYZ', 'abcdefghijklm', 'nopqrstuvwxyz', '0123456789', '#&@%$!?*+=', 'ÑñÁéÍóÚüÇ'];
  for (const [f, font] of fonts) words.forEach((w, i) => { try { build([{ ...base, kind: 'text', art: textArt(font, w).art, size: 6 + i, rot: i * 15, depth: 2 }], DEFAULTS, 4); } catch (e) { throw new Error(`${f} ${w}: ${e.message}`); } });
});
