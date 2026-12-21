export function createControls() {
  const pressed = new Set();
  let throttleStartedAt = null;
  let brakeStartedAt = null;
  const onKeyDown = (event) => {
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyZ', 'Escape'].includes(event.code)) {
      event.preventDefault();
      pressed.add(event.code);
      if (event.code === 'KeyW' && throttleStartedAt === null) throttleStartedAt = performance.now();
      if (event.code === 'KeyS' && brakeStartedAt === null) brakeStartedAt = performance.now();
    }
  };
  const onKeyUp = (event) => {
    pressed.delete(event.code);
    if (event.code === 'KeyW') throttleStartedAt = null;
    if (event.code === 'KeyS') brakeStartedAt = null;
  };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);

  return {
    state() {
      const now = performance.now();
      const pedalDepth = (startedAt) => startedAt === null
        ? 0
        : Math.min((now - startedAt) / 850, 1);
      return {
        throttle: pedalDepth(throttleStartedAt),
        brake: pedalDepth(brakeStartedAt),
        steering: (pressed.has('KeyA') ? -1 : 0) + (pressed.has('KeyD') ? 1 : 0),
        reset: pressed.has('KeyZ'),
        stop: pressed.has('Escape'),
      };
    },
    dispose() {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    },
  };
}
