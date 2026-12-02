// All drawing: the dusk circuit, the cars, the HUD and the screens.
// One camera: north-up, following the player with a little look-ahead.
import { TOTAL_LAPS } from './world.js';
import { clamp, lerp } from './random.js';

const VIEW_W = 1280, VIEW_H = 720;
// Camera zoom, px per metre: wide on the title screen so the whole circuit
// shows, closer once racing so the cars read. main.js eases it toward its
// target each frame; screenshot scenes set it outright.
const SCALE_TITLE = 1.15;
const SCALE_RACE = 2.0;

let grassPattern = null;

function makeGrassPattern() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#2a4230';
  g.fillRect(0, 0, 256, 256);
  // Deterministic speckle: a tiny LCG, not Math.random, so renders are stable.
  let s = 1234567;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  for (let i = 0; i < 900; i++) {
    const v = rnd();
    g.fillStyle = v < 0.5 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.06)';
    g.fillRect(rnd() * 256, rnd() * 256, 2 + rnd() * 3, 2 + rnd() * 3);
  }
  return c;
}

function fmtTime(t) {
  if (t == null || !isFinite(t)) return '--:--.---';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

function fmtSpeed(ms) {
  return String(Math.round(Math.abs(ms) * 3.6)).padStart(3, '0');
}

// Camera: player position plus velocity look-ahead, clamped to the world.
function cameraFor(world, scale) {
  const p = world.player;
  let cx = p.x + Math.cos(p.angle) * Math.min(Math.abs(p.speed), 40) * 0.5;
  let cy = p.y + Math.sin(p.angle) * Math.min(Math.abs(p.speed), 40) * 0.5;
  const b = world.track.bounds;
  const vw = VIEW_W / scale, vh = VIEW_H / scale;
  cx = clamp(cx, b.minX + vw / 2 - 60, b.maxX - vw / 2 + 60);
  cy = clamp(cy, b.minY + vh / 2 - 60, b.maxY - vh / 2 + 60);
  // If the world is smaller than the view, centre it.
  if (b.maxX - b.minX < vw) cx = (b.minX + b.maxX) / 2;
  if (b.maxY - b.minY < vh) cy = (b.minY + b.maxY) / 2;
  return { x: cx, y: cy };
}

export function render(ctx, world, nowMs) {
  if (!grassPattern) grassPattern = makeGrassPattern();
  ctx.clearRect(0, 0, VIEW_W, VIEW_H);
  const scale = world.scale ?? SCALE_TITLE;
  const cam = cameraFor(world, scale);
  const shake = world.cameraShake || 0;
  const shX = shake > 0 ? Math.sin(nowMs * 0.09) * shake * 6 : 0;
  const shY = shake > 0 ? Math.cos(nowMs * 0.11) * shake * 6 : 0;

  ctx.save();
  ctx.translate(VIEW_W / 2 - cam.x * scale + shX, VIEW_H / 2 - cam.y * scale + shY);
  ctx.scale(scale, scale);
  drawGround(ctx, world, cam, scale);
  drawTrack(ctx, world);
  drawDecor(ctx, world);
  drawParticles(ctx, world);
  drawCars(ctx, world, nowMs);
  ctx.restore();

  drawVignette(ctx);
  drawHud(ctx, world);
  if (world.phase === 'title') drawTitle(ctx, world);
  else if (world.phase === 'countdown') drawCountdown(ctx, world);
  else if (world.phase === 'finished' && world.results) drawResults(ctx, world);
  if (world.paused) drawPaused(ctx);
}

function drawGround(ctx, world, cam, scale) {
  const b = world.track.bounds;
  // Fill the whole viewport in world coordinates, not just the track bounds,
  // so no black bars show at the edges whatever the zoom.
  const vx = cam.x - VIEW_W / (2 * scale) - 60;
  const vy = cam.y - VIEW_H / (2 * scale) - 60;
  const vw = VIEW_W / scale + 120;
  const vh = VIEW_H / scale + 120;
  const grad = ctx.createLinearGradient(0, b.minY, 0, b.maxY);
  grad.addColorStop(0, '#31483a');
  grad.addColorStop(0.55, '#2a4230');
  grad.addColorStop(1, '#243828');
  ctx.fillStyle = grad;
  ctx.fillRect(vx, vy, vw, vh);
  const pat = ctx.createPattern(grassPattern, 'repeat');
  ctx.fillStyle = pat;
  ctx.fillRect(vx, vy, vw, vh);
  // Warm dusk glow low on the horizon (south edge).
  const glow = ctx.createRadialGradient(
    (b.minX + b.maxX) / 2, b.maxY, 40,
    (b.minX + b.maxX) / 2, b.maxY, 420);
  glow.addColorStop(0, 'rgba(255,150,60,0.14)');
  glow.addColorStop(1, 'rgba(255,150,60,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(vx, vy, vw, vh);
}

function trackPath(ctx, world, offset = 0) {
  const { samples } = world.track;
  ctx.beginPath();
  for (let i = 0; i <= samples.length; i++) {
    const s = samples[i % samples.length];
    const x = s.x + s.nx * offset, y = s.y + s.ny * offset;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawTrack(ctx, world) {
  const t = world.track;
  // Kerb halo: a slightly wider, darker ribbon under the asphalt.
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  trackPath(ctx, world);
  ctx.strokeStyle = '#20242e';
  ctx.lineWidth = t.width + 7;
  ctx.stroke();
  // Red/white kerbs on the outer edge, dashed.
  trackPath(ctx, world);
  ctx.strokeStyle = '#8c2f2f';
  ctx.lineWidth = t.width + 3;
  ctx.setLineDash([14, 14]);
  ctx.stroke();
  ctx.setLineDash([]);
  // Asphalt.
  trackPath(ctx, world);
  ctx.strokeStyle = '#3b404c';
  ctx.lineWidth = t.width;
  ctx.stroke();
  // Centre dashes.
  trackPath(ctx, world);
  ctx.strokeStyle = 'rgba(230,235,240,0.5)';
  ctx.lineWidth = 0.7;
  ctx.setLineDash([7, 11]);
  ctx.stroke();
  ctx.setLineDash([]);
  // Edge lines.
  for (const off of [-t.width / 2 + 1.2, t.width / 2 - 1.2]) {
    trackPath(ctx, world, off);
    ctx.strokeStyle = 'rgba(240,244,248,0.85)';
    ctx.lineWidth = 0.55;
    ctx.stroke();
  }
  drawStartLine(ctx, world);
}

function drawStartLine(ctx, world) {
  const s = world.track.samples[0];
  const w = world.track.width;
  const squares = 6, sq = w / squares;
  ctx.save();
  ctx.translate(s.x, s.y);
  ctx.rotate(Math.atan2(s.ty, s.tx));
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < squares; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? '#f2f2f2' : '#141414';
      ctx.fillRect(-2.4 + r * 2.4, -w / 2 + c * sq, 2.4, sq);
    }
  }
  ctx.restore();
}

function drawDecor(ctx, world) {
  const t = world.track;
  // Grandstands beside the main straight.
  for (const st of t.stands) {
    ctx.save();
    ctx.translate(st.x, st.y);
    ctx.rotate(st.angle);
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.fillRect(-16, 2, 32, 12);
    ctx.fillStyle = '#4a5468';
    ctx.fillRect(-16, -4, 32, 11);
    ctx.fillStyle = '#5d6a84';
    for (let r = 0; r < 3; r++) ctx.fillRect(-15, -3 + r * 3.4, 30, 2.2);
    // Crowd dots.
    ctx.fillStyle = '#e8b34b';
    for (let i = 0; i < 14; i++) {
      const px = -14 + (i % 7) * 4.4, py = -2.4 + Math.floor(i / 7) * 3.4;
      ctx.fillRect(px, py, 1.6, 1.6);
    }
    ctx.restore();
  }
  // Floodlights.
  for (const l of t.lights) {
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath(); ctx.ellipse(l.x + 2, l.y + 2, 3, 2, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#c8ccd4';
    ctx.fillRect(l.x - 0.5, l.y - 0.5, 1, 1);
    ctx.fillStyle = '#ffe9a8';
    ctx.beginPath(); ctx.arc(l.x, l.y, 1.1, 0, Math.PI * 2); ctx.fill();
  }
  // Dusk pines.
  for (const tree of t.trees) {
    ctx.fillStyle = 'rgba(0,0,0,0.3)';
    ctx.beginPath(); ctx.ellipse(tree.x + 1.5, tree.y + 1.5, tree.r, tree.r * 0.8, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = tree.shade < 0.5 ? '#1d3323' : '#24402a';
    ctx.beginPath(); ctx.arc(tree.x, tree.y, tree.r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#2e5236';
    ctx.beginPath(); ctx.arc(tree.x - tree.r * 0.25, tree.y - tree.r * 0.25, tree.r * 0.55, 0, Math.PI * 2); ctx.fill();
  }
}

function drawParticles(ctx, world) {
  for (const p of world.particles) {
    const a = clamp(p.life / p.max, 0, 1) * 0.5;
    ctx.fillStyle = `rgba(210,200,180,${a.toFixed(2)})`;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (1.6 - a * 0.6), 0, Math.PI * 2); ctx.fill();
  }
}

function drawCars(ctx, world, nowMs) {
  const order = [...world.cars].sort((a, b) => (a.human ? 1 : 0) - (b.human ? 1 : 0));
  for (const car of order) drawCar(ctx, car, nowMs);
}

function drawCar(ctx, car, nowMs) {
  ctx.save();
  ctx.translate(car.x, car.y);
  // Shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath(); ctx.ellipse(0.6, 1.1, 4.1, 2.2, car.angle, 0, Math.PI * 2); ctx.fill();
  ctx.rotate(car.angle);
  const L = 7.4, W = 3.6;
  // Body.
  ctx.fillStyle = car.dark;
  roundRect(ctx, -L / 2, -W / 2, L, W, 1.1);
  ctx.fill();
  ctx.fillStyle = car.color;
  roundRect(ctx, -L / 2 + 0.25, -W / 2 + 0.25, L - 0.5, W - 0.5, 0.9);
  ctx.fill();
  // Nose stripe.
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.fillRect(L / 2 - 1.6, -W / 2 + 0.25, 0.9, W - 0.5);
  // Cockpit + windshield.
  ctx.fillStyle = '#18202e';
  roundRect(ctx, -0.7, -W / 2 + 0.7, 2.4, W - 1.4, 0.7);
  ctx.fill();
  ctx.fillStyle = 'rgba(160,210,255,0.5)';
  ctx.fillRect(1.1, -W / 2 + 0.9, 0.6, W - 1.8);
  // Rear wing.
  ctx.fillStyle = car.dark;
  ctx.fillRect(-L / 2 - 0.3, -W / 2 - 0.3, 0.8, W + 0.6);
  // Number roundel on the roof.
  ctx.fillStyle = '#f4f6f8';
  ctx.beginPath(); ctx.arc(-1.4, 0, 1.05, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#14181f';
  ctx.font = 'bold 1.5px system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(car.number, -1.4, 0.1);
  // Headlight cones at dusk.
  ctx.fillStyle = 'rgba(255,240,180,0.10)';
  ctx.beginPath();
  ctx.moveTo(L / 2, -1.1); ctx.lineTo(L / 2 + 9, -3.4); ctx.lineTo(L / 2 + 9, 3.4); ctx.lineTo(L / 2, 1.1);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffeeb0';
  ctx.fillRect(L / 2 - 0.15, -1.5, 0.35, 0.5);
  ctx.fillRect(L / 2 - 0.15, 1.0, 0.35, 0.5);
  // Skid shimmer.
  if (car.skidding) {
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 0.3;
    ctx.beginPath();
    ctx.moveTo(-L / 2, -W / 2 - 0.4); ctx.lineTo(-L / 2 - 2.5, -W / 2 - 0.4);
    ctx.moveTo(-L / 2, W / 2 + 0.4); ctx.lineTo(-L / 2 - 2.5, W / 2 + 0.4);
    ctx.stroke();
  }
  ctx.restore();
  void nowMs;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawVignette(ctx) {
  const g = ctx.createRadialGradient(640, 360, 300, 640, 360, 760);
  g.addColorStop(0, 'rgba(8,10,18,0)');
  g.addColorStop(1, 'rgba(8,10,18,0.42)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
}

function panel(ctx, x, y, w, h, alpha = 0.72) {
  ctx.fillStyle = `rgba(10,14,24,${alpha})`;
  roundRect(ctx, x, y, w, h, 10);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 1;
  ctx.stroke();
}

function drawHud(ctx, world) {
  const p = world.player;
  const inRace = world.phase === 'racing' || world.phase === 'countdown' || world.phase === 'finished';
  if (!inRace) return;
  ctx.textBaseline = 'alphabetic';

  // Top-left: lap + times.
  panel(ctx, 18, 16, 250, 108);
  ctx.fillStyle = '#f4f6f8';
  ctx.font = 'bold 30px system-ui, sans-serif';
  ctx.textAlign = 'left';
  const lapLabel = p.finished ? `LAP ${TOTAL_LAPS}/${TOTAL_LAPS}` : `LAP ${Math.min(p.lap, TOTAL_LAPS)}/${TOTAL_LAPS}`;
  ctx.fillText(lapLabel, 34, 52);
  ctx.font = '15px system-ui, sans-serif';
  ctx.fillStyle = '#c7d0dc';
  ctx.fillText(`TIME  ${fmtTime(world.time)}`, 34, 80);
  const best = world.bestLap;
  ctx.fillText(`BEST  ${best ? fmtTime(best.time) + '  ·  ' + best.driver : '--:--.---'}`, 34, 104);
  // Lap progress bar.
  const frac = clamp(p.progress / world.track.length, 0, 1);
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.fillRect(34, 112, 218, 4);
  ctx.fillStyle = '#ff7a1a';
  ctx.fillRect(34, 112, 218 * frac, 4);

  // Top-right: speed + position.
  panel(ctx, VIEW_W - 268, 16, 250, 108);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#f4f6f8';
  ctx.font = 'bold 44px system-ui, sans-serif';
  ctx.fillText(fmtSpeed(p.speed), VIEW_W - 88, 66);
  ctx.font = 'bold 15px system-ui, sans-serif';
  ctx.fillStyle = '#c7d0dc';
  ctx.fillText('km/h', VIEW_W - 34, 66);
  ctx.font = 'bold 22px system-ui, sans-serif';
  ctx.fillStyle = p.position === 1 ? '#ffd34d' : '#f4f6f8';
  ctx.fillText(`P${p.position || 4}/4`, VIEW_W - 34, 104);
  ctx.textAlign = 'left';

  // Centre message.
  if (world.message) {
    ctx.font = 'bold 44px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.fillText(world.message, 642, 152);
    ctx.fillStyle = world.message === 'FINISH!' ? '#ffd34d' : '#ffffff';
    ctx.fillText(world.message, 640, 150);
    ctx.textAlign = 'left';
  }

  // Position tower, bottom-left.
  const ranked = [...world.cars].sort((a, b) => (b.position || 9) - (a.position || 9)).reverse();
  panel(ctx, 18, VIEW_H - 34 - ranked.length * 30, 190, ranked.length * 30 + 16);
  ranked.forEach((c, i) => {
    const y = VIEW_H - 34 - (ranked.length - 1 - i) * 30 + 8;
    ctx.fillStyle = c.color;
    ctx.fillRect(30, y - 11, 14, 14);
    ctx.fillStyle = '#f4f6f8';
    ctx.font = 'bold 15px system-ui, sans-serif';
    ctx.fillText(`${c.position || i + 1}`, 52, y + 2);
    ctx.fillStyle = '#dbe2ea';
    ctx.font = '15px system-ui, sans-serif';
    ctx.fillText(c.name + (c.human ? '  (YOU)' : ''), 72, y + 2);
    if (c.finished) { ctx.fillStyle = '#8be28b'; ctx.fillText('FIN', 168, y + 2); }
  });

  drawMinimap(ctx, world);
  if (p.offTrack && world.phase === 'racing') {
    ctx.font = 'bold 16px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffb15e';
    ctx.fillText('OFF TRACK — SLOW DOWN', 640, VIEW_H - 24);
    ctx.textAlign = 'left';
  }
}

function drawMinimap(ctx, world) {
  const b = world.track.bounds;
  const mw = 210, mh = 132;
  const x0 = VIEW_W - mw - 18, y0 = VIEW_H - mh - 18;
  panel(ctx, x0, y0, mw, mh, 0.66);
  const sx = (mw - 24) / (b.maxX - b.minX);
  const sy = (mh - 24) / (b.maxY - b.minY);
  const s = Math.min(sx, sy);
  const ox = x0 + 12 + ((mw - 24) - (b.maxX - b.minX) * s) / 2 - b.minX * s;
  const oy = y0 + 12 + ((mh - 24) - (b.maxY - b.minY) * s) / 2 - b.minY * s;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0 + 4, y0 + 4, mw - 8, mh - 8);
  ctx.clip();
  ctx.beginPath();
  for (let i = 0; i <= world.track.samples.length; i++) {
    const pt = world.track.samples[i % world.track.samples.length];
    const x = ox + pt.x * s, y = oy + pt.y * s;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.strokeStyle = 'rgba(240,244,248,0.75)';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  // Start line tick.
  const st = world.track.samples[0];
  ctx.strokeStyle = '#ffd34d';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(ox + st.x * s - 4, oy + st.y * s);
  ctx.lineTo(ox + st.x * s + 4, oy + st.y * s);
  ctx.stroke();
  for (const c of world.cars) {
    ctx.fillStyle = c.color;
    ctx.beginPath();
    ctx.arc(ox + c.x * s, oy + c.y * s, c.human ? 5 : 3.6, 0, Math.PI * 2);
    ctx.fill();
    if (c.human) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawTitle(ctx, world) {
  ctx.fillStyle = 'rgba(8,11,20,0.55)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffb15e';
  ctx.font = 'bold 20px system-ui, sans-serif';
  ctx.fillText('E M B E R   R I D G E   C I R C U I T', 640, 168);
  ctx.fillStyle = '#f4f6f8';
  ctx.font = 'bold 84px system-ui, sans-serif';
  ctx.fillText('DUSKLINE RALLY', 640, 258);
  ctx.fillStyle = '#c7d0dc';
  ctx.font = '20px system-ui, sans-serif';
  ctx.fillText('Four drivers. Three laps. One ribbon of asphalt at sunset.', 640, 300);
  ctx.fillStyle = '#f4f6f8';
  ctx.font = 'bold 22px system-ui, sans-serif';
  const pulse = 0.65 + 0.35 * Math.sin(Date.now() / 350);
  ctx.fillStyle = `rgba(255,211,77,${pulse.toFixed(2)})`;
  ctx.fillText('CLICK OR PRESS ENTER TO RACE', 640, 372);
  ctx.fillStyle = '#c7d0dc';
  ctx.font = '16px system-ui, sans-serif';
  ctx.fillText('Arrow keys / WASD to drive  ·  Space handbrake  ·  P pause  ·  M sound  ·  R restart', 640, 414);
  ctx.fillText('Beat Mara, Juno and Pike over 3 laps. Stay on the asphalt — the grass is slow.', 640, 442);
  // Grid line-up.
  ctx.font = 'bold 15px system-ui, sans-serif';
  ctx.fillStyle = '#8b98a8';
  ctx.fillText('ON THE GRID', 640, 508);
  const order = [world.cars[1], world.cars[3], world.cars[0], world.cars[2]];
  order.forEach((c, i) => {
    const x = 640 - 150 + i * 100;
    ctx.fillStyle = c.color;
    ctx.fillRect(x - 26, 528, 52, 8);
    ctx.fillStyle = '#f4f6f8';
    ctx.font = 'bold 16px system-ui, sans-serif';
    ctx.fillText(c.number, x, 560);
    ctx.fillStyle = '#c7d0dc';
    ctx.font = '14px system-ui, sans-serif';
    ctx.fillText(c.name + (c.human ? ' (YOU)' : ''), x, 582);
  });
  ctx.textAlign = 'left';
}

function drawCountdown(ctx, world) {
  const n = Math.ceil(world.countdown);
  const label = n >= 1 && n <= 3 ? String(n) : 'GO!';
  const frac = world.countdown - Math.floor(world.countdown);
  const scale = 1 + (1 - frac) * 0.25;
  ctx.save();
  ctx.translate(640, 330);
  ctx.scale(scale, scale);
  ctx.font = 'bold 120px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(0,0,0,0.5)';
  ctx.fillText(label, 4, 6);
  ctx.fillStyle = label === 'GO!' ? '#8be28b' : '#ffd34d';
  ctx.fillText(label, 0, 0);
  ctx.restore();
  ctx.textAlign = 'left';
}

function drawPaused(ctx) {
  ctx.fillStyle = 'rgba(8,11,20,0.6)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#f4f6f8';
  ctx.font = 'bold 56px system-ui, sans-serif';
  ctx.fillText('PAUSED', 640, 350);
  ctx.font = '18px system-ui, sans-serif';
  ctx.fillStyle = '#c7d0dc';
  ctx.fillText('Press P to resume  ·  R to restart', 640, 392);
  ctx.textAlign = 'left';
}

function drawResults(ctx, world) {
  ctx.fillStyle = 'rgba(8,11,20,0.62)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  const w = world.winner;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd34d';
  ctx.font = 'bold 22px system-ui, sans-serif';
  ctx.fillText(w.human ? 'YOU WIN THE EMBER RIDGE!' : `${w.name} WINS THE EMBER RIDGE`, 640, 128);
  ctx.fillStyle = '#f4f6f8';
  ctx.font = 'bold 54px system-ui, sans-serif';
  ctx.fillText('RACE RESULTS', 640, 188);
  // Standings table.
  const x0 = 400, tw = 480, rowH = 44, y0 = 224;
  panel(ctx, x0 - 16, y0 - 34, tw + 32, world.results.length * rowH + 62, 0.85);
  ctx.font = 'bold 15px system-ui, sans-serif';
  ctx.fillStyle = '#8b98a8';
  ctx.textAlign = 'left';
  ctx.fillText('POS', x0, y0 - 8);
  ctx.fillText('DRIVER', x0 + 56, y0 - 8);
  ctx.textAlign = 'right';
  ctx.fillText('TIME', x0 + tw, y0 - 8);
  world.results.forEach((r, i) => {
    const y = y0 + 22 + i * rowH;
    ctx.textAlign = 'left';
    ctx.fillStyle = r.color;
    ctx.fillRect(x0, y - 14, 16, 16);
    ctx.fillStyle = '#f4f6f8';
    ctx.font = 'bold 20px system-ui, sans-serif';
    ctx.fillText(String(r.position), x0 + 26, y + 2);
    ctx.font = '20px system-ui, sans-serif';
    ctx.fillText(r.name + (r.human ? '  (YOU)' : ''), x0 + 56, y + 2);
    ctx.textAlign = 'right';
    ctx.fillStyle = r.time != null ? '#dbe2ea' : '#8b98a8';
    ctx.fillText(r.time != null ? fmtTime(r.time) : `LAP ${r.lap}/${TOTAL_LAPS}`, x0 + tw, y + 2);
  });
  ctx.textAlign = 'center';
  ctx.fillStyle = '#c7d0dc';
  ctx.font = '16px system-ui, sans-serif';
  const best = world.bestLap;
  ctx.fillText(best ? `Fastest lap: ${best.driver} — ${fmtTime(best.time)}` : 'No lap completed', 640, y0 + world.results.length * rowH + 34);
  const pulse = 0.65 + 0.35 * Math.sin(Date.now() / 350);
  ctx.fillStyle = `rgba(255,211,77,${pulse.toFixed(2)})`;
  ctx.font = 'bold 20px system-ui, sans-serif';
  ctx.fillText('PRESS ENTER OR CLICK TO RACE AGAIN', 640, y0 + world.results.length * rowH + 72);
  ctx.textAlign = 'left';
}

export { fmtTime, VIEW_W, VIEW_H, SCALE_TITLE, SCALE_RACE };
