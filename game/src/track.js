// Ember Ridge Circuit: a closed loop defined by control points, smoothed with a
// Catmull-Rom spline and sampled into a dense centreline. Everything else in the
// game (physics, AI, minimap, lap gates) reads the samples, never the raw points.
import { mulberry32, range } from './random.js';

// Control points of the circuit, metres, y grows downwards. A fast main straight
// along the south edge, a hairpin in the west, an S through the infield, and a
// sweeping downhill right-hander back onto the straight.
const CONTROL = [
  [130, 300], [205, 175], [365, 125], [545, 135], [665, 215],
  [645, 325], [525, 385], [470, 295], [360, 305], [300, 405], [185, 395],
];

export const TRACK_WIDTH = 26; // asphalt width, metres
export const SAMPLE_STEP = 2; // metres between centreline samples

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return [
    0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

function buildSamples() {
  const n = CONTROL.length;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const p0 = CONTROL[(i - 1 + n) % n];
    const p1 = CONTROL[i];
    const p2 = CONTROL[(i + 1) % n];
    const p3 = CONTROL[(i + 2) % n];
    const steps = 24;
    for (let s = 0; s < steps; s++) pts.push(catmullRom(p0, p1, p2, p3, s / steps));
  }
  // Resample to even spacing so "distance along track" is honest.
  const samples = [];
  let dist = 0;
  let prev = pts[0];
  samples.push({ x: prev[0], y: prev[1], d: 0 });
  for (let i = 1; i <= pts.length; i++) {
    const p = pts[i % pts.length];
    const seg = Math.hypot(p[0] - prev[0], p[1] - prev[1]);
    let walked = 0;
    while (walked + SAMPLE_STEP <= seg) {
      walked += SAMPLE_STEP;
      const t = walked / seg;
      const x = prev[0] + (p[0] - prev[0]) * t;
      const y = prev[1] + (p[1] - prev[1]) * t;
      dist += SAMPLE_STEP;
      samples.push({ x, y, d: dist });
    }
    prev = p;
  }
  const length = dist;
  for (const s of samples) {
    s.d = s.d % length;
    s.frac = s.d / length;
  }
  // Tangents and curvature, from neighbours.
  const m = samples.length;
  for (let i = 0; i < m; i++) {
    const a = samples[(i - 1 + m) % m];
    const b = samples[(i + 1) % m];
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    samples[i].tx = dx / len;
    samples[i].ty = dy / len;
    samples[i].nx = -samples[i].ty;
    samples[i].ny = samples[i].tx;
    const turn = Math.atan2(b.ty - samples[i].ty, b.tx - samples[i].tx);
    samples[i].curve = turn;
  }
  return { samples, length };
}

export function buildTrack(seed = 19) {
  const { samples, length } = buildSamples();
  const track = { samples, length, width: TRACK_WIDTH };

  // Bounds of the world, for the camera and the backdrop.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const s of samples) {
    minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x);
    minY = Math.min(minY, s.y); maxY = Math.max(maxY, s.y);
  }
  track.bounds = { minX: minX - 90, maxX: maxX + 90, minY: minY - 90, maxY: maxY + 90 };

  // Decorations: dusk pines and floodlights, kept off the asphalt by rejection
  // sampling against the centreline. Deterministic from the seed.
  const rng = mulberry32(seed);
  track.trees = [];
  track.lights = [];
  let guard = 0;
  while (track.trees.length < 90 && guard++ < 4000) {
    const x = range(rng, track.bounds.minX, track.bounds.maxX);
    const y = range(rng, track.bounds.minY, track.bounds.maxY);
    const near = nearestSample(track, x, y);
    if (near.dist < TRACK_WIDTH / 2 + 14) continue;
    track.trees.push({ x, y, r: range(rng, 5, 9), shade: rng() });
  }
  guard = 0;
  while (track.lights.length < 10 && guard++ < 2000) {
    const s = samples[Math.floor(rng() * samples.length)];
    const side = rng() > 0.5 ? 1 : -1;
    track.lights.push({
      x: s.x + s.nx * side * (TRACK_WIDTH / 2 + 7),
      y: s.y + s.ny * side * (TRACK_WIDTH / 2 + 7),
    });
  }
  // Grandstand blocks beside the main straight (near the start line).
  track.stands = [];
  const s0 = samples[0];
  for (let i = 0; i < 3; i++) {
    track.stands.push({
      x: s0.x + s0.nx * (TRACK_WIDTH / 2 + 26) + s0.tx * (i - 1) * 34,
      y: s0.y + s0.ny * (TRACK_WIDTH / 2 + 26) + s0.ty * (i - 1) * 34,
      angle: Math.atan2(s0.ty, s0.tx),
    });
  }
  return track;
}

// Nearest centreline sample to (x, y). Coarse scan is fine: ~1000 samples.
export function nearestSample(track, x, y, hint = -1) {
  const { samples } = track;
  let best = -1, bestD2 = Infinity;
  if (hint >= 0) {
    // Local search around the hint first (cars move little per step).
    for (let k = -40; k <= 40; k++) {
      const i = (hint + k + samples.length) % samples.length;
      const dx = samples[i].x - x, dy = samples[i].y - y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) { bestD2 = d2; best = i; }
    }
    if (bestD2 < 30 * 30) return { index: best, dist: Math.sqrt(bestD2), sample: samples[best] };
  }
  for (let i = 0; i < samples.length; i++) {
    const dx = samples[i].x - x, dy = samples[i].y - y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) { bestD2 = d2; best = i; }
  }
  return { index: best, dist: Math.sqrt(bestD2), sample: samples[best] };
}

// Centreline point at a distance d along the track (wraps).
export function pointAt(track, d) {
  const { samples, length } = track;
  const wrapped = ((d % length) + length) % length;
  const i = Math.floor(wrapped / SAMPLE_STEP) % samples.length;
  return samples[i];
}

// Signed lateral offset of (x, y) from the centreline, + to the left of travel.
export function lateralOffset(track, x, y, hint) {
  const near = nearestSample(track, x, y, hint);
  const s = near.sample;
  return { offset: (x - s.x) * s.nx + (y - s.y) * s.ny, index: near.index, dist: near.dist };
}
