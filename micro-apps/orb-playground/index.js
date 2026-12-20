import { defineApp } from '../../sdk/subako.js';

const COLORS = [0x6f9fff, 0xff8866, 0x9fe8a9, 0xffd166, 0xd0a2ff];

export default defineApp({
  mount({ THREE, scene, group, controllers, camera, renderer, onFrame, onUnmount }) {
    const orbs = [];
    const raycaster = new THREE.Raycaster();
    const tmpMatrix = new THREE.Matrix4();
    const GRAVITY = -4.5;
    const RESTITUTION = 0.55;
    const MAX_ORBS = 40;

    function spawnOrb(origin, direction) {
      const radius = 0.07 + Math.random() * 0.05;
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(radius, 24, 24),
        new THREE.MeshStandardMaterial({ color: COLORS[orbs.length % COLORS.length], roughness: 0.3 })
      );
      mesh.position.copy(origin).addScaledVector(direction, 0.6);
      group.add(mesh);
      const vel = direction.clone().multiplyScalar(5 + Math.random() * 2);
      vel.y += 2;
      orbs.push({ mesh, vel, radius });
      if (orbs.length > MAX_ORBS) {
        const old = orbs.shift();
        group.remove(old.mesh);
        old.mesh.geometry.dispose();
        old.mesh.material.dispose();
      }
    }

    function flingOrb(orb, direction) {
      orb.vel.copy(direction).multiplyScalar(7);
      orb.vel.y += 3;
    }

    function interact(origin, direction) {
      raycaster.ray.origin.copy(origin);
      raycaster.ray.direction.copy(direction).normalize();
      const hits = raycaster.intersectObjects(orbs.map((o) => o.mesh), false);
      if (hits.length) {
        const orb = orbs.find((o) => o.mesh === hits[0].object);
        if (orb) flingOrb(orb, raycaster.ray.direction);
      } else {
        spawnOrb(origin, direction);
      }
    }

    function onSelect(event) {
      const controller = event.target;
      tmpMatrix.identity().extractRotation(controller.matrixWorld);
      const origin = new THREE.Vector3().setFromMatrixPosition(controller.matrixWorld);
      const direction = new THREE.Vector3(0, 0, -1).applyMatrix4(tmpMatrix);
      interact(origin, direction);
    }
    controllers.forEach((c) => c.addEventListener('selectstart', onSelect));

    function onClick(event) {
      const ndc = new THREE.Vector2(
        (event.clientX / window.innerWidth) * 2 - 1,
        -(event.clientY / window.innerHeight) * 2 + 1
      );
      raycaster.setFromCamera(ndc, camera);
      interact(raycaster.ray.origin.clone(), raycaster.ray.direction.clone());
    }
    renderer.domElement.addEventListener('click', onClick);

    onUnmount(() => {
      controllers.forEach((c) => c.removeEventListener('selectstart', onSelect));
      renderer.domElement.removeEventListener('click', onClick);
    });

    onFrame((dt) => {
      for (const orb of orbs) {
        orb.vel.y += GRAVITY * dt;
        orb.mesh.position.addScaledVector(orb.vel, dt);
        if (orb.mesh.position.y < orb.radius) {
          orb.mesh.position.y = orb.radius;
          orb.vel.y = Math.abs(orb.vel.y) * RESTITUTION;
          orb.vel.x *= 0.98;
          orb.vel.z *= 0.98;
          if (orb.vel.y < 0.4) orb.vel.y = 0;
        }
        orb.mesh.rotation.x += dt * orb.vel.length();
      }
    });
  }
});
