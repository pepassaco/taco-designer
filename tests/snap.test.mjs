import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../web/src/model.js';
import { references, snapMove, snapAngle, turn } from '../web/src/snap.js';

const p = { ...DEFAULTS, kneeOffset: -4 };
test('moves catch the nearest guide on each axis separately', () => {
  const r = references(p), m = snapMove(1.2, 101, r, 3);
  assert.deepEqual([m.x, m.y, m.gx.label, m.gy.label], [0, 102, 'Middle of the block', 'Knee centre']);
  assert.equal(snapMove(-3.1, 60, r, 3).x, -4);
  const free = snapMove(20.26, 60.1, r, 3);
  assert.deepEqual([free.x, free.y, free.gx, free.gy], [20.5, 60, null, null]);
});
test('the flat sides and the front have their own middle', () => {
  const r = references(p), v = l => [...r.x, ...r.y].find(q => q.label === l)?.v;
  assert.equal(v('Middle of the right side'), (49 + 102.5) / 2);
  assert.equal(v('Middle of the left side'), (-57 - 102.5) / 2);
  assert.equal(v('Middle of the front'), (176.5 + 225) / 2);
  assert.equal(references({ ...p, blockLength: 180 }).y.some(q => q.label === 'Middle of the front'), false);
});
test('other engravings are guides too', () => {
  assert.equal(snapMove(33, 150, references(p, [{ x: 31.5, y: 40, text: 'ANA' }]), 3).gx.label, 'In line with ANA');
});
test('turning catches 45 degree steps and wraps round', () => {
  for (const [a, tol, rot, hit] of [[43, 4, 45, true], [50, 4, 50, false], [-178, 4, 180, true], [272, 4, -90, true], [361, 4, 0, true], [200, 4, -160, false], [44, 0, 44, false]]) assert.deepEqual(snapAngle(a, tol), { rot, hit }, a + '');
  assert.equal(turn(540), 180);
});
