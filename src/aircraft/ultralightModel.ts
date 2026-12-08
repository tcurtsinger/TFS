/**
 * Low-poly procedural float ultralight: high wing on a tube boom, open seat, pusher engine,
 * twin floats. Built around the CG at the origin (+x right, +y up, -z forward).
 */
import {
  BoxGeometry, CapsuleGeometry, CircleGeometry, CylinderGeometry, DoubleSide, Group, Mesh,
  MeshLambertMaterial, MeshStandardMaterial, SphereGeometry, Vector3, type Material, type Object3D,
} from 'three';

export interface UltralightModel {
  root: Group;
  /** angle: blade rotation, rad. speed: 0..1 of max rpm (blurs the blades into a disc). */
  setPropeller(angle: number, speed: number): void;
}

const fabric = new MeshLambertMaterial({ color: 0xf4f1e8, side: DoubleSide });
const trim = new MeshLambertMaterial({ color: 0xd2452b });
const tube = new MeshStandardMaterial({ color: 0xb8bec6, metalness: 0.7, roughness: 0.35 });
const dark = new MeshLambertMaterial({ color: 0x2b2d31 });
const floatMat = new MeshLambertMaterial({ color: 0xf2c230 });
const pilotMat = new MeshLambertMaterial({ color: 0x3d5a80 });
const helmet = new MeshLambertMaterial({ color: 0xffffff });
const blur = new MeshLambertMaterial({ color: 0x222222, transparent: true, opacity: 0.18, side: DoubleSide });

/** A thin tube between two body-space points. */
function strut(a: Vector3, b: Vector3, radius = 0.025, mat: Material = tube): Mesh {
  const len = a.distanceTo(b);
  const m = new Mesh(new CylinderGeometry(radius, radius, len, 6), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return m;
}

function box(w: number, h: number, d: number, mat: Material, x = 0, y = 0, z = 0): Mesh {
  const m = new Mesh(new BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}

export function buildUltralightModel(): UltralightModel {
  const root = new Group();
  root.name = 'ultralight';
  const add = (...o: Object3D[]) => root.add(...o);
  const v = (x: number, y: number, z: number) => new Vector3(x, y, z);

  // Wing: two panels with a little dihedral, red tips.
  for (const side of [-1, 1]) {
    const panel = new Group();
    panel.add(box(4.6, 0.08, 1.5, fabric, side * 2.4, 0, 0));
    panel.add(box(0.4, 0.09, 1.52, trim, side * 4.8, 0, 0));
    panel.position.set(0, 1.3, 0);
    panel.rotation.z = side * 0.04;
    add(panel);
    // Lift struts from the keel to mid-span.
    add(strut(v(side * 0.15, -0.35, -0.4), v(side * 2.6, 1.22, -0.4)));
    add(strut(v(side * 0.15, -0.35, 0.3), v(side * 2.6, 1.22, 0.4)));
  }

  // Keel tube, boom to the tail, king post.
  add(strut(v(0, -0.4, -1.9), v(0, -0.4, 0.6), 0.04));
  add(strut(v(0, 1.25, 0.2), v(0, 0.45, 4.2), 0.045));
  add(strut(v(0, -0.4, 0.6), v(0, 0.45, 4.2), 0.03));
  add(strut(v(0, -0.4, -1.2), v(0, 1.25, -0.4), 0.03));

  // Tail: stabilizer + elevator, fin + rudder.
  add(box(2.8, 0.05, 0.55, fabric, 0, 0.45, 3.95));
  add(box(2.8, 0.05, 0.35, trim, 0, 0.45, 4.4));
  add(box(0.05, 1.0, 0.6, fabric, 0, 0.95, 4.0));
  add(box(0.05, 1.1, 0.4, trim, 0, 1.0, 4.45));

  // Seat and pilot, open frame with a small windscreen.
  add(box(0.5, 0.08, 0.5, dark, 0, -0.32, -0.8));
  add(box(0.5, 0.6, 0.08, dark, 0, 0.0, -0.55));
  const body = new Mesh(new CapsuleGeometry(0.2, 0.45, 4, 8), pilotMat);
  body.position.set(0, 0.0, -0.85);
  add(body);
  const head = new Mesh(new SphereGeometry(0.15, 12, 8), helmet);
  head.position.set(0, 0.42, -0.9);
  add(head);
  const screen = new Mesh(new CircleGeometry(0.35, 16, 0, Math.PI), blur);
  screen.position.set(0, -0.1, -1.65);
  screen.rotation.x = -0.35;
  add(screen);

  // Engine under the wing, pusher prop behind it.
  add(box(0.45, 0.4, 0.6, dark, 0, 0.75, 0.35));
  const prop = new Group();
  prop.position.set(0, 0.75, 0.75);
  const blades = box(1.5, 0.12, 0.03, dark);
  const disc = new Mesh(new CircleGeometry(0.75, 24), blur);
  prop.add(blades, disc);
  add(prop);

  // Floats with spreader bars and struts.
  for (const side of [-1, 1]) {
    const f = new Mesh(new CapsuleGeometry(0.22, 3.3, 4, 10), floatMat);
    f.rotation.x = Math.PI / 2;
    f.scale.set(1, 1, 0.8);
    f.position.set(side * 1.0, -1.1, -0.05);
    add(f);
    add(strut(v(side * 1.0, -0.9, -1.0), v(side * 0.1, -0.4, -1.0), 0.03));
    add(strut(v(side * 1.0, -0.9, 0.5), v(side * 0.1, -0.4, 0.5), 0.03));
  }
  add(strut(v(-1, -0.9, -1.0), v(1, -0.9, -1.0), 0.025));
  add(strut(v(-1, -0.9, 0.5), v(1, -0.9, 0.5), 0.025));

  root.traverse((o) => {
    o.castShadow = true;
  });

  return {
    root,
    setPropeller(angle, speed) {
      prop.rotation.z = angle;
      const fast = speed > 0.4;
      blades.visible = !fast;
      disc.visible = fast || speed > 0.25;
    },
  };
}
