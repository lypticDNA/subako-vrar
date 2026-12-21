import * as THREE from './vendor/three.module.js';

const GITHUB_MANIFEST_URL =
  'https://raw.githubusercontent.com/lypticDNA/subako-vrar/main/registry/manifest.json';
const GITHUB_PAGES_BASE = 'https://lypticdna.github.io/subako-vrar/';

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(window.devicePixelRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const BG_COLOR = new THREE.Color(0x0b0e1a);
scene.background = BG_COLOR;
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
const RAY_LENGTH = 4;
for (let i = 0; i < 2; i++) {
  const controller = renderer.xr.getController(i);
  const tip = new THREE.Mesh(
    new THREE.SphereGeometry(0.015, 16, 16),
    new THREE.MeshBasicMaterial({ color: 0x6f9fff })
  );
  controller.add(tip);

  // Pointer ray: unit length along local -Z, stretched per frame to the hit distance.
  const rayGeo = new THREE.CylinderGeometry(0.0022, 0.0022, 1, 6, 1, true);
  rayGeo.rotateX(-Math.PI / 2);
  rayGeo.translate(0, 0, -0.5);
  const ray = new THREE.Mesh(
    rayGeo,
    new THREE.MeshBasicMaterial({
      color: 0x6f9fff,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide
    })
  );
  ray.visible = false;
  controller.add(ray);

  const reticle = new THREE.Mesh(
    new THREE.SphereGeometry(0.012, 12, 12),
    new THREE.MeshBasicMaterial({ color: 0x6f9fff })
  );
  reticle.visible = false;
  controller.add(reticle);

  controller.userData.ray = ray;
  controller.userData.reticle = reticle;
  controller.userData.pulse = 0;

  controller.addEventListener('selectstart', onSelectStart);
  controller.addEventListener('selectend', onSelectEnd);
  controller.addEventListener('squeezestart', onSqueezeStart);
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
let launcherPanels = [];
let menuVisible = true;
const grabHandles = [];
let grab = null;
let toastCanvas = null;
let toastCtx = null;
let toastTex = null;
const frameCallbacks = new Map();
const mountedApps = new Map();
const loadingApps = new Set();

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
      setStatus('could not load app registry (offline?)');
    }
  }
  renderAppList();
  buildLauncher();
}

function resolveEntry(entry) {
  if (/^https?:\/\//.test(entry)) return entry;
  return new URL(entry, manifest._base || location.href).href;
}

const FALLBACK_ICON =
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'>" +
  "<rect x='10' y='10' width='28' height='28' rx='7' fill='none' stroke='#cfd8ff' stroke-width='4'/>" +
  "<circle cx='24' cy='24' r='5' fill='#cfd8ff'/></svg>";

const PORTAL_ICON =
  "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 48 48'>" +
  "<circle cx='24' cy='24' r='16' fill='none' stroke='#6f9fff' stroke-width='7' stroke-opacity='0.3'/>" +
  "<circle cx='24' cy='24' r='16' fill='none' stroke='#8fb4ff' stroke-width='4'/>" +
  "<circle cx='24' cy='24' r='6' fill='#ffd166'/></svg>";

function iconFor(app) {
  return app.icon || FALLBACK_ICON;
}

function renderAppList() {
  if (!appList || !manifest) return;
  appList.innerHTML = '';
  for (const app of manifest.apps || []) {
    const running = mountedApps.has(app.id);
    const btn = document.createElement('button');
    btn.className = running ? 'app-btn running' : 'app-btn';
    btn.title = app.description || '';
    const icon = document.createElement('span');
    icon.className = 'icon';
    icon.innerHTML = iconFor(app);
    const meta = document.createElement('span');
    meta.className = 'meta';
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = app.name;
    const ver = document.createElement('span');
    ver.className = 'ver';
    ver.textContent = running ? 'running — click to stop' : 'v' + app.version;
    meta.appendChild(name);
    meta.appendChild(ver);
    btn.appendChild(icon);
    btn.appendChild(meta);
    btn.addEventListener('click', () => toggleApp(app));
    appList.appendChild(btn);
  }
}

function makeWindowDraggable(win, handle) {
  const KEY = 'subako.appWindowPos';
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
      win.style.left = saved.x + 'px';
      win.style.top = saved.y + 'px';
    }
  } catch (err) { /* storage unavailable */ }
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const rect = win.getBoundingClientRect();
    const offX = e.clientX - rect.left;
    const offY = e.clientY - rect.top;
    let x = rect.left;
    let y = rect.top;
    handle.setPointerCapture(e.pointerId);
    const move = (ev) => {
      x = Math.min(Math.max(ev.clientX - offX, 0), window.innerWidth - rect.width);
      y = Math.min(Math.max(ev.clientY - offY, 0), window.innerHeight - rect.height);
      win.style.left = x + 'px';
      win.style.top = y + 'px';
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
      try { localStorage.setItem(KEY, JSON.stringify({ x, y })); } catch (err) { /* storage unavailable */ }
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  });
}

function fitText(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > maxWidth) {
    t = t.slice(0, -1);
  }
  return t + '…';
}

function makePanelTexture(title, subtitle, width, height, iconSvg, running = false) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  ctx.fillStyle = 'rgba(20, 28, 52, 0.92)';
  ctx.beginPath();
  ctx.roundRect(4, 4, width - 8, height - 8, 18);
  ctx.fill();
  ctx.strokeStyle = running ? '#9fe8a9' : '#3a4a6b';
  ctx.lineWidth = 3;
  ctx.stroke();
  const iconSize = Math.min(120, height - 24);
  const textX = 28 + iconSize + 22;
  const maxText = width - textX - 24;
  ctx.fillStyle = '#e6ecff';
  ctx.font = 'bold 44px system-ui, sans-serif';
  ctx.fillText(fitText(ctx, title, maxText), textX, height * 0.42);
  ctx.fillStyle = running ? '#9fe8a9' : '#8fa0d0';
  ctx.font = '30px system-ui, sans-serif';
  ctx.fillText(fitText(ctx, subtitle, maxText), textX, height * 0.72);
  if (iconSvg) {
    const img = new Image();
    img.onload = () => {
      ctx.drawImage(img, 28, (height - iconSize) / 2, iconSize, iconSize);
      tex.needsUpdate = true;
    };
    img.src = 'data:image/svg+xml;utf8,' + encodeURIComponent(iconSvg);
  }
  return tex;
}

function appPanelSubtitle(app) {
  if (mountedApps.has(app.id)) return 'RUNNING — pull trigger to stop';
  return 'v' + app.version + ' — ' + (app.description || '');
}

function refreshAppState(appId) {
  renderAppList();
  for (const panel of launcherPanels) {
    if (panel.userData.app.id !== appId) continue;
    const app = panel.userData.app;
    const running = mountedApps.has(app.id);
    const previousTexture = panel.material.map;
    panel.material.map = makePanelTexture(app.name, appPanelSubtitle(app), 880, 200, iconFor(app), running);
    panel.material.needsUpdate = true;
    if (previousTexture) previousTexture.dispose();
  }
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
      map: makePanelTexture('SUBAKO REALITY', apps.length + ' apps — hold trigger on this bar to move', 880, 168, PORTAL_ICON),
      transparent: true
    })
  );
  header.position.set(0, 2.05, 0);
  header.userData.grabTarget = launcherGroup;
  launcherGroup.add(header);
  grabHandles.push(header);

  apps.forEach((app, i) => {
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(2.2, 0.5),
      new THREE.MeshBasicMaterial({
        map: makePanelTexture(app.name, appPanelSubtitle(app), 880, 200, iconFor(app), mountedApps.has(app.id)),
        transparent: true
      })
    );
    panel.position.set(0, 1.55 - i * 0.62, 0);
    panel.userData.app = app;
    launcherGroup.add(panel);
    launcherPanels.push(panel);
  });

  buildToast(1.55 - apps.length * 0.62 - 0.05);
}

function buildToast(y) {
  toastCanvas = document.createElement('canvas');
  toastCanvas.width = 880;
  toastCanvas.height = 96;
  toastCtx = toastCanvas.getContext('2d');
  toastTex = new THREE.CanvasTexture(toastCanvas);
  const toast = new THREE.Mesh(
    new THREE.PlaneGeometry(2.2, 0.24),
    new THREE.MeshBasicMaterial({ map: toastTex, transparent: true })
  );
  toast.position.set(0, y, 0);
  launcherGroup.add(toast);
  drawToast('trigger: start/stop app · grip: hide menu');
}

function drawToast(msg) {
  if (!toastCtx) return;
  const w = toastCanvas.width;
  const h = toastCanvas.height;
  toastCtx.clearRect(0, 0, w, h);
  toastCtx.fillStyle = 'rgba(20, 28, 52, 0.92)';
  toastCtx.beginPath();
  toastCtx.roundRect(4, 4, w - 8, h - 8, 14);
  toastCtx.fill();
  toastCtx.strokeStyle = '#3a4a6b';
  toastCtx.lineWidth = 3;
  toastCtx.stroke();
  toastCtx.fillStyle = '#e6ecff';
  toastCtx.font = '30px system-ui, sans-serif';
  toastCtx.fillText(msg, 24, 60);
  toastTex.needsUpdate = true;
}

function setStatus(msg) {
  status.textContent = msg;
  drawToast(msg);
}

const tmpMatrix = new THREE.Matrix4();
const camPos = new THREE.Vector3();

function controllerRay(controller) {
  tmpMatrix.identity().extractRotation(controller.matrixWorld);
  raycaster.ray.origin.setFromMatrixPosition(controller.matrixWorld);
  raycaster.ray.direction.set(0, 0, -1).applyMatrix4(tmpMatrix);
  return raycaster;
}

function updatePointers(dt) {
  const presenting = renderer.xr.isPresenting;
  for (const panel of launcherPanels) {
    panel.scale.set(1, 1, 1);
    panel.material.color.set(0xffffff);
  }
  for (const controller of controllers) {
    const ray = controller.userData.ray;
    const reticle = controller.userData.reticle;
    ray.visible = presenting;
    reticle.visible = presenting;
    if (!presenting) continue;

    controllerRay(controller);
    let length = RAY_LENGTH;
    let hovered = null;
    const dragging = grab && grab.controller === controller;
    if (dragging) {
      // Keep the grab point under the ray and yaw the window to face the user.
      const desired = raycaster.ray.origin.clone().addScaledVector(raycaster.ray.direction, grab.distance);
      camPos.setFromMatrixPosition(camera.matrixWorld);
      grab.target.rotation.y = Math.atan2(camPos.x - grab.target.position.x, camPos.z - grab.target.position.z);
      const offset = grab.localOffset.clone().applyQuaternion(grab.target.quaternion);
      grab.target.position.copy(desired).sub(offset);
      length = grab.distance;
    } else if (menuVisible && launcherPanels.length) {
      const hits = raycaster.intersectObjects(launcherPanels, false);
      if (hits.length) {
        hovered = hits[0].object;
        length = hits[0].distance;
      }
    }
    if (hovered) {
      hovered.scale.set(1.06, 1.15, 1);
      hovered.material.color.set(0xfff0c0);
    }

    if (controller.userData.pulse > 0) {
      controller.userData.pulse -= dt;
      ray.material.color.set(0xffffff);
      ray.material.opacity = 1;
    } else {
      ray.material.color.set(0x6f9fff);
      ray.material.opacity = 0.55;
    }

    ray.scale.z = length;
    reticle.position.z = -(length - 0.02);
    reticle.material.color.set(dragging ? 0xffd166 : hovered ? 0x9fe8a9 : 0x6f9fff);
  }
}

async function launchApp(app) {
  if (mountedApps.has(app.id)) {
    setStatus(app.name + ' is already running');
    return;
  }
  if (loadingApps.has(app.id)) {
    setStatus(app.name + ' is already loading');
    return;
  }
  loadingApps.add(app.id);
  setStatus('loading ' + app.name + '...');
  try {
    const mod = await import(resolveEntry(app.entry));
    const appDef = mod.default || mod;
    const group = new THREE.Group();
    scene.add(group);
    const callbacks = [];
    const unmountCallbacks = [];
    const api = {
      THREE,
      scene,
      group,
      controllers,
      camera,
      renderer,
      onFrame(cb) { callbacks.push(cb); },
      close() { unmountApp(app.id); },
      onUnmount(cb) { unmountCallbacks.push(cb); }
    };
    appDef.mount(api);
    frameCallbacks.set(app.id, callbacks);
    mountedApps.set(app.id, { app, group, api, unmountCallbacks });
    refreshAppState(app.id);
    setStatus(app.name + ' enabled');
  } catch (err) {
    setStatus('failed to load ' + app.name + ': ' + err.message);
  } finally {
    loadingApps.delete(app.id);
  }
}

function toggleApp(app) {
  if (mountedApps.has(app.id)) {
    unmountApp(app.id);
  } else {
    launchApp(app);
  }
}

function unmountApp(id) {
  const entry = mountedApps.get(id);
  if (!entry) return;
  for (const cb of entry.unmountCallbacks) {
    try { cb(); } catch (err) { /* cleanup errors must not block unmount */ }
  }
  scene.remove(entry.group);
  entry.group.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      if (obj.material.map) obj.material.map.dispose();
      obj.material.dispose();
    }
  });
  frameCallbacks.delete(id);
  mountedApps.delete(id);
  refreshAppState(id);
  setStatus(entry.app.name + ' disabled');
}

const menuForward = new THREE.Vector3();

function setMenuVisible(visible) {
  if (!launcherGroup) return;
  menuVisible = visible;
  launcherGroup.visible = visible;
  if (!visible) {
    grab = null;
    setStatus('menu hidden — grip either controller to show it');
    return;
  }
  camPos.setFromMatrixPosition(camera.matrixWorld);
  camera.getWorldDirection(menuForward);
  menuForward.y = 0;
  menuForward.normalize();
  launcherGroup.position.set(camPos.x + menuForward.x * 1.4, 0, camPos.z + menuForward.z * 1.4);
  launcherGroup.rotation.y = Math.atan2(camPos.x - launcherGroup.position.x, camPos.z - launcherGroup.position.z);
  setStatus('menu shown — grip either controller to hide it');
}

function onSqueezeStart() {
  setMenuVisible(!menuVisible);
}

function onSelectStart(event) {
  const controller = event.target;
  controller.userData.pulse = 0.15;
  controllerRay(controller);
  if (menuVisible && grabHandles.length) {
    const grabHits = raycaster.intersectObjects(grabHandles, false);
    if (grabHits.length) {
      const target = grabHits[0].object.userData.grabTarget;
      grab = {
        controller,
        target,
        distance: grabHits[0].distance,
        localOffset: target.worldToLocal(grabHits[0].point.clone())
      };
      return;
    }
  }
  if (!menuVisible || !launcherPanels.length) return;
  const hits = raycaster.intersectObjects(launcherPanels, false);
  if (hits.length && hits[0].object.userData.app) {
    toggleApp(hits[0].object.userData.app);
  }
}

function onSelectEnd(event) {
  if (grab && grab.controller === event.target) grab = null;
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
      optionalFeatures: ['local-floor', 'bounded-floor', 'handedness', 'hand-tracking']
    });
    renderer.xr.setReferenceSpaceType('local-floor');
    scene.background = BG_COLOR;
    renderer.setClearColor(BG_COLOR, 1);
    await renderer.xr.setSession(session);
    overlay.classList.add('hidden');
    session.addEventListener('end', () => {
      session = null;
      grab = null;
      overlay.classList.remove('hidden');
      status.textContent = 'session ended — tap Enter VR/AR to go back in';
    });
  } catch (err) {
    status.textContent = 'could not start VR session: ' + err.message;
  }
}

enterBtn.addEventListener('click', startVR);

async function startAR() {
  if (!navigator.xr) {
    status.textContent = 'WebXR is not available in this browser';
    return;
  }
  const supported = await navigator.xr.isSessionSupported('immersive-ar');
  if (!supported) {
    status.textContent = 'immersive-ar sessions are not supported';
    return;
  }
  try {
    session = await navigator.xr.requestSession('immersive-ar', {
      optionalFeatures: [
        'local-floor', 'hit-test', 'anchors', 'plane-detection', 'mesh-detection',
        'depth-sensing', 'light-estimation', 'handedness', 'hand-tracking'
      ]
    });
    renderer.xr.setReferenceSpaceType('local-floor');
    scene.background = null;
    renderer.setClearColor(0x000000, 0);
    await renderer.xr.setSession(session);
    overlay.classList.add('hidden');
    session.addEventListener('end', () => {
      session = null;
      grab = null;
      scene.background = BG_COLOR;
      renderer.setClearColor(BG_COLOR, 1);
      overlay.classList.remove('hidden');
      status.textContent = 'session ended — tap Enter VR/AR to go back in';
    });
  } catch (err) {
    status.textContent = 'could not start AR session: ' + err.message;
  }
}

const enterArBtn = document.getElementById('enter-ar');
enterArBtn.addEventListener('click', startAR);

makeWindowDraggable(document.getElementById('app-window'), document.getElementById('app-window-titlebar'));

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
  updatePointers(dt);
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
