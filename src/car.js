import * as THREE from 'three';

const NAMES = {
  body: ['body', 'Mesh_1'],
  wheels: ['Mesh_10', 'Mesh_11', 'Mesh_12', 'Mesh_13'],
  rims: ['Mesh_20', 'Mesh_21', 'Mesh_22', 'Mesh_23'],
};

const WHEEL_NAMES = {
  frontLeftSteer: 'steer_front_left',
  frontRightSteer: 'steer_front_right',
  frontLeftRoll: 'roll_front_left',
  frontRightRoll: 'roll_front_right',
  rearLeftRoll: 'roll_rear_left',
  rearRightRoll: 'roll_rear_right',
};
const DRIVE_CAR_LIMIT = 5200;
const MAX_SPEED_KMH = 280;
const SPEED_TO_KMH = MAX_SPEED_KMH / 1120;
const GEAR_RATIOS = [3.483, 2.015, 1.391, 1.0, 0.719];
const FINAL_DRIVE = 4.44;
const WHEEL_CIRCUMFERENCE = 2.02;
const WORLD_SPEED_FACTOR = 4;

function findObjects(root, names) {
  return names.map((name) => root.getObjectByName(name)).filter(Boolean);
}

function firstMaterialMesh(root) {
  let result;
  root.traverse((object) => {
    if (!result && object.isMesh && object.material?.color) result = object;
  });
  return result;
}

function meshesWithMaterial(root, materialNames) {
  const result = [];
  root.traverse((object) => {
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    if (object.isMesh && materials.some((material) => materialNames.includes(material?.name))) {
      result.push(object);
    }
  });
  return result;
}

function moveTowards(current, target, amount) {
  if (Math.abs(target - current) <= amount) return target;
  return current + Math.sign(target - current) * amount;
}

function createSmokeTexture(coreColor, edgeColor) {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(32, 32, 2, 32, 32, 32);
  gradient.addColorStop(0, coreColor);
  gradient.addColorStop(0.45, edgeColor);
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

function telemetryDriftAmount(driftState, breakaway, lateralLoad) {
  return THREE.MathUtils.clamp(driftState * 0.7 + breakaway * 0.5 + lateralLoad * 0.35, 0, 1);
}

export function createCarController(model) {
  const modelRoot = model.scene;
  const root = new THREE.Group();
  root.name = 'RX8ControllerRoot';
  const visualRoot = new THREE.Group();
  visualRoot.name = 'RX8SuspensionVisualRoot';
  visualRoot.add(modelRoot);
  root.add(visualRoot);
  const smokeCount = 72;
  const smokePositions = new Float32Array(smokeCount * 3);
  const smokeAges = new Float32Array(smokeCount).fill(99);
  const smokeVelocities = Array.from({ length: smokeCount }, () => new THREE.Vector3());
  const smokeBases = [
    // Local positions are aligned with the visible rear bumper and rear axle.
    new THREE.Vector3(-55, 0, -205),
    new THREE.Vector3(55, 0, -205),
    new THREE.Vector3(-82, 4, -142),
    new THREE.Vector3(82, 4, -142),
  ];
  const smokeGeometry = new THREE.BufferGeometry();
  smokeGeometry.setAttribute('position', new THREE.BufferAttribute(smokePositions, 3));
  const smokeMaterial = new THREE.PointsMaterial({
    map: createSmokeTexture('rgba(240,245,248,0.72)', 'rgba(150,160,168,0.24)'),
    color: 0xe5edf2,
    size: 62,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    depthTest: false,
    sizeAttenuation: true,
  });
  const smokePoints = new THREE.Points(smokeGeometry, smokeMaterial);
  smokePoints.frustumCulled = false;
  smokePoints.renderOrder = 5;
  visualRoot.add(smokePoints);
  const wheelSmokeCount = 56;
  const wheelSmokePositions = new Float32Array(wheelSmokeCount * 3);
  const wheelSmokeAges = new Float32Array(wheelSmokeCount).fill(99);
  const wheelSmokeVelocities = Array.from({ length: wheelSmokeCount }, () => new THREE.Vector3());
  const wheelSmokeGeometry = new THREE.BufferGeometry();
  wheelSmokeGeometry.setAttribute('position', new THREE.BufferAttribute(wheelSmokePositions, 3));
  const wheelSmokeMaterial = new THREE.PointsMaterial({
    map: createSmokeTexture('rgba(70,70,68,0.78)', 'rgba(105,105,100,0.32)'),
    color: 0x77756f,
    size: 86,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    depthTest: false,
    sizeAttenuation: true,
  });
  const wheelSmokePoints = new THREE.Points(wheelSmokeGeometry, wheelSmokeMaterial);
  wheelSmokePoints.frustumCulled = false;
  wheelSmokePoints.renderOrder = 4;
  visualRoot.add(wheelSmokePoints);
  const bodyMeshes = meshesWithMaterial(modelRoot, ['body']);
  const bodyTargets = bodyMeshes.length
    ? bodyMeshes
    : [findObjects(modelRoot, NAMES.body)[0] ?? firstMaterialMesh(modelRoot)].filter(Boolean);
  const rims = meshesWithMaterial(modelRoot, ['metal', 'metal.001']);
  const wheels = Object.fromEntries(
    Object.entries(WHEEL_NAMES).map(([key, name]) => [key, modelRoot.getObjectByName(name)]),
  );
  // The source model's axle labels are reversed: the exported `rear` pivots
  // are physically at the front bumper. Keep the correction in one place.
  const steeringWheels = [wheels.rearLeftRoll, wheels.rearRightRoll].filter(Boolean);
  const rollingWheels = [
    wheels.frontLeftRoll,
    wheels.frontRightRoll,
    wheels.rearLeftRoll,
    wheels.rearRightRoll,
  ].filter(Boolean);
  const wheelNodes = [...new Set([...steeringWheels, ...rollingWheels])];
  const wheelBasePositions = new Map(
    wheelNodes.map((wheel) => [wheel, wheel.position.clone()]),
  );
  let speed = 0;
  let heading = 0;
  let steeringAngle = 0;
  let wheelRollAngle = 0;
  let previousSpeed = 0;
  let suspensionPitch = 0;
  let suspensionRoll = 0;
  let suspensionLift = 0;
  let lateralSpeed = 0;
  let yawRate = 0;
  let engineStoppedTime = 0;
  let engineRunning = false;
  let smokeSpawnAccumulator = 0;
  let wheelSmokeSpawnAccumulator = 0;
  let driftState = 0;
  let previousSteeringAngle = 0;
  let counterSteerTimer = 0;
  let collisionResolver = null;
  const suspensionQuaternion = new THREE.Quaternion();
  let gearIndex = 0;
  let gearCooldown = 0;

  modelRoot.traverse((object) => {
    object.visible = true;
    if (object.isMesh) {
      object.castShadow = true;
      object.receiveShadow = true;
      object.frustumCulled = true;
      object.renderOrder = 2;
    }
  });

  const setColor = (objects, color) => {
    objects.forEach((object) => {
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      materials.forEach((material) => {
        if (material?.color) material.color.setRGB(color.r, color.g, color.b);
      });
    });
  };

  return {
    root,
    setBodyColor(color) {
      setColor(bodyTargets, color);
    },
    setRimColor(color) {
      setColor(rims, color);
    },
    setScale(value) {
      root.scale.setScalar(value);
    },
    animateStyleWheels(delta) {
      wheelRollAngle += 0.42 * Math.min(Math.max(delta, 0), 0.05);
      const rollingQuaternion = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(1, 0, 0),
        wheelRollAngle,
      );
      rollingWheels.forEach((wheel) => {
        wheel.quaternion.copy(rollingQuaternion);
      });
    },
    setCollisionResolver(resolver) {
      collisionResolver = typeof resolver === 'function' ? resolver : null;
    },
    setHeading(value) {
      heading = Number.isFinite(value) ? value : 0;
    },
    reset() {
      root.position.set(0, 0, 0);
      root.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
      speed = 0;
      previousSpeed = 0;
      heading = 0;
      steeringAngle = 0;
      wheelRollAngle = 0;
      suspensionPitch = 0;
      suspensionRoll = 0;
      suspensionLift = 0;
      lateralSpeed = 0;
      yawRate = 0;
      engineStoppedTime = 0;
      engineRunning = false;
      smokeSpawnAccumulator = 0;
      wheelSmokeSpawnAccumulator = 0;
      driftState = 0;
      previousSteeringAngle = 0;
      counterSteerTimer = 0;
      gearIndex = 0;
      gearCooldown = 0;
      visualRoot.position.set(0, 0, 0);
      visualRoot.rotation.set(0, 0, 0);
      wheelBasePositions.forEach((position, wheel) => wheel.position.copy(position));
      smokeAges.fill(99);
      wheelSmokeAges.fill(99);
      smokeMaterial.opacity = 0;
      wheelSmokeMaterial.opacity = 0;
      rims.forEach((rim) => rim.rotation.set(0, 0, 0));
      rollingWheels.forEach((wheel) => wheel.rotation.set(0, 0, 0));
    },
    update({ delta, throttle, brake, steering }) {
      const safeDelta = Number.isFinite(delta) ? delta : 0.016;
      const wantsForward = throttle > 0;
      const wantsReverse = brake > 0;
      const reversingAllowed = speed <= 2;
      const maxForwardSpeed = 1120;
      const maxReverseSpeed = -240;
      if (wantsForward) {
        // Tuned to approximately 0–100 km/h in 5.5 s and 0–280 km/h in ~15 s.
        const gearAcceleration = [78, 74, 72, 70, 68][gearIndex];
        speed = moveTowards(speed, maxForwardSpeed, gearAcceleration * safeDelta);
      } else if (wantsReverse && reversingAllowed) {
        // Reverse uses a much softer throttle map than forward launch.
        speed = moveTowards(speed, maxReverseSpeed, (45 + brake * 100) * safeDelta);
      } else if (wantsReverse) {
        // S brakes first; reverse is only available after the car has stopped.
        speed = moveTowards(speed, 0, 240 * safeDelta);
      } else {
        // Rolling resistance: roughly 10–15 seconds from top speed to rest.
        const rollingResistance = 12 + Math.abs(speed) * 0.065;
        speed = moveTowards(speed, 0, rollingResistance * safeDelta);
      }
      const safeSteering = Number.isFinite(steering) ? steering : 0;
      steeringAngle = THREE.MathUtils.lerp(
        steeringAngle,
        safeSteering * 0.5,
        Math.min(safeDelta * 5.6, 1),
      );
      if (previousSteeringAngle * steeringAngle < -0.002) counterSteerTimer = 0.8;
      previousSteeringAngle = steeringAngle;
      counterSteerTimer = Math.max(0, counterSteerTimer - safeDelta);

      // Cornering drag increases with steering angle and current speed.
      const steeringLoad = Math.min(Math.abs(steeringAngle) / 0.5, 1);
      speed *= Math.max(0, 1 - steeringLoad * 0.12 * safeDelta);
      const acceleration = (speed - previousSpeed) / safeDelta;
      previousSpeed = speed;
      const speedAbs = Math.abs(speed);
      const speedRatio = THREE.MathUtils.clamp(speedAbs / 1120, 0, 1);
      const speedKmh = speedAbs * SPEED_TO_KMH;
      gearCooldown = Math.max(0, gearCooldown - safeDelta);
      let didShift = false;
      let rpm = 900;
      if (speedAbs > 1) {
        rpm = (speedKmh / 3.6 / WHEEL_CIRCUMFERENCE) * 60 * GEAR_RATIOS[gearIndex] * FINAL_DRIVE;
      }
      rpm += throttle * 350;
      if (gearCooldown === 0 && rpm > 7900 && gearIndex < GEAR_RATIOS.length - 1) {
        gearIndex += 1;
        gearCooldown = 0.35;
        didShift = true;
      } else if (gearCooldown === 0 && rpm < 3000 && gearIndex > 0 && !throttle) {
        gearIndex -= 1;
        gearCooldown = 0.35;
        didShift = true;
      }
      if (speedKmh >= MAX_SPEED_KMH) speed = Math.min(speed, MAX_SPEED_KMH / SPEED_TO_KMH);
      const direction = speed < -2 ? -1 : 1;
      const travelSpeed = Math.max(speedAbs, 8);
      const frontAxle = 95;
      const rearAxle = 95;
      const frontSlip = steeringAngle * direction - Math.atan2(
        lateralSpeed + yawRate * frontAxle,
        travelSpeed,
      );
      const rearSlip = -Math.atan2(lateralSpeed - yawRate * rearAxle, travelSpeed);
      const accelerationLoad = THREE.MathUtils.clamp(acceleration / 900, -1, 1);
      const throttlePower = throttle * throttle;
      // At low speed, a wide steering angle and a lot of throttle should make
      // the rear axle break away for donuts instead of waiting for road speed.
      const lowSpeedDrift = speed > 2
        ? THREE.MathUtils.clamp(1 - speedAbs / 300, 0, 1) * steeringLoad * throttlePower * 0.5
        : 0;
      const driftDemand = speed > 2 ? Math.max(
        THREE.MathUtils.clamp(
          steeringLoad * (throttlePower * 1.15 + Math.max(accelerationLoad, 0) * 0.8),
          0,
          1,
        ),
        lowSpeedDrift * 1.15,
      ) : 0;
      // Once the driver straightens the wheels or lifts the throttle, the
      // rear tires progressively regain grip instead of staying in a drift
      // state for several seconds.
      const recoveringGrip = steeringLoad < 0.18 || throttle <= 0;
      const driftStateRate = driftDemand > driftState
        ? 4.5
        : recoveringGrip
          ? 1.45
          : 0.28;
      driftState = THREE.MathUtils.lerp(driftState, driftDemand, Math.min(safeDelta * driftStateRate, 1));
      const breakaway = THREE.MathUtils.clamp((driftState - 0.35) * 2.2, 0, 1);
      const frontGrip = THREE.MathUtils.clamp(
        (1.05 - speedRatio * 0.22 - Math.max(-accelerationLoad, 0) * 0.12) * 1.33,
        0.75,
        1.35,
      );
      const rearGrip = THREE.MathUtils.clamp(
        1.0 - throttle * 0.78 - Math.max(accelerationLoad, 0) * 0.55 - speedRatio * 0.18 - driftState * 0.28 - breakaway * 0.42 - lowSpeedDrift * 0.5,
        0.06,
        1,
      );
      const motionFactor = THREE.MathUtils.clamp(speedAbs / 80, 0, 1);
      // Steering must affect the drift angle itself, not only choose its
      // direction. Front tires get the stronger response; the rear axle is
      // allowed to keep sliding once it has broken traction.
      const frontForce = THREE.MathUtils.clamp(frontSlip * 7.5, -frontGrip, frontGrip) * motionFactor;
      const rearForce = THREE.MathUtils.clamp(rearSlip * 4.2, -rearGrip, rearGrip) * motionFactor;
      const reverseFactor = speed < -2 ? 0.15 : 1;
      const currentDrift = THREE.MathUtils.clamp(
        (0.25 + speedRatio * 0.75) * steeringLoad * (throttlePower * 1.1 + Math.max(accelerationLoad, 0) * 0.9),
        0,
        1,
      ) * reverseFactor + lowSpeedDrift * 0.175;
      const driftFactor = Math.max(currentDrift, driftState * 0.75) * (0.65 + driftState * 0.55 + breakaway * 0.45);
      // During a counter-steer the rear of the car still has momentum. Letting
      // the tires instantly cancel all lateral velocity makes the drift snap
      // straight instead of carrying through the transition.
      const lateralForceScale = counterSteerTimer > 0
        ? 0.18
        : driftFactor > 0.12
          ? 0.58
          : 1;
      const lateralAcceleration = (frontForce + rearForce) * 130 * lateralForceScale;
      const neutralSteering = 1 - steeringLoad;
      const throttleLift = throttle > 0 ? 0 : 1;
      const driftDamping = driftFactor > 0.12
        ? 0.035 + speedRatio * 0.1 + neutralSteering * (0.75 + throttleLift * 0.45)
        : 0.85 + speedRatio * 0.55;
      lateralSpeed += (lateralAcceleration - lateralSpeed * driftDamping) * safeDelta;
      // This is the breakaway assist, not the actual vehicle velocity. It must
      // stop adding sideways motion when the wheels are straight or the driver
      // releases the throttle, otherwise the car turns away from its path.
      const driftInput = steeringLoad * (throttlePower * 0.85 + speedRatio * 0.15);
      if (driftFactor > 0.02 && driftInput > 0.025) {
        const driftSteerFactor = 0.35 + steeringLoad * 0.9;
        // At low speed, steering should build yaw more than lateral travel.
        const lateralAssistScale = THREE.MathUtils.clamp(speedAbs / 360, 0.18, 1);
        lateralSpeed += Math.sign(steeringAngle || yawRate || 1)
          * driftFactor * 520 * driftSteerFactor * driftInput * lateralAssistScale * safeDelta;
      }
      const lowSpeedGripBias = THREE.MathUtils.clamp(speedAbs / 360, 0, 1);
      const lateralLimit = speedAbs * (speed < -2
        ? 0.12
        : 0.12 + lowSpeedGripBias * (0.1 + driftFactor * 0.32))
        + lowSpeedDrift * 12;
      lateralSpeed = THREE.MathUtils.clamp(lateralSpeed, -lateralLimit, lateralLimit);
      const desiredYawRate = (speed / 190) * Math.tan(steeringAngle);
      const yawAcceleration = (frontForce * frontAxle - rearForce * rearAxle) * 0.045
        + steeringAngle * speedRatio * (2.2 + driftFactor * 4.8);
      yawRate += yawAcceleration * safeDelta;
      const yawRecovery = counterSteerTimer > 0
        ? 0.78
        : driftFactor > 0.12
          ? 0.018 + neutralSteering * (0.82 + throttleLift * 0.35)
          : throttle > 0 && steeringLoad > 0.1
            ? 0.12
            : 0.5;
      yawRate += (desiredYawRate - yawRate) * (yawRecovery + rearGrip * 0.12) * safeDelta;
      if (Math.abs(steeringAngle) > 0.04 && yawRate * steeringAngle < 0) {
        yawRate = THREE.MathUtils.lerp(yawRate, desiredYawRate, Math.min(safeDelta * 1.6, 1));
      }
      if (Math.abs(rearSlip) > 0.28 && speedAbs > 180) {
        yawRate += Math.sign(rearSlip) * speedRatio * (1.8 + driftFactor * 2.4) * safeDelta;
      }
      if (driftFactor > 0.08 && speed > 2) {
        // Rear axle breakaway produces a yaw moment, not only a lateral slide.
        yawRate += steeringAngle * driftFactor * (8 + speedRatio * 4) * safeDelta;
      }
      const launchSpin = THREE.MathUtils.clamp(1 - speedAbs / 360, 0, 1)
        * steeringLoad
        * throttlePower
        * (0.175 + lowSpeedDrift * 0.325);
      if (launchSpin > 0.05) {
        yawRate += Math.sign(steeringAngle || 1) * launchSpin * (13 + lowSpeedDrift * 7) * safeDelta;
      }
      if (lowSpeedDrift > 0.02) {
        yawRate += Math.sign(steeringAngle || 1) * lowSpeedDrift * 4.5 * safeDelta;
      }
      yawRate = THREE.MathUtils.clamp(yawRate, -10, 10);
      heading += yawRate * safeDelta;
      const pitchTarget = THREE.MathUtils.clamp(-acceleration * 0.00008, -0.08, 0.08);
      const lateralLoad = THREE.MathUtils.clamp(Math.abs(lateralSpeed) / Math.max(speedAbs, 1), 0, 1);
      const rollTarget = THREE.MathUtils.clamp(
        -steeringAngle * Math.min(Math.abs(speed) / 1120, 1) * 0.112
          - Math.sign(steeringAngle || lateralSpeed || 1) * (driftState * 0.067 + lateralLoad * 0.056),
        -0.09,
        0.09,
      );
      const liftTarget = THREE.MathUtils.clamp(-Math.abs(acceleration) * 0.004, -4, 0);
      suspensionPitch = THREE.MathUtils.lerp(suspensionPitch, pitchTarget, Math.min(safeDelta * 7, 1));
      suspensionRoll = THREE.MathUtils.lerp(suspensionRoll, rollTarget, Math.min(safeDelta * 7, 1));
      suspensionLift = THREE.MathUtils.lerp(suspensionLift, liftTarget, Math.min(safeDelta * 8, 1));
      visualRoot.rotation.x = suspensionPitch;
      visualRoot.rotation.z = suspensionRoll;
      visualRoot.position.y = suspensionLift;
      suspensionQuaternion.setFromEuler(visualRoot.rotation);
      const inverseSuspension = suspensionQuaternion.clone().invert();
      wheelBasePositions.forEach((basePosition, wheel) => {
        wheel.position.copy(basePosition).sub(visualRoot.position).applyQuaternion(inverseSuspension);
      });

      const vehicleQuaternion = new THREE.Quaternion().setFromAxisAngle(
        new THREE.Vector3(0, 1, 0),
        Math.PI - heading,
      );
      root.quaternion.copy(vehicleQuaternion);
      const forward = new THREE.Vector3(0, 0, 1).applyQuaternion(vehicleQuaternion);
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(vehicleQuaternion);
      const worldVelocity = forward.clone().multiplyScalar(speed).add(right.clone().multiplyScalar(lateralSpeed));
      const nextPosition = root.position.clone().addScaledVector(worldVelocity, WORLD_SPEED_FACTOR * safeDelta);
      const trackCollision = collisionResolver?.({
        position: nextPosition,
        velocity: worldVelocity,
        radius: 210,
      });
      if (trackCollision?.position) nextPosition.copy(trackCollision.position);
      if (trackCollision?.velocity) worldVelocity.copy(trackCollision.velocity);
      if (trackCollision?.normal && Math.abs(steeringAngle) > 0.04 && speedAbs > 2) {
        const inward = trackCollision.normal.clone().multiplyScalar(-1);
        const steeringTowardTrack = right.dot(inward) * steeringAngle;
        if (steeringTowardTrack > 0) {
          worldVelocity.addScaledVector(inward, speedAbs * steeringLoad * 0.22);
        }
      }
      const clampedX = THREE.MathUtils.clamp(nextPosition.x, -DRIVE_CAR_LIMIT, DRIVE_CAR_LIMIT);
      const clampedZ = THREE.MathUtils.clamp(nextPosition.z, -DRIVE_CAR_LIMIT, DRIVE_CAR_LIMIT);
      const boundaryHit = Boolean(trackCollision?.hit) || clampedX !== nextPosition.x || clampedZ !== nextPosition.z;
      if (clampedX !== nextPosition.x) worldVelocity.x = 0;
      if (clampedZ !== nextPosition.z) worldVelocity.z = 0;
      // Keep the road height returned by the track resolver. Leaving the old
      // Y value here made the car sink whenever the road climbed or descended.
      root.position.set(clampedX, nextPosition.y, clampedZ);
      if (boundaryHit) {
        speed = worldVelocity.dot(forward);
        lateralSpeed = worldVelocity.dot(right);
        if (trackCollision?.hit) {
          // Keep steering authority while sliding along a guardrail. Only
          // the velocity into the rail should be removed.
          yawRate *= 0.92;
          driftState *= 0.82;
        } else {
          yawRate *= 0.35;
          driftState *= 0.35;
        }
      }
      steeringWheels.forEach((wheel) => {
        const steeringQuaternion = new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(0, 1, 0),
          -steeringAngle,
        );
        const rollingQuaternion = new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(1, 0, 0),
          wheelRollAngle,
        );
        wheel.quaternion.copy(suspensionQuaternion).invert().multiply(steeringQuaternion).multiply(rollingQuaternion);
      });
      const wheelRadius = 34;
      wheelRollAngle += (speed / wheelRadius) * safeDelta;
      rollingWheels.forEach((wheel) => {
        if (!steeringWheels.includes(wheel)) {
          wheel.quaternion
            .copy(suspensionQuaternion)
            .invert()
            .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), wheelRollAngle));
        }
      });
      if (speedAbs > 2 || throttle > 0) {
        engineRunning = true;
        engineStoppedTime = 0;
      } else if (engineRunning) {
        engineStoppedTime += safeDelta;
        if (engineStoppedTime > 5) engineRunning = false;
      }
      const exhaustSmoke = engineRunning
        ? THREE.MathUtils.clamp(0.12 + throttle * 0.9 + Math.abs(acceleration) / 900, 0, 1)
        : 0;
      const visibleDriftAmount = telemetryDriftAmount(driftState, breakaway, lateralLoad);
      // Wheel smoke belongs to the slide itself. Acceleration alone must not
      // leave smoke behind after the car has found grip again.
      const wheelSmoke = speedAbs > 8
        ? THREE.MathUtils.clamp((visibleDriftAmount - 0.18) * 1.7, 0, 1)
        : 0;
      smokeSpawnAccumulator += exhaustSmoke * 75 * safeDelta;
      for (let index = 0; index < smokeCount; index += 1) {
        smokeAges[index] += safeDelta;
        if (smokeAges[index] > 1.25 && smokeSpawnAccumulator >= 1) {
          const base = smokeBases[index % 2];
          smokePositions[index * 3] = base.x + (Math.random() - 0.5) * 8;
          smokePositions[index * 3 + 1] = base.y + (Math.random() - 0.5) * 3;
          smokePositions[index * 3 + 2] = base.z + (Math.random() - 0.5) * 5;
          smokeVelocities[index].set((Math.random() - 0.5) * 5, 8 + Math.random() * 10, -4 - Math.random() * 5);
          smokeAges[index] = 0;
          smokeSpawnAccumulator -= 1;
        }
        if (smokeAges[index] < 1.25) {
          smokePositions[index * 3] += smokeVelocities[index].x * safeDelta;
          smokePositions[index * 3 + 1] += smokeVelocities[index].y * safeDelta;
          smokePositions[index * 3 + 2] += smokeVelocities[index].z * safeDelta;
          smokeVelocities[index].y += 5 * safeDelta;
        }
      }
      smokeGeometry.attributes.position.needsUpdate = true;
      smokeMaterial.opacity = exhaustSmoke * 0.78;
      wheelSmokeSpawnAccumulator += wheelSmoke * 105 * safeDelta;
      for (let index = 0; index < wheelSmokeCount; index += 1) {
        wheelSmokeAges[index] += safeDelta;
        if (wheelSmokeAges[index] > 1.05 && wheelSmokeSpawnAccumulator >= 1) {
          const base = smokeBases[2 + (index % 2)];
          wheelSmokePositions[index * 3] = base.x + (Math.random() - 0.5) * 14;
          wheelSmokePositions[index * 3 + 1] = base.y + (Math.random() - 0.5) * 4;
          wheelSmokePositions[index * 3 + 2] = base.z + (Math.random() - 0.5) * 10;
          wheelSmokeVelocities[index].set((Math.random() - 0.5) * 16, 5 + Math.random() * 8, -2 - Math.random() * 8);
          wheelSmokeAges[index] = 0;
          wheelSmokeSpawnAccumulator -= 1;
        }
        if (wheelSmokeAges[index] < 1.05) {
          wheelSmokePositions[index * 3] += wheelSmokeVelocities[index].x * safeDelta;
          wheelSmokePositions[index * 3 + 1] += wheelSmokeVelocities[index].y * safeDelta;
          wheelSmokePositions[index * 3 + 2] += wheelSmokeVelocities[index].z * safeDelta;
          wheelSmokeVelocities[index].y += 7 * safeDelta;
        }
      }
      wheelSmokeGeometry.attributes.position.needsUpdate = true;
      wheelSmokeMaterial.opacity = wheelSmoke * 0.62;
      return {
        speed,
        speedKmh: speedAbs * SPEED_TO_KMH,
        steeringAngle,
        heading,
        lateralSpeed,
        yawRate,
        frontSlip,
        rearSlip,
        boundaryHit,
        groundY: nextPosition.y,
        collisionDistance: trackCollision?.distance ?? null,
        collisionLimit: trackCollision?.limit ?? null,
        collisionType: trackCollision?.hit ? 'track' : (clampedX !== nextPosition.x || clampedZ !== nextPosition.z ? 'world-limit' : null),
        engineRunning,
        driftAmount: THREE.MathUtils.clamp(driftState * 0.7 + breakaway * 0.5 + lateralLoad * 0.35, 0, 1),
        gear: speed < -2 ? 'R' : gearIndex + 1,
        rpm,
        gearChanged: didShift,
      };
    },
  };
}
