// Boot + main loop for Duskline Rally. Live play runs requestAnimationFrame
// with a fixed-step accumulator; ?shot= scenes pre-simulate and paint once.
import { createWorld, startRace, stepWorld, DT } from './world.js';
import { render, VIEW_W, VIEW_H, SCALE_TITLE, SCALE_RACE } from './render.js';
import { createInput } from './input.js';
import { createAudio } from './audio.js';
import { buildShot } from './shots.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
// Keep the canvas at its logical size; CSS stretches it to the window.
// (Set before any render: assigning width clears the canvas.)
canvas.width = VIEW_W;
canvas.height = VIEW_H;
const params = new URLSearchParams(location.search);
const seed = Number(params.get('seed') || 19);

const audio = createAudio();
const input = createInput(canvas);
const world = params.has('shot') ? buildShot(params.get('shot'), seed) : createWorld(seed);
world.muted = false;

let paused = false;
let last = performance.now();
let acc = 0;
let lastCountdownShown = -1;

function inRect(click, x, y, w, h) {
  return click && click.x >= x && click.x <= x + w && click.y >= y && click.y <= y + h;
}

function handleScreenInput() {
  const click = input.consumeClick();
  const enter = input.pressed('Enter');
  if (input.pressed('KeyM')) {
    world.muted = !world.muted;
    audio.setMuted(world.muted);
    input.keys.delete('KeyM');
  }
  if (world.phase === 'title') {
    if (click || enter) {
      audio.ensure();
      startRace(world);
      lastCountdownShown = -1;
      input.keys.delete('Enter');
      input.clearClicks();
    }
    return;
  }
  if (world.phase === 'finished') {
    const again = inRect(click, 400, 560, 480, 60) || enter;
    if (again) {
      startRace(world);
      lastCountdownShown = -1;
      input.keys.delete('Enter');
      input.clearClicks();
    }
    return;
  }
  if (input.pressed('KeyP')) {
    paused = !paused;
    world.paused = paused;
    input.keys.delete('KeyP');
  }
  if (input.pressed('KeyR')) {
    startRace(world);
    paused = false;
    world.paused = false;
    input.keys.delete('KeyR');
  }
}

function frame(now) {
  requestAnimationFrame(frame);
  const elapsed = Math.min(0.25, (now - last) / 1000);
  last = now;
  handleScreenInput();
  if (world.phase === 'countdown') {
    const n = Math.ceil(world.countdown);
    if (n !== lastCountdownShown && n >= 0) {
      audio.ensure();
      audio.countdown(n);
      lastCountdownShown = n;
    }
  }
  if (!paused) {
    acc += elapsed;
    let steps = 0;
    while (acc >= DT && steps < 5) {
      const beforeMessage = world.message;
      stepWorld(world, input, false);
      acc -= DT;
      steps++;
      if (world.message !== beforeMessage) {
        if (world.message === 'GO!') audio.countdown(0);
        else if (world.message === 'FINISH!') audio.finish();
        else if (world.message.startsWith('LAP') || world.message === 'FINAL LAP') audio.lap();
      }
    }
    if (steps === 5) acc = 0;
  }
  const speed01 = Math.min(1, Math.abs(world.player.speed) / 58);
  audio.engine(world.phase === 'racing' || world.phase === 'countdown' ? speed01 : 0, world.player.offTrack);
  // Ease the camera zoom: wide on the title screen, close once racing.
  const targetScale = world.phase === 'title' ? SCALE_TITLE : SCALE_RACE;
  world.scale += (targetScale - world.scale) * 0.06;
  render(ctx, world, now);
}

if (params.has('shot')) {
  // Screenshot mode: one deterministic frame, then stop. The title is the
  // signal a headless capture waits for.
  render(ctx, world, 1000);
  document.title = 'shot-ready';
} else {
  document.title = 'Duskline Rally — Ember Ridge Circuit';
  requestAnimationFrame(frame);
}
