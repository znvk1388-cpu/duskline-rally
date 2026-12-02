// Keyboard + mouse input. Keys are tracked as a live set; the game reads the
// control state each step. Clicks are reported with canvas coordinates so the
// title and results screens can offer real buttons.
export function createInput(canvas) {
  const keys = new Set();
  const input = {
    keys,
    up: false, down: false, left: false, right: false, brake: false,
    clicks: [], // {x, y} in canvas pixels, consumed by main.js each frame
  };

  function refresh() {
    input.up = keys.has('ArrowUp') || keys.has('KeyW');
    input.down = keys.has('ArrowDown') || keys.has('KeyS');
    input.left = keys.has('ArrowLeft') || keys.has('KeyA');
    input.right = keys.has('ArrowRight') || keys.has('KeyD');
    input.brake = keys.has('Space');
  }

  window.addEventListener('keydown', (e) => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      e.preventDefault();
    }
    if (e.repeat) return;
    keys.add(e.code);
    refresh();
  });
  window.addEventListener('keyup', (e) => {
    keys.delete(e.code);
    refresh();
  });
  window.addEventListener('blur', () => {
    keys.clear();
    refresh();
  });

  canvas.addEventListener('mousedown', (e) => {
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) * (canvas.width / rect.width);
    const y = (e.clientY - rect.top) * (canvas.height / rect.height);
    input.clicks.push({ x, y });
  });

  input.pressed = function pressed(code) {
    return keys.has(code);
  };
  input.consumeClick = function consumeClick() {
    return input.clicks.shift() || null;
  };
  input.clearClicks = function clearClicks() {
    input.clicks.length = 0;
  };
  return input;
}
