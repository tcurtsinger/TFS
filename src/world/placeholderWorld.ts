/**
 * PLACEHOLDER (owner: Snow). Procedural hills around a flat lake so other parts can be built and
 * tested before the real Lake Travis terrain lands. Replace with the baked-heightmap world.
 */
import {
  BufferAttribute, Color, DirectionalLight, Fog, HemisphereLight, Mesh, MeshLambertMaterial,
  MeshPhongMaterial, PlaneGeometry, Scene, type PerspectiveCamera,
} from 'three';
import type { World } from '../core/contracts';

const SIZE = 20_000;
const SEGMENTS = 256;
const WATER_LEVEL = 196;

export class PlaceholderWorld implements World {
  readonly bounds = { minX: -SIZE / 2, maxX: SIZE / 2, minZ: -SIZE / 2, maxZ: SIZE / 2 };

  constructor(scene: Scene) {
    scene.background = new Color(0x9cc7ee);
    scene.fog = new Fog(0x9cc7ee, 2_000, 14_000);
    scene.add(new HemisphereLight(0xdfefff, 0x5a5030, 1.2));
    const sun = new DirectionalLight(0xfff2dd, 2.0);
    sun.position.set(-3, 5, 2);
    scene.add(sun);

    const geo = new PlaneGeometry(SIZE, SIZE, SEGMENTS, SEGMENTS);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.getAttribute('position');
    const colors = new Float32Array(pos.count * 3);
    const c = new Color();
    for (let i = 0; i < pos.count; i++) {
      const h = this.heightAt(pos.getX(i), pos.getZ(i));
      pos.setY(i, h);
      if (h < WATER_LEVEL + 3) c.set(0xc8b48a);
      else if (h < 260) c.set(0x6f8f3a);
      else c.set(0x4f6b2e);
      colors.set([c.r, c.g, c.b], i * 3);
    }
    geo.setAttribute('color', new BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    scene.add(new Mesh(geo, new MeshLambertMaterial({ vertexColors: true })));

    const water = new Mesh(
      new PlaneGeometry(SIZE, SIZE).rotateX(-Math.PI / 2),
      new MeshPhongMaterial({ color: 0x2f6f8f, shininess: 80, transparent: true, opacity: 0.92 }),
    );
    water.position.y = WATER_LEVEL;
    scene.add(water);
  }

  heightAt(x: number, z: number): number {
    // A winding "river" valley below lake level, hills either side.
    const river = Math.abs(z - 2_000 * Math.sin(x / 2_500));
    const valley = Math.min(river / 1_200, 1);
    const hills = 40 * Math.sin(x / 700) * Math.cos(z / 900) + 25 * Math.sin((x + z) / 330);
    return 170 + valley * (90 + hills + 40);
  }

  waterLevelAt(x: number, z: number): number | null {
    return this.heightAt(x, z) < WATER_LEVEL ? WATER_LEVEL : null;
  }

  isWater(x: number, z: number): boolean {
    return this.waterLevelAt(x, z) !== null;
  }

  update(_dt: number, _camera: PerspectiveCamera): void {}
}
