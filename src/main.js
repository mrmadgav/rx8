import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import GUI from 'three/addons/libs/lil-gui.module.min.js';
import { createCarController } from './car.js';
import { createControls } from './controls.js';
import { createEngineAudio } from './audio.js';
import { createUI } from './ui.js';
import './style.css';

const ASSET_BASE = import.meta.env.BASE_URL;
const MODEL_URL = `${ASSET_BASE}mazda_rx8/rx8_simulator.gltf`;
const ui = createUI();
const controls = createControls();
const engineAudio = createEngineAudio();
const clock = new THREE.Clock();
const scene = new THREE.Scene();
scene.background = null;
const container = document.querySelector('.scene');
const getViewportSize = () => ({
  width: Math.max(1, container.clientWidth || window.innerWidth),
  height: Math.max(1, container.clientHeight || window.innerHeight),
});
const initialViewport = getViewportSize();
const camera = new THREE.PerspectiveCamera(
  40,
  initialViewport.width / initialViewport.height,
  0.1,
  200000,
);
camera.position.set(0, 50, 600);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
// The RX-8 asset is high-poly; keeping the render buffer below 2x DPR avoids
// periodic browser stalls on high-resolution displays.
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(initialViewport.width, initialViewport.height, false);
renderer.setClearColor(0x000000, 0);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
container.appendChild(renderer.domElement);

scene.add(new THREE.AmbientLight(0x808080, 3));
scene.add(new THREE.HemisphereLight(0xffffff, 0x303040, 2));
const keyLight = new THREE.DirectionalLight(0xffffff, 3);
keyLight.position.set(50, 80, 100);
keyLight.castShadow = true;
scene.add(keyLight);

const podium = new THREE.Mesh(
  new THREE.CylinderGeometry(180, 220, 18, 64),
  new THREE.MeshStandardMaterial({
    color: 0x252525,
    metalness: 0.55,
    roughness: 0.3,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  }),
);
podium.position.y = -35;
podium.receiveShadow = true;
scene.add(podium);

const styleCameraTarget = new THREE.Vector3(0, 0, 0);
camera.lookAt(styleCameraTarget);

const settings = {
  scale: 0.69,
  bodyRed: 0.065,
  bodyGreen: 0.125,
  bodyBlue: 0.175,
  rimsRed: 0,
  rimsGreen: 0,
  rimsBlue: 0,
};
const gui = new GUI({ title: 'RX-8 settings' });
const bodyFolder = gui.addFolder('Body color');
['bodyRed', 'bodyGreen', 'bodyBlue'].forEach((key) => bodyFolder.add(settings, key, 0, 1, 0.005));
const rimsFolder = gui.addFolder('Rims color');
['rimsRed', 'rimsGreen', 'rimsBlue'].forEach((key) => rimsFolder.add(settings, key, 0, 1, 0.005));

let car;
let driveMode = false;
let driveFloor;
let driveBoundary;
let driveTrack;
let driveTrackSamples = [];
let driveCarGroundOffset = 5;
let driveEnvironmentCreated = false;
const DRIVE_LIMIT = 4500;
// The imported RX-8 is roughly 400 world units wide at the current scale.
// Leave enough usable lane for a controlled slide.
const TRACK_ROAD_HALF_WIDTH = 520;
const TRACK_BARRIER_OFFSET = 680;
const TRACK_TERRAIN_Y_OFFSET = -30;
const TRACK_SAMPLE_COUNT = 240;
const STYLE_CAR_Y = -110;
const STYLE_CAR_YAW = Math.PI + THREE.MathUtils.degToRad(18);
const driveCameraTarget = new THREE.Vector3();
const driveCameraOffset = new THREE.Vector3();
const chaseCameraPosition = new THREE.Vector3();
const chaseCameraLookAt = new THREE.Vector3();
const chaseCameraLocalOffset = new THREE.Vector3();
const chaseLookAtLocalOffset = new THREE.Vector3();
let frontCameraView = false;
let cameraZoom = 1;
const drawingBufferSize = new THREE.Vector2();
let renderErrorReported = false;
let frameErrorReported = false;

function placeCarForStyle() {
  car.reset();
  car.root.position.y = STYLE_CAR_Y;
  car.root.rotation.y = STYLE_CAR_YAW;
}

function placeCarForDrive() {
  car.reset();
  car.setScale(settings.scale);
  // The track's first segment runs toward +Z; the model reset orientation
  // points toward -Z, so start the driving heading with a half-turn.
  car.setHeading(Math.PI);
  car.root.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(car.root);
  car.root.position.y += -bounds.min.y + 2;
  // Keep a small visual clearance for the suspension and the rotated body.
  driveCarGroundOffset = car.root.position.y + 18;
  bounds.setFromObject(car.root);
  bounds.getCenter(driveCameraTarget);
  driveCameraOffset.copy(driveCameraTarget).sub(car.root.position);
}

function createDriveEnvironment() {
  const trackPoints = [
    new THREE.Vector3(0, 0, -2400),
    new THREE.Vector3(0, 0, -1200),
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 0, 1200),
    new THREE.Vector3(600, 35, 2200),
    new THREE.Vector3(1800, 75, 2700),
    new THREE.Vector3(3200, 35, 2200),
    new THREE.Vector3(4200, 0, 900),
    new THREE.Vector3(4200, -15, -1000),
    new THREE.Vector3(3100, 25, -2200),
    new THREE.Vector3(1600, 55, -2700),
    new THREE.Vector3(600, 20, -2500),
  ];
  const centerline = new THREE.CatmullRomCurve3(trackPoints, true, 'centripetal');
  driveTrackSamples = centerline.getPoints(TRACK_SAMPLE_COUNT);
  const texture = new THREE.TextureLoader().load(`${ASSET_BASE}env_textures/road.jpg`);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1, 1);
  driveFloor = new THREE.Mesh(
    new THREE.PlaneGeometry(DRIVE_LIMIT * 2.4, DRIVE_LIMIT * 2.4),
    new THREE.MeshStandardMaterial({ color: 0x31452f, roughness: 1 }),
  );
  driveFloor.rotation.x = Math.PI / 2;
  driveFloor.position.y = -0.5;
  driveFloor.receiveShadow = true;
  scene.add(driveFloor);
  driveTrack = createProceduralTrack(texture);
  scene.add(driveTrack);
  driveBoundary = createTrackBoundary();
  scene.add(driveBoundary);
  car?.setCollisionResolver(resolveTrackCollision);

  scene.background = new THREE.Color(0x151515);
  new THREE.CubeTextureLoader().load(
    [
      `${ASSET_BASE}env_textures/webGLpan/posx.png`,
      `${ASSET_BASE}env_textures/webGLpan/negx.png`,
      `${ASSET_BASE}env_textures/webGLpan/posy.png`,
      `${ASSET_BASE}env_textures/webGLpan/negy.png`,
      `${ASSET_BASE}env_textures/webGLpan/posz.png`,
      `${ASSET_BASE}env_textures/webGLpan/negz.png`,
    ],
    (skybox) => {
      scene.background = skybox;
    },
    undefined,
    () => {
      scene.background = new THREE.Color(0x151515);
    },
  );
  driveEnvironmentCreated = true;
}

function createRibbon(halfWidth, material, yOffset = 0) {
  const positions = [];
  const uvs = [];
  const indices = [];
  const points = driveTrackSamples;
  points.forEach((point, index) => {
    const previous = points[(index - 1 + points.length) % points.length];
    const next = points[(index + 1) % points.length];
    const tangent = next.clone().sub(previous).setY(0).normalize();
    const side = new THREE.Vector3(-tangent.z, 0, tangent.x).multiplyScalar(halfWidth);
    positions.push(point.x - side.x, point.y + yOffset, point.z - side.z);
    positions.push(point.x + side.x, point.y + yOffset, point.z + side.z);
    const along = index / points.length;
    uvs.push(0, along * 6, 1, along * 6);
  });
  for (let index = 0; index < points.length; index += 1) {
    const next = (index + 1) % points.length;
    const left = index * 2;
    const right = left + 1;
    const nextLeft = next * 2;
    const nextRight = nextLeft + 1;
    indices.push(left, nextLeft, right, right, nextLeft, nextRight);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}

function createRibbonBand(innerWidth, outerWidth, material, yOffset = 0) {
  const positions = [];
  const uvs = [];
  const indices = [];
  const points = driveTrackSamples;
  points.forEach((point, index) => {
    const previous = points[(index - 1 + points.length) % points.length];
    const next = points[(index + 1) % points.length];
    const tangent = next.clone().sub(previous).setY(0).normalize();
    const side = new THREE.Vector3(-tangent.z, 0, tangent.x);
    positions.push(
      point.x - side.x * outerWidth,
      point.y + yOffset,
      point.z - side.z * outerWidth,
      point.x - side.x * innerWidth,
      point.y + yOffset,
      point.z - side.z * innerWidth,
      point.x + side.x * innerWidth,
      point.y + yOffset,
      point.z + side.z * innerWidth,
      point.x + side.x * outerWidth,
      point.y + yOffset,
      point.z + side.z * outerWidth,
    );
    const along = index / points.length;
    uvs.push(0, along * 6, 0.33, along * 6, 0.66, along * 6, 1, along * 6);
  });
  for (let index = 0; index < points.length; index += 1) {
    const next = (index + 1) % points.length;
    const current = index * 4;
    const following = next * 4;
    indices.push(
      current, following, current + 1,
      current + 1, following, following + 1,
      current + 2, following + 2, current + 3,
      current + 3, following + 2, following + 3,
    );
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}

function createProceduralTrack(roadTexture) {
  const group = new THREE.Group();
  group.name = 'NurburgringPrototypeSector';
  group.add(createRibbon(
    TRACK_BARRIER_OFFSET + 1200,
    new THREE.MeshStandardMaterial({ color: 0x3d5637, roughness: 1, side: THREE.DoubleSide }),
    TRACK_TERRAIN_Y_OFFSET,
  ));
  group.add(createRibbon(
    TRACK_ROAD_HALF_WIDTH + 45,
    new THREE.MeshStandardMaterial({ color: 0x725d43, roughness: 1, side: THREE.DoubleSide }),
    -20,
  ));
  group.add(createRibbon(
    TRACK_ROAD_HALF_WIDTH,
    new THREE.MeshStandardMaterial({
      map: roadTexture,
      color: 0x8a8a8a,
      roughness: 0.92,
      side: THREE.DoubleSide,
    }),
  ));
  group.add(createRibbonBand(
    TRACK_ROAD_HALF_WIDTH + 4,
    TRACK_ROAD_HALF_WIDTH + 34,
    new THREE.MeshStandardMaterial({ color: 0xc8352e, roughness: 0.75, side: THREE.DoubleSide }),
    2,
  ));
  const innerGrassIsland = new THREE.Mesh(
    new THREE.CylinderGeometry(2800, 2800, 28, 64),
    new THREE.MeshStandardMaterial({ color: 0x3e6339, roughness: 1 }),
  );
  innerGrassIsland.position.set(1900, -42, 0);
  innerGrassIsland.receiveShadow = true;
  group.add(innerGrassIsland);
  group.add(createTrackDecorations());
  return group;
}

function createSceneryTexture(type, baseColor, accentColor) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  context.fillStyle = baseColor;
  context.fillRect(0, 0, 128, 128);
  context.strokeStyle = accentColor;
  context.lineWidth = type === 'bark' ? 5 : 2;
  if (type === 'grass') {
    for (let index = 0; index < 90; index += 1) {
      const x = (index * 47) % 128;
      const y = (index * 71) % 128;
      context.beginPath();
      context.moveTo(x, y);
      context.lineTo(x + ((index % 3) - 1) * 3, y - 8 - (index % 5) * 3);
      context.stroke();
    }
  } else if (type === 'house') {
    context.fillStyle = 'rgba(18, 25, 31, 0.72)';
    for (let y = 22; y < 116; y += 34) {
      for (let x = 12; x < 128; x += 42) {
        context.fillRect(x, y, 18, 23);
        context.strokeStyle = 'rgba(180, 205, 214, 0.55)';
        context.lineWidth = 2;
        context.strokeRect(x, y, 18, 23);
      }
    }
    context.strokeStyle = accentColor;
    context.lineWidth = 2;
    for (let y = 10; y < 128; y += 20) {
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(128, y);
      context.stroke();
      for (let x = ((y / 20) % 2) * 16; x < 128; x += 32) {
        context.beginPath();
        context.moveTo(x, y);
        context.lineTo(x, y + 20);
        context.stroke();
      }
    }
  } else if (type === 'roof') {
    for (let x = -128; x < 256; x += 18) {
      context.beginPath();
      context.moveTo(x, 0);
      context.lineTo(x + 128, 128);
      context.stroke();
    }
  } else {
    for (let x = 8; x < 128; x += 18) {
      context.beginPath();
      context.moveTo(x, 0);
      context.lineTo(x - 4, 128);
      context.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2, 2);
  return texture;
}

function createTrackDecorations() {
  const group = new THREE.Group();
  group.name = 'TrackScenery';
  const trunkGeometry = new THREE.CylinderGeometry(16, 24, 190, 8);
  const crownGeometry = new THREE.IcosahedronGeometry(105, 2);
  const crownTopGeometry = new THREE.IcosahedronGeometry(72, 2);
  const crownAccentGeometry = new THREE.IcosahedronGeometry(48, 1);
  const branchGeometry = new THREE.CylinderGeometry(7, 10, 95, 6);
  const trunkMaterial = new THREE.MeshStandardMaterial({ map: createSceneryTexture('bark', '#4b2d1d', '#6e4527'), roughness: 1 });
  const crownMaterial = new THREE.MeshStandardMaterial({ map: createSceneryTexture('grass', '#234b2c', '#397342'), roughness: 1 });
  const grassMaterial = new THREE.MeshStandardMaterial({ map: createSceneryTexture('grass', '#416536', '#6f9b4d'), roughness: 1 });
  const grassGeometry = new THREE.ConeGeometry(12, 48, 4);
  const buildingMaterials = [
    new THREE.MeshStandardMaterial({ map: createSceneryTexture('house', '#8a7865', '#b39b80'), roughness: 0.9 }),
    new THREE.MeshStandardMaterial({ map: createSceneryTexture('house', '#596b78', '#8297a1'), roughness: 0.85 }),
    new THREE.MeshStandardMaterial({ map: createSceneryTexture('house', '#9b614e', '#c88767'), roughness: 0.9 }),
  ];
  const roofMaterials = [
    new THREE.MeshStandardMaterial({ map: createSceneryTexture('roof', '#343238', '#5a5660'), roughness: 0.9 }),
    new THREE.MeshStandardMaterial({ map: createSceneryTexture('roof', '#6d3f32', '#93513e'), roughness: 0.9 }),
    new THREE.MeshStandardMaterial({ map: createSceneryTexture('roof', '#242d35', '#414d58'), roughness: 0.9 }),
  ];
  const windowMaterial = new THREE.MeshStandardMaterial({
    color: 0x9ad3e8,
    emissive: 0x315d72,
    emissiveIntensity: 0.65,
    roughness: 0.25,
  });
  const doorMaterial = new THREE.MeshStandardMaterial({ color: 0x352d29, roughness: 0.85 });
  const windowGeometry = new THREE.BoxGeometry(28, 42, 6);
  const doorGeometry = new THREE.BoxGeometry(38, 78, 7);
  for (let index = 12; index < driveTrackSamples.length; index += 16) {
    const point = driveTrackSamples[index];
    const terrainY = point.y + TRACK_TERRAIN_Y_OFFSET;
    const previous = driveTrackSamples[(index - 1 + driveTrackSamples.length) % driveTrackSamples.length];
    const next = driveTrackSamples[(index + 1) % driveTrackSamples.length];
    const tangent = next.clone().sub(previous).setY(0).normalize();
    const side = new THREE.Vector3(-tangent.z, 0, tangent.x);
    const sign = index % 32 === 12 ? -1 : 1;
    const offset = 1050 + (index % 3) * 150;
    const base = point.clone().addScaledVector(side, sign * offset);
    if (index % 32 === 12) {
      const trunk = new THREE.Mesh(trunkGeometry, trunkMaterial);
      trunk.position.copy(base).setY(terrainY + 95);
      const crown = new THREE.Mesh(crownGeometry, crownMaterial);
      crown.position.copy(base).setY(terrainY + 245);
      const crownTop = new THREE.Mesh(crownTopGeometry, crownMaterial);
      crownTop.position.copy(base).setY(terrainY + 390);
      const crownAccent = new THREE.Mesh(crownAccentGeometry, crownMaterial);
      crownAccent.position.copy(base).addScaledVector(tangent, -28).setY(terrainY + 478);
      const branch = new THREE.Mesh(branchGeometry, trunkMaterial);
      branch.position.copy(base).addScaledVector(tangent, 42).setY(terrainY + 145);
      branch.rotation.z = Math.PI / 2.8;
      trunk.castShadow = crown.castShadow = crownTop.castShadow = crownAccent.castShadow = branch.castShadow = true;
      group.add(trunk, crown, crownTop, crownAccent, branch);
    } else {
      const variant = Math.floor(index / 16) % 3;
      const dimensions = variant === 0
        ? [360, 250, 300]
        : variant === 1
          ? [260, 360, 260]
          : [420, 190, 240];
      const building = new THREE.Mesh(new THREE.BoxGeometry(...dimensions), buildingMaterials[variant]);
      building.position.copy(base).setY(terrainY + dimensions[1] / 2);
      building.rotation.y = (variant - 1) * 0.18;
      const roof = new THREE.Mesh(
        variant === 2 ? new THREE.BoxGeometry(dimensions[0] + 35, 36, dimensions[2] + 35) : new THREE.ConeGeometry(Math.max(dimensions[0], dimensions[2]) * 0.72, 130, 4),
        roofMaterials[variant],
      );
      roof.position.copy(base).setY(terrainY + dimensions[1] + (variant === 2 ? 18 : 65));
      roof.rotation.y = Math.PI / 4;
      const door = new THREE.Mesh(doorGeometry, doorMaterial);
      door.position.copy(base).addScaledVector(tangent, dimensions[2] * 0.51).setY(terrainY + 39);
      const windowLeft = new THREE.Mesh(windowGeometry, windowMaterial);
      const windowRight = new THREE.Mesh(windowGeometry, windowMaterial);
      windowLeft.position.copy(base).addScaledVector(tangent, dimensions[2] * 0.51).addScaledVector(side, -55).setY(terrainY + dimensions[1] * 0.58);
      windowRight.position.copy(base).addScaledVector(tangent, dimensions[2] * 0.51).addScaledVector(side, 55).setY(terrainY + dimensions[1] * 0.58);
      const sideWindowLeft = new THREE.Mesh(windowGeometry, windowMaterial);
      const sideWindowRight = new THREE.Mesh(windowGeometry, windowMaterial);
      sideWindowLeft.position.copy(base).addScaledVector(side, dimensions[0] * 0.51).addScaledVector(tangent, -55).setY(terrainY + dimensions[1] * 0.58);
      sideWindowRight.position.copy(base).addScaledVector(side, dimensions[0] * 0.51).addScaledVector(tangent, 55).setY(terrainY + dimensions[1] * 0.58);
      sideWindowLeft.rotation.y = Math.PI / 2;
      sideWindowRight.rotation.y = Math.PI / 2;
      const rooftopUnit = new THREE.Mesh(
        new THREE.BoxGeometry(Math.min(dimensions[0] * 0.34, 120), 34, Math.min(dimensions[2] * 0.3, 100)),
        new THREE.MeshStandardMaterial({ color: 0x3f4549, roughness: 0.7, metalness: 0.35 }),
      );
      rooftopUnit.position.copy(base).addScaledVector(tangent, -dimensions[2] * 0.12).setY(terrainY + dimensions[1] + 32);
      rooftopUnit.rotation.y = building.rotation.y;
      building.castShadow = roof.castShadow = door.castShadow = windowLeft.castShadow = windowRight.castShadow = true;
      sideWindowLeft.castShadow = sideWindowRight.castShadow = rooftopUnit.castShadow = true;
      group.add(building, roof, door, windowLeft, windowRight, sideWindowLeft, sideWindowRight, rooftopUnit);
    }
  }
  // Low-poly grass tufts fill the inner island and the strip behind the rails.
  for (let index = 0; index < driveTrackSamples.length; index += 5) {
    const point = driveTrackSamples[index];
    const terrainY = point.y + TRACK_TERRAIN_Y_OFFSET;
    const previous = driveTrackSamples[(index - 1 + driveTrackSamples.length) % driveTrackSamples.length];
    const next = driveTrackSamples[(index + 1) % driveTrackSamples.length];
    const tangent = next.clone().sub(previous).setY(0).normalize();
    const side = new THREE.Vector3(-tangent.z, 0, tangent.x);
    for (const sign of [-1, 1]) {
      const tuft = new THREE.Mesh(grassGeometry, grassMaterial);
      tuft.position.copy(point).addScaledVector(side, sign * (760 + (index % 4) * 35));
      tuft.position.y = terrainY + 24;
      tuft.scale.set(0.7 + (index % 3) * 0.18, 0.8 + (index % 4) * 0.12, 0.7 + (index % 2) * 0.2);
      tuft.rotation.y = index * 0.37;
      group.add(tuft);
    }
  }
  return group;
}

function createTrackBoundary() {
  const group = new THREE.Group();
  group.name = 'NurburgringPrototypeBarriers';
  const barrierMaterial = new THREE.MeshStandardMaterial({ color: 0xc4c8c7, metalness: 0.55, roughness: 0.4 });
  const curbMaterial = new THREE.MeshStandardMaterial({ color: 0xc8352e, roughness: 0.7 });
  const barrierGeometry = new THREE.BoxGeometry(20, 31, 112);
  const curbGeometry = new THREE.BoxGeometry(38, 8, 150);
  for (let index = 0; index < driveTrackSamples.length; index += 3) {
    const point = driveTrackSamples[index];
    const previous = driveTrackSamples[(index - 1 + driveTrackSamples.length) % driveTrackSamples.length];
    const next = driveTrackSamples[(index + 1) % driveTrackSamples.length];
    const tangent = next.clone().sub(previous).setY(0).normalize();
    const side = new THREE.Vector3(-tangent.z, 0, tangent.x);
    for (const sign of [-1, 1]) {
      const barrier = new THREE.Mesh(barrierGeometry, barrierMaterial);
      barrier.position.copy(point).addScaledVector(side, sign * TRACK_BARRIER_OFFSET);
      barrier.position.y = point.y + TRACK_TERRAIN_Y_OFFSET + barrierGeometry.parameters.height / 2;
      barrier.rotation.y = Math.atan2(tangent.x, tangent.z);
      barrier.castShadow = true;
      group.add(barrier);
      const curb = new THREE.Mesh(curbGeometry, curbMaterial);
      curb.position.copy(point).addScaledVector(side, sign * (TRACK_ROAD_HALF_WIDTH + 18));
      curb.position.y += 4;
      curb.rotation.y = barrier.rotation.y;
      // The old box-by-box curb could cut across the road at tight bends.
      // The continuous curb strips are created with the track ribbons below.
      curb.visible = false;
      group.add(curb);
    }
  }
  return group;
}

function resolveTrackCollision({ position, velocity, radius }) {
  if (!driveTrackSamples.length) return null;
  let closest = driveTrackSamples[0].clone();
  let closestDistance = Infinity;
  for (let index = 0; index < driveTrackSamples.length; index += 1) {
    const start = driveTrackSamples[index];
    const end = driveTrackSamples[(index + 1) % driveTrackSamples.length];
    const segment = end.clone().sub(start);
    const segmentLengthSquared = segment.x ** 2 + segment.z ** 2;
    const progress = THREE.MathUtils.clamp(
      ((position.x - start.x) * segment.x + (position.z - start.z) * segment.z)
        / Math.max(segmentLengthSquared, 0.001),
      0,
      1,
    );
    const sample = start.clone().lerp(end, progress);
    const distance = (sample.x - position.x) ** 2 + (sample.z - position.z) ** 2;
    if (distance < closestDistance) {
      closestDistance = distance;
      closest = sample;
    }
  }
  const offset = new THREE.Vector3(position.x - closest.x, 0, position.z - closest.z);
  const distance = offset.length();
  const limit = TRACK_BARRIER_OFFSET - radius * 0.38;
  if (distance <= limit) {
    const onTrackPosition = position.clone();
    onTrackPosition.y = closest.y + driveCarGroundOffset;
    return { hit: false, position: onTrackPosition, velocity };
  }
  const normal = distance > 0.001 ? offset.normalize() : new THREE.Vector3(1, 0, 0);
  const corrected = closest.clone().addScaledVector(normal, limit);
  corrected.y = closest.y + driveCarGroundOffset;
  const outwardSpeed = velocity.dot(normal);
  const correctedVelocity = velocity.clone();
  if (outwardSpeed > 0) correctedVelocity.addScaledVector(normal, -outwardSpeed * 0.85);
  return {
    hit: true,
    position: corrected,
    velocity: correctedVelocity,
    normal,
    distance,
    limit,
  };
}

function enterDriveMode() {
  if (driveMode) return;
  driveMode = true;
  frontCameraView = false;
  cameraZoom = 1;
  if (!driveEnvironmentCreated) createDriveEnvironment();
  driveFloor.visible = true;
  driveTrack.visible = true;
  placeCarForDrive();
  car.root.visible = true;
  car.setScale(settings.scale);
  podium.visible = false;
  driveBoundary.visible = true;
  gui.hide();
  ui.showDriveMode();
  ui.setSoundLabel(engineAudio.isEnabled());
  snapChaseCamera();
  renderer.setClearColor(0x151515, 1);
}

function exitDriveMode() {
  driveMode = false;
  placeCarForStyle();
  car.setScale(settings.scale);
  podium.visible = true;
  driveFloor.visible = false;
  driveTrack.visible = false;
  driveBoundary.visible = false;
  engineAudio.stop();
  scene.background = null;
  renderer.setClearColor(0x000000, 0);
  camera.position.set(0, 50, 600);
  camera.lookAt(styleCameraTarget);
  ui.showStyleMode();
}

function setChaseCameraOffsets() {
  // The car's local +Z is its forward direction. The default camera sits
  // behind it at -Z; front view flips to +Z.
  const direction = frontCameraView ? 1 : -1;
  chaseCameraLocalOffset.set(0, 175, direction * 720 * cameraZoom);
  chaseLookAtLocalOffset.set(0, 55, -direction * 110);
}

function snapChaseCamera() {
  if (!car) return;
  setChaseCameraOffsets();
  chaseCameraPosition
    .copy(chaseCameraLocalOffset)
    .applyQuaternion(car.root.quaternion)
    .add(car.root.position);
  chaseCameraLookAt
    .copy(chaseLookAtLocalOffset)
    .applyQuaternion(car.root.quaternion)
    .add(car.root.position);
  camera.position.copy(chaseCameraPosition);
  camera.lookAt(chaseCameraLookAt);
}

function updateChaseCamera(delta) {
  if (!car) return;
  setChaseCameraOffsets();
  chaseCameraPosition
    .copy(chaseCameraLocalOffset)
    .applyQuaternion(car.root.quaternion)
    .add(car.root.position);
  chaseCameraLookAt
    .copy(chaseLookAtLocalOffset)
    .applyQuaternion(car.root.quaternion)
    .add(car.root.position);
  const smoothing = 1 - Math.exp(-delta * 6);
  camera.position.lerp(chaseCameraPosition, smoothing);
  camera.lookAt(chaseCameraLookAt);
}

function onDriveWheel(event) {
  if (!driveMode) return;
  event.preventDefault();
  cameraZoom = THREE.MathUtils.clamp(cameraZoom + event.deltaY * 0.0008, 0.65, 1.45);
}

function onResize() {
  const viewport = getViewportSize();
  camera.aspect = viewport.width / viewport.height;
  camera.updateProjectionMatrix();
  renderer.setSize(viewport.width, viewport.height, false);
}

new GLTFLoader().load(
  MODEL_URL,
  (model) => {
    car = createCarController(model);
    scene.add(car.root);
    placeCarForStyle();
    const bounds = new THREE.Box3().setFromObject(car.root);
    podium.position.y = bounds.min.y - 8;
    ui.onReady(enterDriveMode);
    ui.onExitDrive(exitDriveMode);
    ui.onCameraToggle(() => {
      frontCameraView = !frontCameraView;
      ui.setCameraLabel(frontCameraView ? 'Вид сзади' : 'Вид спереди');
      snapChaseCamera();
    });
    ui.onSoundToggle(() => {
      const enabled = engineAudio.toggle();
      ui.setSoundLabel(enabled);
    });
  },
  undefined,
  () => ui.showError('Не удалось загрузить модель. Проверьте файлы в public/mazda_rx8.'),
);

function animate() {
  requestAnimationFrame(animate);
  const rawDelta = clock.getDelta();
  const delta = Number.isFinite(rawDelta) ? Math.min(rawDelta, 0.05) : 0.016;
  try {
    if (car) {
      car.setBodyColor({ r: settings.bodyRed, g: settings.bodyGreen, b: settings.bodyBlue });
      car.setRimColor({ r: settings.rimsRed, g: settings.rimsGreen, b: settings.rimsBlue });
      car.setScale(settings.scale);
      if (driveMode) {
        const state = controls.state();
        if (state.reset) placeCarForDrive();
        if (state.stop) exitDriveMode();
        const telemetry = car.update({ ...state, delta });
        engineAudio.update({ ...state, ...telemetry, delta });
        ui.setTelemetry(telemetry);
        if (telemetry.gearChanged) engineAudio.playShift();
        updateChaseCamera(delta);
      } else {
        car.animateStyleWheels(delta);
        podium.position.y = new THREE.Box3().setFromObject(car.root).min.y - 8;
      }
    }
  } catch (frameError) {
    if (!frameErrorReported) {
      frameErrorReported = true;
      ui.showError(`Ошибка обновления сцены: ${frameError.message}`);
    }
  }
  try {
    scene.updateMatrixWorld(true);
    renderer.getDrawingBufferSize(drawingBufferSize);
    camera.aspect = drawingBufferSize.x / Math.max(1, drawingBufferSize.y);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    renderer.render(scene, camera);
  } catch (renderError) {
    if (!renderErrorReported) {
      renderErrorReported = true;
      ui.showError(`Ошибка отображения сцены: ${renderError.message}`);
    }
  }
}

window.addEventListener('resize', onResize);
container.addEventListener('wheel', onDriveWheel, { passive: false });
animate();
