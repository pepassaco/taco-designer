import { fit } from './fit.js';

let model = null, pose = null;
onmessage = ({ data }) => {
  try {
    if (data.pos) { model = data.pos; pose = null; }
    const u = data.unit, pos = u === 1 ? model : model.map(v => v * u);
    const r = fit(pos, { turn: data.turn || 0, pose, progress: (v, text) => postMessage({ progress: v, text }) });
    pose = r.pose;
    delete r.pose;
    postMessage({ done: r }, [r.ref.d.buffer]);
  } catch (e) { postMessage({ error: e.message }); }
};
