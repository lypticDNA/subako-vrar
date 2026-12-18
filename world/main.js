import * as THREE from './vendor/three.module.js';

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

for (let i = 0; i < 2; i++) {
  const controller = renderer.xr.getController(i);
  const tip = new THREE.Mesh(
    new THREE.SphereGeometry(0.015, 16, 16),
    new THREE.MeshBasicMaterial({ color: 0x6f9fff })
  );
  controller.add(tip);
  dolly.add(controller);
}

const overlay = document.getElementById('overlay');
const status = document.getElementById('status');
const enterBtn = document.getElementById('enter-vr');

let session = null;
let snapReady = true;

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
  renderer.render(scene, camera);
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
