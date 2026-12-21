import { defineApp } from '../../sdk/subako.js';

// AR Scan — passthrough AR test rig.
// Visualizes the "3D scan" of the room as it is detected: planes (plane-detection),
// meshes (mesh-detection) and a live depth point cloud (depth-sensing). Trigger on a
// real surface places an anchored platform (hit-test + anchors); further triggers
// spawn orbs that bounce on top of the platform.

const PLANE_COLORS = {
  floor: 0x9fe8a9, wall: 0x6f9fff, ceiling: 0xd0a2ff, table: 0xffd166, platform: 0xff8866
};
const DEFAULT_PLANE_COLOR = 0x8fa0d0;
const ORB_COLORS = [0x6f9fff, 0xff8866, 0x9fe8a9, 0xffd166, 0xd0a2ff];
const PLATFORM_SIZE = 0.9;
const PLATFORM_THICK = 0.04;
const ORB_R = 0.045;
const MAX_ORBS = 24;
const DEPTH_STRIDE = 6;
const GRAVITY = -6;

export default defineApp({
  mount({ THREE, scene, group, controllers, renderer, onFrame, onUnmount }) {
    const v = new THREE.Vector3();
    const m4 = new THREE.Matrix4();

    // ---------- readout panel ----------
    const panelCanvas = document.createElement('canvas');
    panelCanvas.width = 1024;
    panelCanvas.height = 620;
    const panelCtx = panelCanvas.getContext('2d');
    const panelTex = new THREE.CanvasTexture(panelCanvas);
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(1.7, 0.98),
      new THREE.MeshBasicMaterial({ map: panelTex, transparent: true })
    );
    panel.position.set(0, 1.75, -1.7);
    group.add(panel);

    function drawPanel(lines) {
      const w = panelCanvas.width;
      const h = panelCanvas.height;
      panelCtx.clearRect(0, 0, w, h);
      panelCtx.fillStyle = 'rgba(20, 28, 52, 0.92)';
      panelCtx.beginPath();
      panelCtx.roundRect(4, 4, w - 8, h - 8, 18);
      panelCtx.fill();
      panelCtx.strokeStyle = '#3a4a6b';
      panelCtx.lineWidth = 3;
      panelCtx.stroke();
      panelCtx.fillStyle = '#e6ecff';
      panelCtx.font = 'bold 30px system-ui, sans-serif';
      panelCtx.fillText('AR SCAN — passthrough room scan', 28, 48);
      panelCtx.font = '25px ui-monospace, monospace';
      lines.forEach((line, i) => {
        panelCtx.fillStyle = line.startsWith('!') ? '#ffd166' : '#c3cff2';
        panelCtx.fillText(line.replace(/^!/, ''), 28, 92 + i * 34);
      });
      panelTex.needsUpdate = true;
    }
    drawPanel(['starting…']);

    // ---------- scan state ----------
    const planeEntries = new Map(); // XRPlane -> { mesh, line, lastChanged }
    const meshEntries = new Map();  // XRMesh  -> { points, lastChanged }
    let depthPoints = null;
    let depthPos = null;
    let depthCol = null;
    let depthCount = 0;
    let depthOn = false;

    function ensureDepthPoints(maxPts) {
      if (depthPoints) return;
      depthPos = new Float32Array(maxPts * 3);
      depthCol = new Float32Array(maxPts * 3);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(depthPos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(depthCol, 3));
      depthPoints = new THREE.Points(g, new THREE.PointsMaterial({
        size: 0.012, vertexColors: true, sizeAttenuation: true
      }));
      depthPoints.frustumCulled = false;
      group.add(depthPoints);
    }

    function updateDepth(view, frame) {
      let info = null;
      try { info = frame.getDepthInformation(view); } catch (e) { return false; }
      if (!info || !info.data) return false;
      const w = info.width;
      const h = info.height;
      const maxPts = Math.ceil(w / DEPTH_STRIDE) * Math.ceil(h / DEPTH_STRIDE);
      ensureDepthPoints(maxPts);
      const proj = view.projectionMatrix;
      const tanY = 1 / (proj[5] || 1);
      const aspect = (proj[5] || 1) / (proj[0] || 1);
      m4.fromArray(view.transform.matrix);
      const near = new THREE.Color(0xff5544);
      const far = new THREE.Color(0x3a6bff);
      const c = new THREE.Color();
      let n = 0;
      for (let y = 0; y < h; y += DEPTH_STRIDE) {
        for (let x = 0; x < w; x += DEPTH_STRIDE) {
          let d;
          if (typeof info.getDepthInMeters === 'function') d = info.getDepthInMeters(x, y);
          else d = info.data[y * w + x] * (info.rawValueToMeter || 0);
          if (!d || d <= 0.05 || d > 8) continue;
          const ndcX = (x / w) * 2 - 1;
          const ndcY = 1 - (y / h) * 2;
          v.set(ndcX * d * tanY * aspect, ndcY * d * tanY, -d).applyMatrix4(m4);
          depthPos[n * 3] = v.x;
          depthPos[n * 3 + 1] = v.y;
          depthPos[n * 3 + 2] = v.z;
          c.copy(far).lerp(near, Math.min(d / 5, 1));
          depthCol[n * 3] = c.r;
          depthCol[n * 3 + 1] = c.g;
          depthCol[n * 3 + 2] = c.b;
          n++;
        }
      }
      depthCount = n;
      const g = depthPoints.geometry;
      g.setDrawRange(0, n);
      g.getAttribute('position').needsUpdate = true;
      g.getAttribute('color').needsUpdate = true;
      return true;
    }

    function planeColor(plane) {
      return PLANE_COLORS[plane.semanticLabel] || DEFAULT_PLANE_COLOR;
    }

    function updatePlanes(frame, refSpace) {
      const detected = frame.detectedPlanes;
      if (!detected) return { count: 0, labels: {} };
      const seen = new Set();
      const labels = {};
      let count = 0;
      for (const plane of detected) {
        seen.add(plane);
        const pose = frame.getPose(plane.planeSpace, refSpace);
        if (!pose) continue;
        count++;
        const label = plane.semanticLabel || 'unknown';
        labels[label] = (labels[label] || 0) + 1;
        let e = planeEntries.get(plane);
        if (!e) {
          e = { mesh: null, line: null, lastChanged: -1 };
          planeEntries.set(plane, e);
        }
        if (plane.lastChangedTime === e.lastChanged) continue;
        e.lastChanged = plane.lastChangedTime;
        const poly = plane.polygon;
        if (!poly || poly.length < 3) continue;
        m4.fromArray(pose.transform.matrix);
        const positions = [];
        for (const p of poly) {
          v.set(p.x, p.y || 0, p.z || 0).applyMatrix4(m4);
          positions.push(v.x, v.y, v.z);
        }
        const idx = [];
        for (let i = 1; i + 1 < poly.length; i++) idx.push(0, i, i + 1);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        g.setIndex(idx);
        g.computeVertexNormals();
        const color = planeColor(plane);
        if (e.mesh) {
          e.mesh.geometry.dispose();
          e.mesh.material.dispose();
          group.remove(e.mesh);
          e.line.geometry.dispose();
          e.line.material.dispose();
          group.remove(e.line);
        }
        e.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({
          color, transparent: true, opacity: 0.20, side: THREE.DoubleSide, depthWrite: false
        }));
        e.mesh.frustumCulled = false;
        const lg = new THREE.BufferGeometry();
        lg.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        e.line = new THREE.LineLoop(lg, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.8 }));
        e.line.frustumCulled = false;
        group.add(e.mesh);
        group.add(e.line);
      }
      for (const [plane, e] of planeEntries) {
        if (seen.has(plane)) continue;
        if (e.mesh) {
          e.mesh.geometry.dispose();
          e.mesh.material.dispose();
          group.remove(e.mesh);
        }
        if (e.line) {
          e.line.geometry.dispose();
          e.line.material.dispose();
          group.remove(e.line);
        }
        planeEntries.delete(plane);
      }
      return { count, labels };
    }

    function updateMeshes(frame, refSpace) {
      const detected = frame.detectedMeshes;
      if (!detected) return 0;
      const seen = new Set();
      let count = 0;
      for (const mesh of detected) {
        const pose = frame.getPose(mesh.meshSpace, refSpace);
        if (!pose) continue;
        seen.add(mesh);
        count++;
        let e = meshEntries.get(mesh);
        if (!e) {
          e = { points: null, lastChanged: -1 };
          meshEntries.set(mesh, e);
        }
        if (mesh.lastChangedTime === e.lastChanged) continue;
        e.lastChanged = mesh.lastChangedTime;
        let verts = mesh.vertices || (typeof mesh.getVertexBuffer === 'function' ? mesh.getVertexBuffer() : null);
        if (!verts) continue;
        const arr = verts instanceof Float32Array ? verts : new Float32Array(verts);
        m4.fromArray(pose.transform.matrix);
        const positions = new Float32Array(arr.length);
        for (let i = 0; i + 2 < arr.length; i += 3) {
          v.set(arr[i], arr[i + 1], arr[i + 2]).applyMatrix4(m4);
          positions[i] = v.x;
          positions[i + 1] = v.y;
          positions[i + 2] = v.z;
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        if (e.points) {
          e.points.geometry.dispose();
          group.remove(e.points);
        }
        e.points = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xd0a2ff, size: 0.01, sizeAttenuation: true }));
        e.points.frustumCulled = false;
        group.add(e.points);
      }
      for (const [mesh, e] of meshEntries) {
        if (seen.has(mesh)) continue;
        if (e.points) {
          e.points.geometry.dispose();
          e.points.material.dispose();
          group.remove(e.points);
        }
        meshEntries.delete(mesh);
      }
      return count;
    }

    // ---------- platform ----------
    const platform = { group: null, anchor: null, placed: false };

    function makePlatform() {
      const g = new THREE.Group();
      const board = new THREE.Mesh(
        new THREE.BoxGeometry(PLATFORM_SIZE, PLATFORM_THICK, PLATFORM_SIZE),
        new THREE.MeshStandardMaterial({ color: 0x24315a, roughness: 0.6, transparent: true, opacity: 0.9 })
      );
      board.position.y = -PLATFORM_THICK / 2;
      const gridCanvas = document.createElement('canvas');
      gridCanvas.width = 256;
      gridCanvas.height = 256;
      const gc = gridCanvas.getContext('2d');
      gc.fillStyle = '#24315a';
      gc.fillRect(0, 0, 256, 256);
      gc.strokeStyle = '#6f9fff';
      gc.lineWidth = 2;
      for (let i = 0; i <= 8; i++) {
        const p = i * 32;
        gc.beginPath(); gc.moveTo(p, 0); gc.lineTo(p, 256); gc.stroke();
        gc.beginPath(); gc.moveTo(0, p); gc.lineTo(256, p); gc.stroke();
      }
      const top = new THREE.Mesh(
        new THREE.PlaneGeometry(PLATFORM_SIZE, PLATFORM_SIZE),
        new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(gridCanvas) })
      );
      top.rotation.x = -Math.PI / 2;
      top.position.y = 0.001;
      const edge = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(PLATFORM_SIZE, PLATFORM_THICK, PLATFORM_SIZE)),
        new THREE.LineBasicMaterial({ color: 0xffd166 })
      );
      edge.position.y = -PLATFORM_THICK / 2;
      g.add(board);
      g.add(top);
      g.add(edge);
      group.add(g);
      return g;
    }

    function placePlatform(hitResult, frame, refSpace) {
      const pose = hitResult.getPose(refSpace);
      if (!pose) return false;
      if (!platform.group) platform.group = makePlatform();
      platform.group.position.copy(pose.transform.position);
      platform.group.quaternion.copy(pose.transform.orientation);
      platform.group.updateMatrixWorld(true);
      platform.placed = true;
      const s = renderer.xr.getSession();
      if (s && s.enabledFeatures && s.enabledFeatures.includes('anchors') && !platform.anchor) {
        Promise.resolve(hitResult.createAnchor())
          .then((a) => { platform.anchor = a; })
          .catch(() => { /* anchors unavailable — platform stays where placed */ });
      }
      return true;
    }

    // ---------- orbs on the platform ----------
    const orbs = [];

    function spawnOrb() {
      if (!platform.placed || !platform.group) return;
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(ORB_R, 20, 20),
        new THREE.MeshStandardMaterial({ color: ORB_COLORS[orbs.length % ORB_COLORS.length], roughness: 0.3 })
      );
      group.add(mesh);
      const half = PLATFORM_SIZE / 2 - ORB_R;
      orbs.push({
        mesh,
        local: new THREE.Vector3(
          (Math.random() * 2 - 1) * half * 0.6,
          0.25 + Math.random() * 0.15,
          (Math.random() * 2 - 1) * half * 0.6
        ),
        vel: new THREE.Vector3((Math.random() - 0.5) * 0.6, 0.5 + Math.random() * 0.5, (Math.random() - 0.5) * 0.6)
      });
      if (orbs.length > MAX_ORBS) {
        const old = orbs.shift();
        group.remove(old.mesh);
        old.mesh.geometry.dispose();
        old.mesh.material.dispose();
      }
    }

    function updateOrbs(dt) {
      if (!platform.placed || !platform.group) return;
      platform.group.updateMatrixWorld(true);
      const half = PLATFORM_SIZE / 2 - ORB_R;
      for (const orb of orbs) {
        orb.vel.y += GRAVITY * dt;
        orb.local.addScaledVector(orb.vel, dt);
        if (orb.local.y < ORB_R) {
          orb.local.y = ORB_R;
          orb.vel.y = Math.abs(orb.vel.y) * 0.6;
          orb.vel.x *= 0.98;
          orb.vel.z *= 0.98;
          if (orb.vel.y < 0.3) orb.vel.y = 0;
        }
        if (orb.local.x < -half) { orb.local.x = -half; orb.vel.x = Math.abs(orb.vel.x) * 0.7; }
        if (orb.local.x > half) { orb.local.x = half; orb.vel.x = -Math.abs(orb.vel.x) * 0.7; }
        if (orb.local.z < -half) { orb.local.z = -half; orb.vel.z = Math.abs(orb.vel.z) * 0.7; }
        if (orb.local.z > half) { orb.local.z = half; orb.vel.z = -Math.abs(orb.vel.z) * 0.7; }
        orb.mesh.position.copy(orb.local).applyMatrix4(platform.group.matrixWorld);
      }
    }

    // ---------- hit-test ----------
    let hitTestSource = null;
    let lastHits = [];
    let lastFrame = null;
    let lastRef = null;

    async function ensureHitTest(s) {
      if (hitTestSource || !s) return;
      try {
        const viewerSpace = await s.requestReferenceSpace('viewer');
        hitTestSource = await s.requestHitTestSource({ space: viewerSpace });
      } catch (e) { /* hit-test unavailable */ }
    }

    function onTrigger() {
      const s = renderer.xr.getSession();
      if (!s || s.environmentBlendMode === 'opaque') return;
      if (!platform.placed) {
        const hit = lastHits && lastHits[0];
        if (hit && lastFrame && lastRef) placePlatform(hit, lastFrame, lastRef);
      } else {
        spawnOrb();
      }
    }
    controllers.forEach((c) => c.addEventListener('selectstart', onTrigger));
    renderer.domElement.addEventListener('click', onTrigger);

    // ---------- frame loop ----------
    let fps = 0;
    let panelTimer = 0;
    onFrame((dt) => {
      if (dt > 0) fps = fps * 0.9 + (1 / dt) * 0.1;
      const s = renderer.xr.getSession();
      const presenting = renderer.xr.isPresenting;
      const isAR = presenting && s && s.environmentBlendMode !== 'opaque';
      const frame = renderer.xr.getFrame ? renderer.xr.getFrame() : null;
      const refSpace = renderer.xr.getReferenceSpace ? renderer.xr.getReferenceSpace() : null;

      let planeInfo = { count: 0, labels: {} };
      let meshCount = 0;
      if (isAR && frame && refSpace) {
        lastFrame = frame;
        lastRef = refSpace;
        planeInfo = updatePlanes(frame, refSpace);
        meshCount = updateMeshes(frame, refSpace);
        depthOn = false;
        if (s.enabledFeatures && s.enabledFeatures.includes('depth-sensing')) {
          try {
            const pose = frame.getViewerPose(refSpace);
            if (pose && pose.views && pose.views[0]) depthOn = updateDepth(pose.views[0], frame);
          } catch (e) { depthOn = false; }
        }
        ensureHitTest(s);
        if (hitTestSource) {
          try { lastHits = frame.getHitTestResults(hitTestSource); } catch (e) { lastHits = []; }
        }
        if (platform.anchor && frame.getAnchorPose) {
          const ap = frame.getAnchorPose(platform.anchor, refSpace);
          if (ap && platform.group) {
            platform.group.position.copy(ap.transform.position);
            platform.group.quaternion.copy(ap.transform.orientation);
          }
        }
      }
      updateOrbs(dt);

      panelTimer -= dt;
      if (panelTimer <= 0) {
        panelTimer = 0.12;
        const lines = [];
        if (!presenting) {
          lines.push('!not presenting — tap "Enter AR" for passthrough scan');
          lines.push('');
          lines.push('in AR: look around to scan the room; detected');
          lines.push('planes/meshes/depth render live. Pull the trigger');
          lines.push('aimed at a surface to place the platform, then');
          lines.push('trigger again to spawn orbs that bounce on it.');
        } else if (!isAR) {
          lines.push('!this is a VR (opaque) session — use "Enter AR"');
          lines.push('for the passthrough room scan.');
        } else {
          const labelStr = Object.entries(planeInfo.labels).map(([k, n]) => `${k}:${n}`).join(' ');
          lines.push(`planes ${planeInfo.count}${labelStr ? '  (' + labelStr + ')' : ''}   meshes ${meshCount}`);
          lines.push(`depth point cloud: ${depthOn ? 'on (' + depthCount + ' pts)' : 'off'}   hit-test: ${hitTestSource ? 'ready' : '…'}`);
          lines.push(`platform: ${platform.placed ? (platform.anchor ? 'anchored' : 'placed') : 'not placed'}`);
          lines.push(platform.placed ? '!trigger: spawn orb on platform' : '!trigger on a real surface: place platform');
          lines.push(`orbs ${orbs.length}/${MAX_ORBS}`);
        }
        lines.push('');
        lines.push(`fps ${fps.toFixed(0)}`);
        drawPanel(lines);
      }
    });

    onUnmount(() => {
      controllers.forEach((c) => c.removeEventListener('selectstart', onTrigger));
      renderer.domElement.removeEventListener('click', onTrigger);
      for (const [, e] of planeEntries) {
        if (e.mesh) { e.mesh.geometry.dispose(); e.mesh.material.dispose(); }
        if (e.line) { e.line.geometry.dispose(); e.line.material.dispose(); }
      }
      for (const [, e] of meshEntries) {
        if (e.points) { e.points.geometry.dispose(); e.points.material.dispose(); }
      }
      if (depthPoints) depthPoints.geometry.dispose();
      panelTex.dispose();
    });
  }
});
