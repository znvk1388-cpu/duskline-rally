// Deterministic screenshot scenes. Each one builds a fresh world, runs the
// same fixed-step simulation the live game uses, and leaves the world in a
// state that shows the game at its best — no random input, no wall-clock time.
// The browser harness asks for ?shot=<name>&seed=<n>; main.js renders one
// frame and stops.
import { createWorld, startRace, stepWorld, DT } from './world.js';

function idleInput() {
  return { up: false, down: false, left: false, right: false, brake: false };
}

// Run `seconds` of simulation with every car on autopilot.
function simulate(world, seconds, autopilotPlayer = true) {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i++) stepWorld(world, idleInput(), autopilotPlayer);
}

export function buildShot(name, seed = 19) {
  const world = createWorld(seed);
  // Screenshot scenes use their final zoom outright (no easing in one frame).
  world.scale = name === 'start' ? 1.15 : 2.0;
  if (name === 'start') {
    // Title screen: the grid, the cars, the circuit behind them.
    return world;
  }
  if (name === 'race') {
    // Mid-race, lap 2: the pack spread through the infield S, player chasing.
    startRace(world);
    simulate(world, 4.2, false); // countdown, player parked on the grid
    simulate(world, 52, true); // autopilot drives the player too
    return world;
  }
  if (name === 'finish') {
    // Final lap, closing on the finish straight: player duelling for the win.
    startRace(world);
    simulate(world, 4.2, false);
    let guard = 0;
    while (guard++ < 60 * 200) {
      stepWorld(world, idleInput(), true);
      if (world.phase !== 'racing') break;
      if (world.player.lap === 3 && world.player.progress > world.track.length * 0.62) break;
    }
    return world;
  }
  if (name === 'results') {
    // Race over: the results table. Fast-forward with autopilot, then let the
    // finish grace period elapse so the table is up.
    startRace(world);
    simulate(world, 4.2, false);
    let guard = 0;
    while (world.phase !== 'finished' && guard++ < 60 * 320) {
      stepWorld(world, idleInput(), true);
    }
    return world;
  }
  return world;
}
