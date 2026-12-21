export function createUI() {
  const driveButton = document.querySelector('#drive-button');
  const loading = document.querySelector('#loading');
  const error = document.querySelector('#error');
  const help = document.querySelector('#help');
  const telemetry = document.querySelector('#telemetry');
  const speedometer = document.querySelector('#speedometer');
  const speedValue = document.querySelector('#speed-value');
  const gearValue = document.querySelector('#gear-value');
  const rpmValue = document.querySelector('#rpm-value');
  const speedometerNeedle = document.querySelector('#speedometer-needle');
  const exitDriveButton = document.querySelector('#exit-drive-button');
  const cameraToggleButton = document.querySelector('#camera-toggle-button');
  const soundToggleButton = document.querySelector('#sound-toggle-button');

  return {
    onReady(onDrive) {
      driveButton.disabled = false;
      driveButton.addEventListener('click', () => {
        try {
          onDrive();
        } catch {
          this.showError('Ошибка запуска режима езды. Подробности открыты в Debug.');
        }
      });
      loading.hidden = true;
    },
    onExitDrive(onExit) {
      exitDriveButton.addEventListener('click', onExit);
    },
    onCameraToggle(onToggle) {
      cameraToggleButton.addEventListener('click', onToggle);
    },
    setCameraLabel(label) {
      cameraToggleButton.textContent = label;
    },
    onSoundToggle(onToggle) {
      soundToggleButton.addEventListener('click', onToggle);
    },
    setSoundLabel(enabled) {
      soundToggleButton.textContent = enabled ? '🔊' : '🔇';
      soundToggleButton.setAttribute('aria-label', enabled ? 'Выключить звук' : 'Включить звук');
    },
    setTelemetry({ speedKmh = 0, gear = 1, rpm = 900 } = {}) {
      telemetry.textContent = `${Math.round(speedKmh)} km/h · ${gear} · ${Math.round(rpm)} rpm`;
      speedValue.textContent = Math.round(speedKmh);
      gearValue.textContent = gear;
      rpmValue.textContent = `${Math.round(rpm)} rpm`;
      const needleAngle = -125 + Math.min(speedKmh / 280, 1) * 250;
      speedometerNeedle.style.setProperty('--needle-angle', `${needleAngle}deg`);
    },
    showDriveMode() {
      help.hidden = false;
      driveButton.hidden = true;
      exitDriveButton.hidden = false;
      cameraToggleButton.hidden = false;
      soundToggleButton.hidden = false;
      telemetry.hidden = false;
      speedometer.hidden = false;
    },
    showStyleMode() {
      help.hidden = true;
      driveButton.hidden = false;
      exitDriveButton.hidden = true;
      cameraToggleButton.hidden = true;
      soundToggleButton.hidden = true;
      telemetry.hidden = true;
      speedometer.hidden = true;
    },
    showError(message) {
      loading.hidden = true;
      error.textContent = message;
      error.hidden = false;
    },
  };
}
