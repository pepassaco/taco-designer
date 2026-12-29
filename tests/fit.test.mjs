import test from 'node:test';
import assert from 'node:assert/strict';
import { loadScan, place, corners } from './helpers.mjs';
import { fit, quality, extent, guessUnit } from '../web/src/fit.js';
import { DEFAULTS, SHAPE, mesh, surface } from '../web/src/model.js';

const run = p => { const u = guessUnit(extent(p).size), r = fit(u === 1 ? p : p.map(v => v * u)); return { ...r, q: quality(r.params, r.ref) }; };
const model = o => { const p = { ...DEFAULTS, ...o }; return [p, corners(mesh(p, 3, (x, y) => surface(p, x, y)))]; };
const same = (r, p, tol) => { for (const k of SHAPE) assert(Math.abs(r.params[k] - p[k]) <= tol, `${k}: ${r.params[k]} instead of ${p[k]}`); };

test('real scan: close match in any position and unit', () => {
  const s = loadScan(), a = run(s);
  assert(a.q.median < 0.9 && a.q.p95 < 3.5, JSON.stringify(a.q));
  assert.deepEqual([a.params.blockWidth, a.params.blockLength, a.params.blockHeight], [205, 225, 100]);
  for (const p of [place(s, [1, 2, 0.5], 2.1, 0.001, [3, 1, 2]), place(s, [1, 0, 0], Math.PI, 0.1)]) same(run(p), a.params, 1);
});
test('a known design is recovered', () => {
  for (const o of [{}, { cupWidth: 76, cupDepth: 52, outerWidth: 120, outerDepth: 24, kneePos: 130, kneeOffset: 8, shinOffset: -6, blockLength: 260, blockWidth: 180, blockHeight: 80 }, { cupWidth: 100, cupDepth: 75, outerWidth: 135, outerDepth: 45, frontReach: 90, shinWidth: 110, shinLip: 10 }]) {
    const [p, tri] = model(o), r = run(place(tri, [0, 1, 1], 2));
    same(r, p, 1);
    assert(r.q.median < 0.2);
  }
});
test('an open scan without a block still fits', () => {
  const s = loadScan(), skin = [];
  for (let i = 0; i < s.length; i += 9) { const t = s.slice(i, i + 9), z = (t[2] + t[5] + t[8]) / 3, x = [t[0], t[3], t[6]], y = Math.max(t[1], t[4], t[7]); if (z > -78.5 && z < -15.2 && Math.max(...x) < 100 && Math.min(...x) > -100 && y > -279.9) skin.push(...t); }
  const r = run(place(new Float32Array(skin), [1, 0.3, 0.2], 1.1));
  assert(r.q.median < 1.5, JSON.stringify(r.q));
  assert(Math.abs(r.params.cupWidth - 88) < 5 && Math.abs(r.params.cupDepth - 64) < 6, JSON.stringify(r.params));
  assert.equal(r.notes.length, 1);
});
test('something that is not a kneepad is refused', () => {
  const [, cube] = model({}); // flatten it to a plain block
  assert.throws(() => run(cube.map((v, i) => (i % 3 === 2 && v > 1 ? 100 : v))), /hollow|kneepad/);
});
