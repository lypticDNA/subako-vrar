import { defineApp } from '../../sdk/subako.js';

export default defineApp({
  mount({ THREE, group, onFrame }) {
    const mesh = new THREE.Mesh(
      new THREE.TorusKnotGeometry(0.3, 0.09, 96, 16),
      new THREE.MeshStandardMaterial({ color: 0x6f9fff, roughness: 0.35, metalness: 0.1 })
    );
    mesh.position.set(0, 1.5, -2.2);
    group.add(mesh);

    const light = new THREE.PointLight(0x6f9fff, 8, 6);
    light.position.set(0, 1.9, -2.2);
    group.add(light);

    onFrame((dt) => {
      mesh.rotation.y += dt * 0.8;
      mesh.rotation.x += dt * 0.4;
    });
  }
});
