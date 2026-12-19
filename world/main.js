import * as THREE from './vendor/three.module.js';

const GITHUB_MANIFEST_URL =
  'https://raw.githubusercontent.com/lypticDNA/subako-vrar/main/registry/manifest.json';
const GITHUB_PAGES_BASE = 'https://lypticdna.github.io/subako-vrar/';

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0e1a);
scene.fog = new THREE.Fog(0x0b0e1a, 25, 90);

const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.1, 200);

const dolly = new THREE.Group();
dolly.add(camera);
dolly.position.set(0, 0, 3);
scene.add(dolly);

scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x1a1410, 0.9));
const sun = new THREE.DirectionalLight(0xffffff, 1.2);
sun.position.set(5, 10, 4);
scene.add(sun);

const grid = new THREE.GridHelper(120, 120, 0x3a4a6b, 0x232c44);
scene.add(grid);

const floor = new THREE.Mesh(
  new THREE.CircleGeometry(70, 64),
  new THREE.MeshStandardMaterial({ color: 0x11141f, roughness: 1 })
);
floor.rotation.x = -Math.PI / 2;
floor.position.y = -0.01;
scene.add(floor);

const raycaster = new THREE.Raycaster();
const controllerMatrices = [];
const controllers = [];
for (let i = 0; i < 2; i++) {
  const controller = renderer.xr.getController(i);
  const tip = new THREE.Mesh(
    new THREE.SphereGeometry(0.015, 16, 16),
    new THREE.MeshBasicMaterial({ color: 0x6f9fff })
  );
  controller.add(tip);
  controller.addEventListener('selectstart', onSelectStart);
  dolly.add(controller);
  controllers.push(controller);
}

const overlay = document.getElementById('overlay');
const status = document.getElementById('status');
const enterBtn = document.getElementById('enter-vr');
const appList = document.getElementById('app-list');

let session = null;
let snapReady = true;
let manifest = null;
let launcherGroup = null;
const frameCallbacks = new Map();
const mountedApps = new Map();

async function loadManifest() {
  try {
    const res = await fetch('./manifest.json');
    if (res.ok) {
      manifest = await res.json();
      manifest._base = new URL('.', location.href).href;
    }
  } catch (err) {
    // fall through to GitHub
  }
  if (!manifest) {
    try {
      const res = await fetch(GITHUB_MANIFEST_URL);
      if (res.ok) {
        manifest = await res.json();
        manifest._base = GITHUB_PAGES_BASE;
      }
    } catch (err) {
      status.textContent = 'could not load app registry (offline?)';
    }
  }
  renderAppList();
  buildLauncher();
}

function resolveEntry(entry) {
  if (/^https?:\/\//.test(entry)) return entry;
  return new URL(entry, manifest._base || location.href).href;
}

function renderAppList() {
  if (!appList || !manifest) return;
  appList.innerHTML = '';
  for (const app of manifest.apps || []) {
    const btn = document.createElement('button');
    btn.className = 'app-btn';
    btn.textContent = app.name + '  v' + app.version;
    btn.title = app.description || '';
    btn.addEventListener('click', () => launchApp(app));
    appList.appendChild(btn);
  }
}

function makePanelTexture(title, subtitle, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'rgba(20, 28, 52, 0.92)';
  ctx.beginPath();
  ctx.roundRect(4, 4, width - 8, height - 8, 18);
  ctx.fill();
  ctx.strokeStyle = '#3a4a6b';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = '#e6ecff';
  ctx.font = 'bold 44px system-ui, sans-serif';
  ctx.fillText(title, 28, 62);
  ctx.fillStyle = '#8fa0d0';
  ctx.font = '30px system-ui, sans-serif';
  ctx.fillText(subtitle, 28, 112);
  return new THREE.CanvasTexture(canvas);
}

function buildLauncher() {
  if (!manifest || launcherGroup) return;
  const apps = manifest.apps || [];
  launcherGroup = new THREE.Group();
  launcherGroup.position.set(0, 0, -1.4);
  scene.add(launcherGroup);

  const header = new THREE.Mesh(
    new THREE.PlaneGeometry(2.2, 0.42),
    new THREE.MeshBasicMaterial({
      map: makePanelTexture('MICRO-APPS', apps.length + ' available', 880, 168),
      transparent: true
    })
  );
  header.position.set(0, 2.05, 0);
  launcherGroup.add(header);

  apps.forEach((app, i) => {
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(2.2, 0.5),
      new THREE.MeshBasicMaterial({
        map: makePanelTexture(app.name, 'v' + app.version + ' — ' + (app.description || ''), 880, 200),
        transparent: true
      })
    );
    panel.position.set(0, 1.55 - i * 0.62, 0);
    panel.userData.app = app;
    launcherGroup.add(panel);
  });
}

async function launchApp(app) {
  if (mountedApps.has(app.id)) {
    status.textContent = app.name + ' is already running';
    return;
  }
  status.textContent = 'loading ' + app.name + '...';
  try {
    const mod = await import(resolveEntry(app.entry));
    const appDef = mod.default || mod;
    const group = new THREE.Group();
    scene.add(group);
    const callbacks = [];
    const api = {
      THREE,
      scene,
      group,
      controllers,
      camera,
      renderer,
      onFrame(cb) { callbacks.push(cb); }
    };
    appDef.mount(api);
    frameCallbacks.set(app.id, callbacks);
    mountedApps.set(app.id, { app, group, api });
    status.textContent = app.name + ' loaded';
  } catch (err) {
    status.textContent = 'failed to load ' + app.name + ': ' + err.message;
  }
}

function onSelectStart(event) {
  if (!launcherGroup) return;
  const controller = event.target;
  const matrix = new THREE.Matrix4().identity().extractRotation(controller.matrixWorld);
  raycaster.ray.origin.setFromMatrixPosition(controller.matrixWorld);
  raycaster.ray.direction.set(0, 0, -1).applyMatrix4(matrix);
  const hits = raycaster.intersectObjects(launcherGroup.children, false);
  if (hits.length && hits[0].object.userData.app) {
    launchApp(hits[0].object.userData.app);
  }
}

async function startVR() {
  if (!navigator.xr) {
    status.textContent = 'WebXR is not available in this browser';
    return;
  }
  const supported = await navigator.xr.isSessionSupported('immersive-vr');
  if (!supported) {
    status.textContent = 'immersive-vr sessions are not supported';
    return;
  }
  try {
    session = await navigator.xr.requestSession('immersive-vr', {
      optionalFeatures: ['local-floor', 'bounded-floor', 'handedness']
    });
    renderer.xr.setReferenceSpaceType('local-floor');
    await renderer.xr.setSession(session);
    overlay.classList.add('hidden');
    session.addEventListener('end', () => {
      session = null;
      overlay.classList.remove('hidden');
      status.textContent = 'session ended — tap Enter VR to go back in';
    });
  } catch (err) {
    status.textContent = 'could not start VR session: ' + err.message;
  }
}

enterBtn.addEventListener('click', startVR);

const MOVE_SPEED = 2.5;
const SNAP_ANGLE = Math.PI / 4;
const forward = new THREE.Vector3();
const right = new THREE.Vector3();
const up = new THREE.Vector3(0, 1, 0);

function updateLocomotion(dt) {
  if (!session) return;
  for (const source of session.inputSources) {
    const gp = source.gamepad;
    if (!gp || gp.axes.length < 2) continue;
    const x = gp.axes.length >= 4 ? gp.axes[2] : gp.axes[0];
    const y = gp.axes.length >= 4 ? gp.axes[3] : gp.axes[1];
    if (source.handedness === 'left') {
      camera.getWorldDirection(forward);
      forward.y = 0;
      forward.normalize();
      right.crossVectors(forward, up).normalize();
      dolly.position.addScaledVector(forward, -y * MOVE_SPEED * dt);
      dolly.position.addScaledVector(right, x * MOVE_SPEED * dt);
      const r = Math.hypot(dolly.position.x, dolly.position.z);
      if (r > 60) {
        dolly.position.x *= 60 / r;
        dolly.position.z *= 60 / r;
      }
    } else if (source.handedness === 'right') {
      if (Math.abs(x) > 0.7 && snapReady) {
        dolly.rotateY(x > 0 ? -SNAP_ANGLE : SNAP_ANGLE);
        snapReady = false;
      } else if (Math.abs(x) < 0.3) {
        snapReady = true;
      }
    }
  }
}

let lastTime = 0;
renderer.setAnimationLoop((time) => {
  const dt = Math.min((time - lastTime) / 1000, 0.1);
  lastTime = time;
  updateLocomotion(dt);
  for (const callbacks of frameCallbacks.values()) {
    for (const cb of callbacks) cb(dt, time / 1000);
  }
  renderer.render(scene, camera);
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

loadManifest();
