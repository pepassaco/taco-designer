// Reads the visitor's files. Everything happens in the browser: nothing is uploaded anywhere.
import { paintedArt, polylineArt, bitmapArt, textArt } from './engrave.js';

export const MODEL_TYPES = ['stl', 'obj', '3mf', 'ply', 'glb'];
export const ART_TYPES = ['svg', 'dxf', 'png', 'jpg', 'jpeg', 'webp', 'gif'];
export const extension = name => (name.toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || '';
const MAX_MB = 200;

/** Corner coordinates of every triangle, in the units of the file. */
export async function loadModel(file) {
  const ext = extension(file.name);
  if (['step', 'stp', 'iges', 'igs', 'f3d', 'sldprt'].includes(ext)) throw new Error('CAD files cannot be read directly. Export your model as STL and try again.');
  if (!MODEL_TYPES.includes(ext)) throw new Error('Please choose an STL, OBJ, 3MF, PLY or GLB file.');
  if (file.size > MAX_MB * 1e6) throw new Error(`This file is larger than ${MAX_MB} MB. Simplify the scan and try again.`);
  const { Vector3 } = await import('three');
  let root;
  try {
    if (ext === 'stl') root = new (await import('three/examples/jsm/loaders/STLLoader.js')).STLLoader().parse(await file.arrayBuffer());
    else if (ext === 'ply') root = new (await import('three/examples/jsm/loaders/PLYLoader.js')).PLYLoader().parse(await file.arrayBuffer());
    else if (ext === 'obj') root = new (await import('three/examples/jsm/loaders/OBJLoader.js')).OBJLoader().parse(await file.text());
    else if (ext === '3mf') root = new (await import('three/examples/jsm/loaders/3MFLoader.js')).ThreeMFLoader().parse(await file.arrayBuffer());
    else root = (await new (await import('three/examples/jsm/loaders/GLTFLoader.js')).GLTFLoader().parseAsync(await file.arrayBuffer(), '')).scene;
  } catch (e) {
    console.warn(e);
    throw new Error('This file could not be read. It may be damaged or use a compression that is not supported; exporting it as STL usually works.');
  }
  const meshes = [];
  if (root.isBufferGeometry) meshes.push([root, null]);
  else { root.updateMatrixWorld(true); root.traverse(o => { if (o.isMesh) meshes.push([o.geometry, o.matrixWorld]); }); }
  let n = 0;
  for (const [g] of meshes) if (g.attributes.position) n += (g.index || g.attributes.position).count;
  if (ext === 'ply' && root.isBufferGeometry && !root.index) n = 0; // a cloud of points, not a surface
  n -= n % 3;
  if (n < 300) throw new Error('This file has no surface to measure. Export it as a mesh (STL, OBJ, PLY, 3MF or GLB).');
  const out = new Float32Array(n * 3), v = new Vector3();
  let o = 0;
  for (const [g, m] of meshes) {
    const p = g.attributes.position, idx = g.index;
    if (!p) continue;
    for (let i = 0, c = (idx || p).count; i < c && o < out.length; i++) { v.fromBufferAttribute(p, idx ? idx.getX(i) : i); if (m) v.applyMatrix4(m); out[o++] = v.x; out[o++] = v.y; out[o++] = v.z; }
  }
  if (out.some(x => !Number.isFinite(x))) throw new Error('This model contains invalid coordinates. Repair it or export it again.');
  return out;
}

const ctx = () => document.createElement('canvas').getContext('2d', { willReadFrequently: true });
// Brightness 0..1 of a CSS colour, null for "none".
function brightness(css, opacity) {
  if (!css || css === 'none' || css === 'transparent' || opacity === 0) return null;
  const c = ctx();
  c.fillStyle = '#000'; c.fillStyle = css; // gradients and unknown names stay black
  c.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = c.getImageData(0, 0, 1, 1).data;
  return a === 0 ? null : (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

async function loadSvg(file) {
  const { SVGLoader } = await import('three/examples/jsm/loaders/SVGLoader.js');
  const text = await file.text(), notes = [];
  if (/<text[\s>]/i.test(text)) notes.push('Text inside the SVG is skipped: convert it to outlines, or add it here as text.');
  if (/<image[\s>]/i.test(text)) notes.push('Pictures inside the SVG are skipped.');
  const shapes = new SVGLoader().parse(text).paths.filter(p => { const s = p.userData.style; return s.visibility !== 'hidden' && s.opacity !== 0; }).map(p => {
    const s = p.userData.style;
    let k = 1;
    for (let n = p.userData.node; n && n.transform; n = n.parentNode) { const t = n.transform.baseVal; if (t && t.numberOfItems) { const m = t.consolidate().matrix; k *= Math.sqrt(Math.abs(m.a * m.d - m.b * m.c)); } }
    return {
      paths: p.subPaths.map(q => ({ pts: q.getPoints(24).map(v => [v.x, -v.y]), closed: q.autoClose })).filter(q => q.pts.length > 1),
      fill: brightness(s.fill, s.fillOpacity), evenodd: s.fillRule === 'evenodd', stroke: brightness(s.stroke, s.strokeOpacity), width: (s.strokeWidth ?? 1) * k,
    };
  }).filter(q => q.paths.length);
  if (!shapes.length) throw new Error('No shapes were found in this SVG.' + (notes.length ? ' ' + notes[0] : ''));
  return { art: paintedArt(shapes), notes };
}

async function loadDxf(file) {
  const lib = await import('dxf'), Helper = lib.Helper || lib.default.Helper, notes = [], text = await file.text();
  if (text.startsWith('AutoCAD Binary DXF')) throw new Error('This is a binary DXF. Save it as an ASCII DXF and try again.');
  let polys;
  try { polys = new Helper(text).toPolylines().polylines.map(p => p.vertices.map(v => [v[0], v[1]])); }
  catch (e) { console.warn(e); throw new Error('This DXF could not be read.'); }
  const good = polys.filter(p => p.length > 1 && p.every(q => q.every(Number.isFinite)));
  if (good.length < polys.length) notes.push('Some curves in this DXF could not be read. Convert splines to polylines to include them.');
  if (!good.length) throw new Error('No lines or shapes were found in this DXF.');
  return { art: polylineArt(good), notes };
}

async function loadBitmap(file) {
  const url = URL.createObjectURL(file), img = new Image();
  try { img.src = url; await img.decode(); } catch { throw new Error('This picture could not be opened.'); } finally { URL.revokeObjectURL(url); }
  const k = Math.min(1, 500 / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.max(2, Math.round(img.naturalWidth * k)), h = Math.max(2, Math.round(img.naturalHeight * k)), c = ctx();
  c.canvas.width = w; c.canvas.height = h;
  c.imageSmoothingQuality = 'high';
  c.drawImage(img, 0, 0, w, h);
  const d = c.getImageData(0, 0, w, h).data, g = new Float32Array(w * h);
  let clear = 0, dark = 0;
  for (let i = 0; i < g.length; i++) { g[i] = (0.2126 * d[4 * i] + 0.7152 * d[4 * i + 1] + 0.0722 * d[4 * i + 2]) / 255; if (d[4 * i + 3] < 128) clear++; else if (g[i] < 0.6) dark++; }
  // On a transparent background the shape is what is opaque, minus its white parts when it also has dark ones.
  if (clear > g.length * 0.02) for (let i = 0; i < g.length; i++) { const a = d[4 * i + 3] / 255; g[i] = 1 - a * (dark > (g.length - clear) * 0.02 ? 1 - g[i] : 1); }
  return { art: bitmapArt(g, w, h), notes: [] };
}

export async function loadArt(file) {
  const ext = extension(file.name);
  if (file.size > 30e6) throw new Error('This picture is larger than 30 MB.');
  const r = await (ext === 'svg' ? loadSvg(file) : ext === 'dxf' ? loadDxf(file) : ART_TYPES.includes(ext) || file.type.startsWith('image/') ? loadBitmap(file) : Promise.reject(new Error('Please choose an SVG, DXF, PNG or JPG file.')));
  const points = r.art.areas.reduce((s, p) => s + p.length, 0) + r.art.lines.reduce((s, l) => s + l.pts.length, 0);
  if (points > 30000) throw new Error('This drawing has too much detail to engrave. Simplify it and try again.');
  return r;
}

// Saved designs store these names: add fonts freely, but do not rename them.
export const FONTS = {
  'Barlow Condensed': 'BarlowCondensed_700Bold', 'Comic Relief': 'ComicRelief_700Bold', 'Comic Neue': 'ComicNeue_700Bold',
  Montserrat: 'Montserrat_700Bold', 'Archivo Black': 'ArchivoBlack_400Regular', Anton: 'Anton_400Regular', 'Bebas Neue': 'BebasNeue_400Regular',
  'Nunito (rounded)': 'Nunito_800ExtraBold', Fredoka: 'Fredoka_600SemiBold', Righteous: 'Righteous_400Regular', 'Racing Sans': 'RacingSansOne_400Regular',
  'Alfa Slab': 'AlfaSlabOne_400Regular', 'Black Ops': 'BlackOpsOne_400Regular', Orbitron: 'Orbitron_800ExtraBold', Bangers: 'Bangers_400Regular',
  'Permanent Marker': 'PermanentMarker_400Regular', 'Pacifico (script)': 'Pacifico_400Regular', Lobster: 'Lobster_400Regular', Caveat: 'Caveat_700Bold', 'Press Start (pixel)': 'PressStart2P_400Regular',
};
const shown = {};
/** Makes a font usable in the page itself, for the list of samples. */
export const showFont = name => (shown[name] ||= new FontFace(name, `url(fonts/${FONTS[name]}.ttf)`).load().then(f => document.fonts.add(f)).catch(() => { delete shown[name]; }));
const fonts = {};
export async function loadText(name, text) {
  fonts[name] ||= (async () => {
    const [{ default: opentype }, r] = await Promise.all([import('opentype.js'), fetch(`fonts/${FONTS[name]}.ttf`)]);
    if (!r.ok) throw new Error('The font could not be loaded.');
    return opentype.parse(await r.arrayBuffer());
  })();
  try { return textArt(await fonts[name], text); } catch (e) { delete fonts[name]; throw e; }
}
