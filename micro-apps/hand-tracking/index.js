import { defineApp } from '../../sdk/subako.js';

// Hand Lab — WebXR hand-tracking test rig.
// Renders a live skeleton per tracked hand, classifies pinch / open / fist
// gestures, shows a readout panel, and lets you pinch-drag (and throw) a gold orb.

const FINGERS = ['thumb', 'index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'];
const PART_ORDER = ['metacarpal', 'proximal', 'middle', 'distal', 'tip'];
const HAND_COLORS = { left: 0x6f9fff, right: 0x9fe8a9 };
const PINCH_DIST = 0.03;      // thumb-tip to index-tip distance that counts as a pinch
const CURL_ANGLE = (65 * Math.PI) / 180; // finger counts as curled below this joint angle
const GRAB_DIST = 0.12;       // pinch midpoint this close to the orb grabs it
const MAX_JOINTS = 25;

export default defineApp({
  mount({ THREE, scene, group, renderer, onFrame, onUnmount }) {
    const rigs = {}; // handedness -> rig
    const v1 = new THREE.Vector3();
    const v2 = new THREE.Vector3();

    // ---- readout panel -------------------------------------------------
    const panelCanvas = document.createElement('canvas');
    panelCanvas.width = 1024;
    panelCanvas.height = 560;
    const panelCtx = panelCanvas.getContext('2d');
    const panelTex = new THREE.CanvasTexture(panelCanvas);
    const panel = new THREE.Mesh(
      new THREE.PlaneGeometry(1.7, 0.93),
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
      panelCtx.fillText('HAND LAB — hand tracking test', 28, 48);
      panelCtx.font = '25px ui-monospace, monospace';
      lines.forEach((line, i) => {
        panelCtx.fillStyle = line.startsWith('!') ? '#ffd166' : '#c3cff2';
        panelCtx.fillText(line.replace(/^!/, ''), 28, 92 + i * 34);
      });
      panelTex.needsUpdate = true;
    }
    drawPanel(['starting…']);

    // ---- pinch-drag orb -------------------------------------------------
    const orb = new THREE.Mesh(
      new THREE.SphereGeometry(0.045, 24, 24),
      new THREE.MeshStandardMaterial({ color: 0xffd166, roughness: 0.25, metalness: 0.3, emissive: 0x000000 })
    );
    orb.position.set(0, 1.4, -1.2);
    group.add(orb);
    const orbVel = new THREE.Vector3();
    let grabbedBy = null; // handedness
    const orbPrev = new THREE.Vector3().copy(orb.position);
    const grabVel = new THREE.Vector3();
    const GRAVITY = -4.5;

    // ---- hand rigs ------------------------------------------------------
    function makeRig(handedness) {
      const color = HAND_COLORS[handedness] || 0xffffff;
      const handGroup = new THREE.Group();
      group.add(handGroup);
      const joints = new Map(); // name -> mesh
      const rig = {
        handedness,
        color,
        group: handGroup,
        joints,
        bones: null,       // LineSegments
        bonePairs: [],
        pinchLine: null,
        pinchDist: null,
        pinching: false,
        gesture: '—',
        midpoint: new THREE.Vector3(),
        jointCount: 0
      };

      const jointGeo = new THREE.SphereGeometry(0.008, 12, 12);
      const jointMat = new THREE.MeshBasicMaterial({ color });
      for (let i = 0; i < MAX_JOINTS; i++) {
        const m = new THREE.Mesh(jointGeo, jointMat.clone());
        m.visible = false;
        handGroup.add(m);
      }
      rig.pool = [...handGroup.children];

      const pinchMat = new THREE.LineBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.9 });
      rig.pinchLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
        pinchMat
      );
      rig.pinchLine.visible = false;
      rig.pinchLine.frustumCulled = false;
      group.add(rig.pinchLine);
      return rig;
    }

    function buildRigSkeleton(rig, hand) {
      // Enumerate joint names from the XRHand map-like, then chain them per finger.
      const names = new Set();
      hand.forEach((_space, name) => names.add(name));
      rig.jointCount = names.size;

      let i = 0;
      for (const name of names) {
        if (i >= rig.pool.length) break;
        rig.joints.set(name, rig.pool[i++]);
      }

      const pairs = [];
      for (const finger of FINGERS) {
        const chain = ['wrist', ...PART_ORDER
          .map((p) => `${finger}-${p}`)
          .filter((n) => names.has(n))];
        for (let k = 0; k + 1 < chain.length; k++) pairs.push([chain[k], chain[k + 1]]);
      }
      rig.bonePairs = pairs;
      const pos = new Float32Array(pairs.length * 6);
      rig.bones = new THREE.LineSegments(
        new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3)),
        new THREE.LineBasicMaterial({ color: rig.color, transparent: true, opacity: 0.55 })
      );
      rig.bones.frustumCulled = false;
      group.add(rig.bones);
    }

    function fingerCurled(rig, finger, hand, frame, refSpace) {
      const meta = `${finger}-metacarpal`;
      const prox = `${finger}-proximal`;
      const tip = `${finger}-tip`;
      const sMeta = hand.get(meta);
      const sProx = hand.get(prox);
      const sTip = hand.get(tip);
      if (!sMeta || !sProx || !sTip) return false;
      const pMeta = frame.getJointPose ? frame.getJointPose(sMeta, refSpace) : frame.getPose(sMeta, refSpace);
      const pProx = frame.getJointPose ? frame.getJointPose(sProx, refSpace) : frame.getPose(sProx, refSpace);
      const pTip = frame.getJointPose ? frame.getJointPose(sTip, refSpace) : frame.getPose(sTip, refSpace);
      if (!pMeta || !pProx || !pTip) return false;
      v1.copy(pMeta.transform.position).sub(pProx.transform.position);
      v2.copy(pTip.transform.position).sub(pProx.transform.position);
      if (v1.lengthSq() < 1e-8 || v2.lengthSq() < 1e-8) return false;
      return v1.angleTo(v2) < CURL_ANGLE;
    }

    function updateHand(rig, source, frame, refSpace, dt) {
      const hand = source.hand;
      if (!rig.bones) buildRigSkeleton(rig, hand);
      rig.group.visible = true;

      const positions = {};
      hand.forEach((space, name) => {
        const pose = frame.getJointPose ? frame.getJointPose(space, refSpace) : frame.getPose(space, refSpace);
        const mesh = rig.joints.get(name);
        if (!pose || !mesh) return;
        mesh.visible = true;
        mesh.position.copy(pose.transform.position);
        positions[name] = mesh.position;
      });
      // hide pooled joints that had no pose this frame
      for (const [name, mesh] of rig.joints) {
        if (!positions[name]) mesh.visible = false;
      }

      // bones
      const posAttr = rig.bones.geometry.getAttribute('position');
      rig.bonePairs.forEach(([a, b], k) => {
        const pa = positions[a] || rig.joints.get(a)?.position || v1.set(0, 0, 0);
        const pb = positions[b] || rig.joints.get(b)?.position || v1.set(0, 0, 0);
        posAttr.setXYZ(k * 2, pa.x, pa.y, pa.z);
        posAttr.setXYZ(k * 2 + 1, pb.x, pb.y, pb.z);
      });
      posAttr.needsUpdate = true;

      // pinch
      const thumbTip = positions['thumb-tip'];
      const indexTip = positions['index-finger-tip'];
      if (thumbTip && indexTip) {
        rig.pinchDist = thumbTip.distanceTo(indexTip);
        rig.pinching = rig.pinchDist < PINCH_DIST;
        rig.midpoint.addVectors(thumbTip, indexTip).multiplyScalar(0.5);
        rig.pinchLine.visible = rig.pinching;
        const p = rig.pinchLine.geometry.getAttribute('position');
        p.setXYZ(0, thumbTip.x, thumbTip.y, thumbTip.z);
        p.setXYZ(1, indexTip.x, indexTip.y, indexTip.z);
        p.needsUpdate = true;
        for (const [name, mesh] of rig.joints) {
          const isTip = name === 'thumb-tip' || name === 'index-finger-tip';
          mesh.material.color.setHex(rig.pinching && isTip ? 0xffd166 : rig.color);
          const s = rig.pinching && isTip ? 1.8 : 1;
          mesh.scale.set(s, s, s);
        }
      } else {
        rig.pinching = false;
        rig.pinchLine.visible = false;
      }

      // gesture: pinch wins, then fist if all four fingers curled, else open/partial
      const curled = FINGERS.slice(1).map((f) => fingerCurled(rig, f, hand, frame, refSpace));
      if (rig.pinching) rig.gesture = 'PINCH';
      else if (curled.every(Boolean)) rig.gesture = 'FIST';
      else if (curled.some(Boolean)) rig.gesture = 'PARTIAL';
      else rig.gesture = 'OPEN';
    }

    // ---- frame loop ------------------------------------------------------
    let fps = 0;
    let panelTimer = 0;
    onFrame((dt) => {
      const t = performance.now() / 1000;
      if (dt > 0) fps = fps * 0.9 + (1 / dt) * 0.1;

      const session = renderer.xr.getSession();
      const presenting = renderer.xr.isPresenting;
      const frame = renderer.xr.getFrame ? renderer.xr.getFrame() : null;
      const refSpace = renderer.xr.getReferenceSpace ? renderer.xr.getReferenceSpace() : null;

      const seen = new Set();
      if (presenting && session && frame && refSpace) {
        for (const source of session.inputSources) {
          if (!source.hand || !source.handedness) continue;
          seen.add(source.handedness);
          const rig = rigs[source.handedness] || (rigs[source.handedness] = makeRig(source.handedness));
          updateHand(rig, source, frame, refSpace, dt);
        }
      }
      for (const key of Object.keys(rigs)) {
        if (!seen.has(key)) rigs[key].group.visible = false;
      }

      // orb: pinch-grab follows the pinch midpoint, release throws
      let pinchMid = null;
      let pinchHand = null;
      for (const key of Object.keys(rigs)) {
        const rig = rigs[key];
        if (rig.pinching && rig.pinchLine.visible) { pinchMid = rig.midpoint; pinchHand = key; }
      }
      if (pinchMid && !grabbedBy && pinchMid.distanceTo(orb.position) < GRAB_DIST) {
        grabbedBy = pinchHand;
      }
      if (grabbedBy) {
        const rig = rigs[grabbedBy];
        if (rig && rig.pinching) {
          grabVel.copy(pinchMid).sub(orbPrev).multiplyScalar(dt > 0 ? 1 / dt : 0);
          orb.position.copy(pinchMid);
          orb.material.emissive.setHex(0x554411);
        } else {
          grabbedBy = null; // released
          orbVel.copy(grabVel);
          orb.material.emissive.setHex(0x000000);
        }
      } else {
        orbVel.y += GRAVITY * dt;
        orb.position.addScaledVector(orbVel, dt);
        if (orb.position.y < 0.045) {
          orb.position.y = 0.045;
          orbVel.y = Math.abs(orbVel.y) * 0.55;
          orbVel.x *= 0.98;
          orbVel.z *= 0.98;
          if (orbVel.y < 0.4) orbVel.y = 0;
        }
        orb.material.emissive.setHex(0x000000);
      }
      orbPrev.copy(orb.position);
      orb.rotation.y += dt * 2;

      // readout panel at ~8 Hz
      panelTimer -= dt;
      if (panelTimer <= 0) {
        panelTimer = 0.12;
        const fmt = (d) => (d == null ? '  —  ' : d.toFixed(3) + 'm');
        const lines = [];
        if (!presenting) {
          lines.push('!not in VR — tap "Enter VR" to test hand tracking');
          lines.push('');
          lines.push('in VR this panel shows live joint data per hand.');
        } else if (!seen.size) {
          lines.push('!session active but no hand input sources');
          lines.push('hand tracking may be off in the browser settings,');
          lines.push('or the headset cameras are covered.');
        } else {
          for (const key of ['left', 'right']) {
            const rig = rigs[key];
            if (!rig || !seen.has(key)) { lines.push(`${key.padEnd(5)} no hand`); continue; }
            lines.push(
              `${key.padEnd(5)} ${String(rig.jointCount).padStart(2)} joints  pinch ${fmt(rig.pinchDist)}${rig.pinching ? ' PINCH' : ''}  ${rig.gesture}`
            );
          }
          lines.push('');
          lines.push(grabbedBy ? `!orb grabbed by ${grabbedBy} hand — release to throw` : 'pinch near the gold orb to grab it');
        }
        lines.push('');
        lines.push(`fps ${fps.toFixed(0)}`);
        drawPanel(lines);
      }
    });

    onUnmount(() => {
      for (const key of Object.keys(rigs)) {
        const rig = rigs[key];
        if (rig.bones) { rig.bones.geometry.dispose(); rig.bones.material.dispose(); }
        for (const m of rig.pool) m.material.dispose();
        rig.pinchLine.geometry.dispose();
        rig.pinchLine.material.dispose();
      }
      panelTex.dispose();
    });
  }
});
