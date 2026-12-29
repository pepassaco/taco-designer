"""Kneepad -> STEP (for CAM). Same formula as web/src/model.js.

  python kneepad_step.py kneepad.json       design saved with "Save design", engravings included
  python kneepad_step.py                    the starting shape
Writes a .step file next to the design. Units: mm.
Axes: x across the block (0 = middle), y from the shin edge, z up from the base.
"""
import json, sys
from pathlib import Path
import numpy as np

DEFAULTS = dict(
    cupWidth=88, cupDepth=64,               # inner (suction) cup
    outerWidth=106, outerDepth=33,          # outer cup / shin channel depth
    frontReach=74.5, kneePos=102,           # knee centre -> front rim, shin edge -> knee centre
    shinWidth=86, shinLip=22.5,             # channel width at the shin edge, softness of the shin-side lip
    kneeOffset=0, shinOffset=0,          # left/right position of the knee and of the shin
    blockWidth=205, blockLength=225, blockHeight=100)
WALL = np.radians(75)   # steepest wall, keeps the shape free of undercuts
LIP = 1.0               # lip rounding, mm


def bowl(rho, R):
    """Sphere of radius R measured from its lowest point, straight wall once steeper than WALL."""
    s, c = np.sin(WALL), np.cos(WALL)
    return np.where(rho < R * s, R - np.sqrt(np.clip(R * R - rho * rho, 0, None)),
                    R - R * c + (rho - R * s) * s / c)


def surface(p, x, y):
    """Height of the seat above the base (not limited to the top of the block)."""
    radius = lambda w: (w * w / 4 + p['outerDepth'] ** 2) / (2 * p['outerDepth'])
    t = np.clip(y / p['kneePos'], 0, 1)
    R = radius(p['shinWidth']) * (1 - t) + radius(p['outerWidth']) * t
    xc = p['shinOffset'] * (1 - t) + p['kneeOffset'] * t
    dy = np.clip(y - p['kneePos'], 0, None) * p['outerWidth'] / 2 / p['frontReach']
    outer = p['blockHeight'] - p['outerDepth'] + bowl(np.hypot(x - xc, dy), R)
    r = p['cupWidth'] / 2
    inner = p['blockHeight'] - p['cupDepth'] + bowl(np.hypot(x - p['kneeOffset'], y - p['kneePos']), r)
    k = LIP + p['shinLip'] * np.clip((p['kneePos'] - y) / r, 0, 1) ** 2
    return np.minimum(outer, inner) - k * np.log1p(np.exp(-np.abs(outer - inner) / k))


def engrave(block, pockets, H):
    """Cuts the flat-bottomed pockets of the engraved text and images."""
    import cadquery as cq
    tools = []
    for q in pockets:
        z = H - q['depth']
        wire = lambda path: cq.Wire.makePolygon([cq.Vector(x, y, z) for x, y in path], close=True)
        tools.append(cq.Solid.extrudeLinear(wire(q['outer']), [wire(h) for h in q['holes']], cq.Vector(0, 0, q['depth'] + 1)))
    return max(block.cut(*tools).Solids(), key=lambda s: s.Volume()) if tools else block


def solid(p, step=1.0):
    import cadquery as cq
    from scipy.interpolate import RectBivariateSpline
    from OCP.Geom import Geom_BSplineSurface
    from OCP.TColgp import TColgp_Array2OfPnt
    from OCP.TColStd import TColStd_Array1OfReal, TColStd_Array1OfInteger
    from OCP.BRepBuilderAPI import BRepBuilderAPI_MakeFace
    from OCP.gp import gp_Pnt
    W, L, H, m = p['blockWidth'], p['blockLength'], p['blockHeight'], 4
    xs = np.linspace(-W / 2 - m, W / 2 + m, int((W + 2 * m) / step) + 1)
    ys = np.linspace(-m, L + m, int((L + 2 * m) / step) + 1)
    Z = surface(p, *np.meshgrid(xs, ys, indexing='ij'))
    Z = np.where(Z > H + 15, H + 15 + 15 * np.tanh((Z - H - 15) / 15), Z)  # calm surface outside the block
    sp = RectBivariateSpline(xs, ys, Z, kx=3, ky=3, s=0)
    tx, ty = sp.get_knots()
    C = sp.get_coeffs().reshape(len(tx) - 4, len(ty) - 4)
    gx, gy = [np.array([t[i + 1:i + 4].mean() for i in range(len(t) - 4)]) for t in (tx, ty)]
    P = TColgp_Array2OfPnt(1, len(gx), 1, len(gy))
    for i, a in enumerate(gx):
        for j, b in enumerate(gy):
            P.SetValue(i + 1, j + 1, gp_Pnt(float(a), float(b), float(C[i, j])))

    def knots(t):
        u, n = np.unique(t, return_counts=True)
        K, M = TColStd_Array1OfReal(1, len(u)), TColStd_Array1OfInteger(1, len(u))
        for i, (a, b) in enumerate(zip(u, n)):
            K.SetValue(i + 1, float(a)); M.SetValue(i + 1, int(b))
        return K, M
    kx, mx = knots(tx); ky, my = knots(ty)
    face = cq.Face(BRepBuilderAPI_MakeFace(Geom_BSplineSurface(P, kx, ky, mx, my, 3, 3), 1e-4).Face())
    block = cq.Workplane().box(W, L, H, centered=(True, False, False)).val()
    parts = block.split(face).Solids()
    return max(parts, key=lambda s: -s.BoundingBox().zmin * 1e6 + s.Volume())


if __name__ == '__main__':
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    d = json.loads(src.read_text(encoding='utf8')) if src else {}
    p = {**DEFAULTS, **{k: v for k, v in d.get('params', d).items() if k in DEFAULTS}}
    s = engrave(solid(p), d.get('pockets', []), p['blockHeight'])
    out = src.with_suffix('.step') if src else Path(__file__).with_name('kneepad.step')
    s.exportStep(str(out))
    print(f'{out}  valid={s.isValid()}  faces={len(s.Faces())}')
