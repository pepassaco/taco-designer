// Guides an engraving snaps to while it is moved or turned on the kneepad. Units: mm and degrees.

/** Reference lines: { x: [{ v, label }], y: [...] }. `others` are the remaining engravings. */
export function references(p, others = []) {
  const W = p.blockWidth / 2, right = p.kneeOffset + p.outerWidth / 2, left = p.kneeOffset - p.outerWidth / 2, front = p.kneePos + p.frontReach;
  const x = [{ v: 0, label: 'Middle of the block' }], y = [{ v: p.blockLength / 2, label: 'Middle of the block' }];
  if (Math.abs(p.kneeOffset) >= 1) x.push({ v: p.kneeOffset, label: 'Knee centre' });
  if (Math.abs(p.kneePos - p.blockLength / 2) >= 1) y.push({ v: p.kneePos, label: 'Knee centre' });
  if (W - right > 10) x.push({ v: (right + W) / 2, label: 'Middle of the right side' });
  if (W + left > 10) x.push({ v: (left - W) / 2, label: 'Middle of the left side' });
  if (p.blockLength - front > 10) y.push({ v: (front + p.blockLength) / 2, label: 'Middle of the front' });
  for (const o of others) for (const [list, v] of [[x, o.x], [y, o.y]]) if (!list.some(r => Math.abs(r.v - v) < 0.5)) list.push({ v, label: 'In line with ' + (o.text || o.name || 'the other engraving').split('\n')[0].slice(0, 20), other: true });
  return { x, y };
}

const nearest = (list, v, tol) => list.reduce((b, r) => { const d = Math.abs(r.v - v); return d <= tol && (!b || d < Math.abs(b.v - v)) ? r : b; }, null);
const half = v => Math.round(v * 2) / 2;

/** Position after snapping, with the guides it caught (or null). */
export function snapMove(x, y, refs, tol) {
  const gx = nearest(refs.x, x, tol), gy = nearest(refs.y, y, tol);
  return { x: gx ? gx.v : half(x), y: gy ? gy.v : half(y), gx, gy };
}

export const turn = a => { const r = ((a + 180) % 360 + 360) % 360 - 180; return r === -180 ? 180 : r; };

/** Angle in (-180, 180], caught by every multiple of 45. */
export function snapAngle(a, tol) {
  const s = Math.round(a / 45) * 45, hit = Math.abs(a - s) <= tol;
  return { rot: turn(hit ? s : Math.round(a)), hit };
}
