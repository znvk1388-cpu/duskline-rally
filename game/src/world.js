// Race state: cars, arcade physics, AI drivers, lap gates and timing.
// Fixed step dt = 1/60 s; the same step function drives live play, the attract
// demo and the deterministic screenshot scenes.
import { buildTrack, nearestSample, pointAt } from './track.js';
import { clamp, angleDiff, mulberry32, range } from './random.js';

export const TOTAL_LAPS = 3;
export const DT = 1 / 60;

export const DRIVERS = [
  { name: 'YOU', color: '#ff7a1a', dark: '#c85a08', number: '7', human: true, skill: 1.0, line: 0.5 },
  { name: 'MARA', color: '#19c2b8', dark: '#0d8a84', number: '12', human: false, skill: 0.97, line: -3.5 },
  { name: 'JUNO', color: '#9b7bff', dark: '#6d4fd0', number: '23', human: false, skill: 0.94, line: 3 },
  { name: 'PIKE', color: '#b8e62e', dark: '#7da316', number: '41', human: false, skill: 0.90, line: -1.5 },
];

const TOP_SPEED = 58; // m/s, about 209 km/h
const ACCEL = 26;
const BRAKE = 42;
const REVERSE_TOP = 12;
const OFFTRACK_DRAG = 0.55;

export function createWorld(seed = 19) {
  const track = buildTrack(seed);
  const rng = mulberry32(seed ^ 0x5f3a);
  const world = {
    track, seed, rng,
    time: 0, // race clock, runs from GO
    phase: 'title', // title | countdown | racing | finished
    countdown: 0,
    message: '', messageUntil: 0,
    cars: [],
    particles: [],
    lapTimes: {}, // driver name -> [lap seconds]
    bestLap: null, // {driver, time}
    results: null, // standings once the race is decided
    finishGraceUntil: 0,
    cameraShake: 0,
    muted: false,
    winner: null,
    scale: 1.15, // camera zoom, eased toward its target by the main loop
  };
  // Grid: two rows of two, just behind the start line, player at the back of
  // the front row so the opening shot shows rivals ahead.
  const start = track.samples[0];
  const order = [DRIVERS[1], DRIVERS[2], DRIVERS[0], DRIVERS[3]];
  order.forEach((d, i) => {
    const row = Math.floor(i / 2); // 0 front, 1 back
    const col = i % 2; // 0 left, 1 right
    const back = 10 + row * 11;
    const lat = (col === 0 ? -1 : 1) * 6;
    const p = pointAt(track, -back);
    const car = makeCar(d, p.x + p.nx * lat, p.y + p.ny * lat,
      Math.atan2(start.ty, start.tx), i);
    // Progress is unwrapped distance since the start line: grid cars sit a
    // few metres behind it, so they start slightly negative.
    const near0 = nearestSample(track, car.x, car.y);
    car.sampleIndex = near0.index;
    car.lastD = near0.sample.d;
    car.rawFrac = near0.sample.frac;
    car.progress = near0.sample.d - track.length;
    car.totalProgress = near0.sample.d - track.length;
    world.cars.push(car);
  });
  world.player = world.cars.find((c) => c.human);
  for (const c of world.cars) {
    c.lap = 1;
    c.gates = 0; // gates passed this lap: 0..3 (start counts when crossed)
    c.finished = false;
    c.finishTime = null;
    c.lastLapStart = 0;
  }
  return world;
}

function makeCar(driver, x, y, angle, gridSlot) {
  return {
    ...driver,
    x, y, angle,
    speed: 0, // signed forward speed, m/s
    steer: 0,
    offTrack: false,
    skidding: false,
    sampleIndex: 0,
    progress: 0,
    totalProgress: 0,
    lap: 1, gates: 0,
    finished: false, finishTime: null,
    lastLapStart: 0,
    gridSlot,
    // AI state
    aiOffset: 0, aiTarget: 0,
    wobble: 0,
  };
}

function resetGrid(world) {
  const track = world.track;
  const start = track.samples[0];
  const angle = Math.atan2(start.ty, start.tx);
  const order = [DRIVERS[1], DRIVERS[2], DRIVERS[0], DRIVERS[3]];
  for (const car of world.cars) {
    const i = order.indexOf(DRIVERS.find((d) => d.name === car.name));
    const row = Math.floor(i / 2);
    const col = i % 2;
    const back = 10 + row * 11;
    const lat = (col === 0 ? -1 : 1) * 6;
    const p = pointAt(track, -back);
    car.x = p.x + p.nx * lat;
    car.y = p.y + p.ny * lat;
    car.angle = angle;
    car.speed = 0;
    car.steer = 0;
    car.sampleIndex = 0;
    car.progress = 0;
    car.totalProgress = 0;
    car.lap = 1;
    car.gates = 0;
    car.finished = false;
    car.finishTime = null;
    car.lastLapStart = 0;
    car.position = 0;
    const near0 = nearestSample(track, car.x, car.y);
    car.sampleIndex = near0.index;
    car.lastD = near0.sample.d;
    car.rawFrac = near0.sample.frac;
    car.progress = near0.sample.d - track.length;
    car.totalProgress = near0.sample.d - track.length;
  }
  world.particles = [];
  world.finishGraceUntil = 0;
}

export function startRace(world) {
  if (world.phase !== 'title' && world.phase !== 'finished') return;
  resetGrid(world);
  world.phase = 'countdown';
  world.countdown = 3.0; // 3, 2, 1, GO
  world.time = 0;
  world.message = '';
  for (const c of world.cars) {
    c.speed = 0; c.finished = false; c.finishTime = null;
    c.lap = 1; c.gates = 0;
  }
  world.lapTimes = {};
  world.bestLap = null;
  world.results = null;
  world.winner = null;
}

// One fixed step. `input` is {up, down, left, right, brake} for the player;
// autopilot drives any car whose autopilot flag is set (title demo, shots).
export function stepWorld(world, input, autopilotPlayer = false) {
  const dt = DT;
  if (world.phase === 'countdown') {
    world.countdown -= dt;
    if (world.countdown <= 0) {
      world.phase = 'racing';
      world.time = 0;
      for (const c of world.cars) c.lastLapStart = 0;
      setMessage(world, 'GO!', 1.2);
    }
    // Cars hold still on the grid during the countdown.
    return;
  }
  if (world.phase !== 'racing' && world.phase !== 'finished') {
    // Title attract mode: everyone auto-drives, no timing.
    for (const c of world.cars) driveCar(world, c, null, dt, true);
    return;
  }

  if (world.phase === 'racing') world.time += dt;
  for (const c of world.cars) {
    if (c.finished) { // finished cars cruise on, gently
      driveCar(world, c, null, dt, true, 0.55);
      continue;
    }
    const ctl = c.human && !autopilotPlayer ? input : null;
    driveCar(world, c, ctl, dt, !c.human || autopilotPlayer);
  }
  resolveCarCollisions(world);
  updateParticles(world, dt);

  if (world.phase === 'racing') {
    // Positions from total progress.
    const ranked = [...world.cars].sort((a, b) => b.totalProgress - a.totalProgress);
    ranked.forEach((c, i) => { c.position = i + 1; });
    if (world.player.finished && !world.results) {
      if (world.finishGraceUntil === 0) world.finishGraceUntil = world.time + 9;
      if (world.time >= world.finishGraceUntil) finishRace(world);
    } else if (world.cars.every((c) => c.finished)) {
      finishRace(world);
    }
  }
  if (world.cameraShake > 0) world.cameraShake = Math.max(0, world.cameraShake - dt * 3);
  if (world.message && world.time > world.messageUntil) world.message = '';
}

function setMessage(world, text, seconds) {
  world.message = text;
  world.messageUntil = world.time + seconds;
}

function driveCar(world, car, input, dt, auto, cruise = 1) {
  const track = world.track;
  const near = nearestSample(track, car.x, car.y, car.sampleIndex);
  car.sampleIndex = near.index;
  const s = near.sample;
  const lateral = (car.x - s.x) * s.nx + (car.y - s.y) * s.ny;
  car.offTrack = Math.abs(lateral) > track.width / 2 + 0.5;

  let throttle = 0, brake = 0, steerInput = 0, handbrake = false;
  if (auto) {
    // AI: chase a point ahead on the centreline, ease off for corners.
    const ahead = pointAt(track, s.d + 26 + car.speed * 0.55);
    const desired = Math.atan2(ahead.y - car.y, ahead.x - car.x);
    const diff = angleDiff(car.angle, desired);
    steerInput = clamp(diff * 2.2, -1, 1);
    const cornerAhead = Math.abs(ahead.curve) + Math.abs(pointAt(track, s.d + 55).curve);
    let target = TOP_SPEED * car.skill * cruise;
    if (cornerAhead > 0.06) target *= 0.62;
    else if (cornerAhead > 0.02) target *= 0.85;
    // Rubber band: keep the pack in sight of the player.
    if (world.player && car !== world.player && world.phase === 'racing') {
      const gap = world.player.totalProgress - car.totalProgress;
      target *= clamp(1 + gap * 0.0012, 0.93, 1.07);
    }
    // Gentle wobble so AI lines differ, plus a preferred racing line.
    car.wobble += dt;
    const wob = Math.sin(car.wobble * 0.9 + car.gridSlot * 2.1) * 2.2;
    let wantLat = clamp(wob + (car.line || 0), -7, 7);
    // Overtaking: a car directly ahead and close gets passed on the side
    // with more room, instead of forming a train behind it.
    for (const other of world.cars) {
      if (other === car) continue;
      const rx = other.x - car.x, ry = other.y - car.y;
      const fwd = rx * Math.cos(car.angle) + ry * Math.sin(car.angle);
      const latRel = -rx * Math.sin(car.angle) + ry * Math.cos(car.angle);
      if (fwd > 2 && fwd < 24 && Math.abs(latRel) < 6) {
        const otherLat = (other.x - s.x) * s.nx + (other.y - s.y) * s.ny;
        const side = latRel >= 0 ? -1 : 1;
        wantLat = clamp(otherLat + side * 8.5, -9, 9);
        break;
      }
    }
    steerInput += clamp((wantLat - lateral) * 0.05, -0.45, 0.45);
    throttle = car.speed < target ? 1 : 0;
    brake = car.speed > target + 6 ? 1 : 0;
    if (car.offTrack) { throttle = 0.5; }
  } else if (input) {
    throttle = input.up ? 1 : 0;
    brake = input.down ? 1 : 0;
    steerInput = (input.left ? -1 : 0) + (input.right ? 1 : 0);
    handbrake = !!input.brake;
  }

  // Steering: sharper at low speed, steadier at full speed.
  const steerRate = 2.6 * clamp(1 - Math.abs(car.speed) / (TOP_SPEED * 1.6), 0.35, 1);
  car.steer += (steerInput - car.steer) * Math.min(1, dt * 9);
  const grip = car.offTrack ? 0.55 : 1;
  car.angle += car.steer * steerRate * grip * dt * clamp(Math.abs(car.speed) / 8, 0, 1)
    * (car.speed >= 0 ? 1 : -1);
  if (handbrake) car.angle += car.steer * 1.1 * dt * clamp(Math.abs(car.speed) / 10, 0, 1);

  // Longitudinal.
  if (throttle) car.speed += ACCEL * dt * (car.offTrack ? 0.5 : 1);
  if (brake) {
    if (car.speed > 0.5) car.speed -= BRAKE * dt;
    else car.speed -= ACCEL * 0.55 * dt; // reverse
  }
  if (!throttle && !brake) car.speed -= car.speed * 0.25 * dt; // coast
  if (handbrake) car.speed -= car.speed * 1.6 * dt;
  // Drag + off-track scrub.
  car.speed -= car.speed * (car.offTrack ? OFFTRACK_DRAG : 0.06) * dt;
  if (car.speed > TOP_SPEED) car.speed = TOP_SPEED;
  if (car.speed < -REVERSE_TOP) car.speed = -REVERSE_TOP;
  if (Math.abs(car.speed) < 0.05 && !throttle) car.speed = 0;

  car.x += Math.cos(car.angle) * car.speed * dt;
  car.y += Math.sin(car.angle) * car.speed * dt;
  car.skidding = handbrake || (Math.abs(car.steer) > 0.85 && Math.abs(car.speed) > 26);

  // Dust when sliding or off the asphalt.
  if ((car.skidding || car.offTrack) && Math.abs(car.speed) > 6 && world.rng() < 0.5) {
    world.particles.push({
      x: car.x - Math.cos(car.angle) * 3, y: car.y - Math.sin(car.angle) * 3,
      vx: range(world.rng, -2, 2), vy: range(world.rng, -2, 2),
      life: 0.7, max: 0.7, r: range(world.rng, 2, 4.5),
    });
  }
  if (car.offTrack && Math.abs(car.speed) > 10) world.cameraShake = Math.max(world.cameraShake, 0.25);

  // Progress: unwrapped distance since the start line, so positions stay
  // honest across the wrap. Gates sit at 25/50/75% of the lap; the start line
  // only counts a lap once all three were passed in order.
  const now = nearestSample(track, car.x, car.y, car.sampleIndex);
  car.sampleIndex = now.index;
  const prevFrac = car.rawFrac ?? 0;
  const frac = now.sample.frac;
  car.rawFrac = frac;
  let delta = now.sample.d - (car.lastD ?? now.sample.d);
  if (delta > track.length / 2) delta -= track.length;
  if (delta < -track.length / 2) delta += track.length;
  car.lastD = now.sample.d;
  if (world.phase === 'racing' || world.phase === 'finished') car.totalProgress += delta;
  car.progress = clamp(
    car.totalProgress - (Math.min(car.lap, TOTAL_LAPS) - 1) * track.length,
    0, track.length);
  let crossedStart = false;
  if (prevFrac > 0.9 && frac < 0.1) crossedStart = true;
  const gateFracs = [0.25, 0.5, 0.75];
  if (car.gates < 3) {
    const g = gateFracs[car.gates];
    if (prevFrac < g && frac >= g && frac < g + 0.1) car.gates++;
    else if (prevFrac > 0.9 && frac < 0.1 && car.gates === 0) { /* wrapped, no gate */ }
  }
  if (crossedStart && world.phase === 'racing') {
    if (car.gates >= 3) {
      const lapTime = world.time - car.lastLapStart;
      car.lastLapStart = world.time;
      car.gates = 0;
      if (car.lap >= 1 && lapTime > 5) {
        (world.lapTimes[car.name] ??= []).push(lapTime);
        if (!world.bestLap || lapTime < world.bestLap.time) {
          world.bestLap = { driver: car.name, time: lapTime };
        }
      }
      car.lap++;
      if (car.human) {
        if (car.lap > TOTAL_LAPS) {
          car.finished = true;
          car.finishTime = world.time;
          setMessage(world, 'FINISH!', 2.5);
        } else if (car.lap === TOTAL_LAPS) setMessage(world, 'FINAL LAP', 2);
        else setMessage(world, `LAP ${car.lap}`, 1.6);
      }
      if (car.lap > TOTAL_LAPS && !car.finished) {
        car.finished = true;
        car.finishTime = world.time;
      }
    } else {
      // Crossed the line without the gates: no lap, gates stay as they are.
      car.gates = 0;
    }
  }
}

function resolveCarCollisions(world) {
  const cars = world.cars;
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i], b = cars[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      const min = 6.4;
      if (d > 0.01 && d < min) {
        const push = (min - d) / 2;
        const nx = dx / d, ny = dy / d;
        a.x -= nx * push; a.y -= ny * push;
        b.x += nx * push; b.y += ny * push;
        const avg = (a.speed + b.speed) / 2;
        a.speed = avg * 0.99; b.speed = avg * 0.99;
      }
    }
  }
}

function updateParticles(world, dt) {
  for (const p of world.particles) {
    p.life -= dt;
    p.x += p.vx * dt; p.y += p.vy * dt;
  }
  world.particles = world.particles.filter((p) => p.life > 0);
  if (world.particles.length > 220) world.particles.splice(0, world.particles.length - 220);
}

function finishRace(world) {
  world.phase = 'finished';
  const finished = world.cars.filter((c) => c.finished)
    .sort((a, b) => (a.finishTime ?? Infinity) - (b.finishTime ?? Infinity));
  const racing = world.cars.filter((c) => !c.finished)
    .sort((a, b) => b.totalProgress - a.totalProgress);
  world.results = [...finished, ...racing].map((c, i) => ({
    position: i + 1,
    name: c.name,
    number: c.number,
    color: c.color,
    time: c.finishTime,
    lap: Math.min(c.lap, TOTAL_LAPS),
    human: !!c.human,
  }));
  world.winner = world.results[0];
}
