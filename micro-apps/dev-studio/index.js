import { defineApp } from '../../sdk/subako.js';

const STARTER = [
  'const m = new THREE.Mesh(',
  '  new THREE.BoxGeometry(0.4, 0.4, 0.4),',
  '  new THREE.MeshStandardMaterial({ color: 0xff8866 })',
  ');',
  'm.position.set(0, 1.5, -2);',
  'group.add(m);',
  'onFrame(dt => { m.rotation.y += dt; });'
].join('\n');

export default defineApp({
  mount({ THREE, scene, group, onFrame, controllers }) {
    let code = STARTER;
    const logs = ['dev-studio ready — type JS, press RUN'];
    let callbacks = [];
    let liveGroup = null;

    const consoleCanvas = document.createElement('canvas');
    consoleCanvas.width = 1024;
    consoleCanvas.height = 620;
    const consoleTex = new THREE.CanvasTexture(consoleCanvas);
    const consolePanel = new THREE.Mesh(
      new THREE.PlaneGeometry(2.4, 1.46),
      new THREE.MeshBasicMaterial({ map: consoleTex })
    );
    consolePanel.position.set(0, 1.8, -1.6);
    group.add(consolePanel);

    const kb = new THREE.Group();
    kb.position.set(0, 0.92, -1.6);
    group.add(kb);

    const keyMeshes = [];

    function makeKey(label, action, x, y, w) {
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 128;
      const g = c.getContext('2d');
      g.fillStyle = action === 'run' ? '#274a2a' : '#1a2340';
      g.beginPath();
      g.roundRect(4, 4, 120, 120, 14);
      g.fill();
      g.strokeStyle = '#3a4a6b';
      g.lineWidth = 4;
      g.stroke();
      g.fillStyle = '#e6ecff';
      g.font = 'bold 52px system-ui, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(label, 64, 70);
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(w, 0.08),
        new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true })
      );
      mesh.position.set(x, y, 0);
      mesh.userData = { label, action };
      kb.add(mesh);
      keyMeshes.push(mesh);
    }

    const KEY = 0.085;
    const STEP = KEY + 0.008;
    const ROWS = ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];
    ROWS.forEach((row, r) => {
      const chars = row.split('');
      const w = chars.length * STEP - 0.008;
      chars.forEach((ch, i) => makeKey(ch, 'char', -w / 2 + STEP / 2 + i * STEP, -r * STEP, KEY));
    });
    const extra = [
      { label: '<', action: 'back' },
      { label: 'SPC', action: 'space' },
      { label: 'CLR', action: 'clear' },
      { label: 'RUN', action: 'run' }
    ];
    const EW = 0.17;
    const EGAP = 0.012;
    const total = extra.length * EW + (extra.length - 1) * EGAP;
    extra.forEach((k, i) => makeKey(k.label, k.action, -total / 2 + EW / 2 + i * (EW + EGAP), -3 * STEP, EW));

    const raycaster = new THREE.Raycaster();
    const tmpMatrix = new THREE.Matrix4();

    function onSelect(event) {
      const controller = event.target;
      tmpMatrix.identity().extractRotation(controller.matrixWorld);
      raycaster.ray.origin.setFromMatrixPosition(controller.matrixWorld);
      raycaster.ray.direction.set(0, 0, -1).applyMatrix4(tmpMatrix);
      const hits = raycaster.intersectObjects(keyMeshes, false);
      if (hits.length) press(hits[0].object.userData);
    }
    controllers.forEach((c) => c.addEventListener('selectstart', onSelect));

    function press(key) {
      if (key.action === 'back') code = code.slice(0, -1);
      else if (key.action === 'clear') code = '';
      else if (key.action === 'space') code += ' ';
      else if (key.action === 'run') run();
      else code += key.label;
      draw();
    }

    function log(line) {
      logs.push(line);
      if (logs.length > 14) logs.shift();
      draw();
    }

    function draw() {
      const ctx = consoleCanvas.getContext('2d');
      ctx.fillStyle = '#0a0d18';
      ctx.fillRect(0, 0, consoleCanvas.width, consoleCanvas.height);
      ctx.strokeStyle = '#3a4a6b';
      ctx.lineWidth = 3;
      ctx.strokeRect(2, 2, consoleCanvas.width - 4, consoleCanvas.height - 4);
      ctx.font = '22px monospace';
      let y = 38;
      for (const line of logs) {
        ctx.fillStyle = line.startsWith('ERR') ? '#ff8080' : '#9fe8a9';
        ctx.fillText(line.slice(0, 66), 20, y);
        y += 30;
      }
      ctx.fillStyle = '#e6ecff';
      ctx.fillText(('> ' + code).slice(-66), 20, consoleCanvas.height - 22);
      consoleTex.needsUpdate = true;
    }

    function run() {
      try {
        if (liveGroup) {
          group.remove(liveGroup);
          liveGroup.traverse((obj) => {
            if (obj.geometry) obj.geometry.dispose();
            if (obj.material) obj.material.dispose();
          });
        }
        liveGroup = new THREE.Group();
        group.add(liveGroup);
        callbacks = [];
        const api = {
          THREE,
          scene,
          group: liveGroup,
          onFrame(cb) { callbacks.push(cb); }
        };
        const fn = new Function('api', 'const { THREE, scene, group, onFrame } = api;\n' + code);
        fn(api);
        log('OK ran, hot-reloaded');
      } catch (err) {
        log('ERR ' + err.message);
      }
      draw();
    }

    const panel = document.createElement('div');
    panel.style.cssText =
      'position:fixed;right:8px;top:8px;width:360px;z-index:20;' +
      'background:rgba(10,13,24,0.95);border:1px solid #3a4a6b;border-radius:8px;' +
      'padding:8px;color:#cfd8ff;font:12px system-ui,sans-serif;';
    const title = document.createElement('div');
    title.textContent = 'dev-studio (2D editor — edits hot-reload in VR)';
    title.style.cssText = 'margin-bottom:6px;color:#8fa0d0;';
    const ta = document.createElement('textarea');
    ta.value = code;
    ta.style.cssText =
      'width:100%;height:190px;background:#0a0d18;color:#cfd8ff;border:1px solid #3a4a6b;' +
      'border-radius:4px;font:12px monospace;padding:4px;box-sizing:border-box;';
    ta.addEventListener('input', () => { code = ta.value; draw(); });
    const btn = document.createElement('button');
    btn.textContent = 'Run (hot-reload)';
    btn.style.cssText =
      'margin-top:6px;padding:6px 12px;background:#274a2a;color:#e6ecff;border:1px solid #3a6b3a;' +
      'border-radius:6px;cursor:pointer;';
    btn.addEventListener('click', () => { code = ta.value; run(); });
    panel.append(title, ta, btn);
    document.body.appendChild(panel);

    onFrame((dt, t) => {
      for (const cb of callbacks) cb(dt, t);
    });

    draw();
  }
});
