/** 3D markers: tour gates (a ring with a beam down to the water) and landing buoys. */
import {
  CylinderGeometry, Group, Mesh, MeshBasicMaterial, MeshLambertMaterial, RingGeometry, SphereGeometry, TorusGeometry,
} from 'three';

export const GATE_RADIUS = 45;

const NEXT = 0xfbbf24;
const LATER = 0xffffff;

export interface Gate {
  group: Group;
  setState(state: 'next' | 'later' | 'passed'): void;
}

/**
 * A gate of `radius` centred at (x, y, z), facing travel along compass `heading` (rad), with a faint
 * beam down to `surface` so it can be spotted from far off. Not fogged, so the next gate stands out.
 */
export function gate(x: number, y: number, z: number, heading: number, surface: number, radius = GATE_RADIUS): Gate {
  const group = new Group();
  group.name = 'tour gate';
  const ringMat = new MeshBasicMaterial({ color: NEXT, fog: false, transparent: true, opacity: 0.95 });
  const ring = new Mesh(new TorusGeometry(radius, 1.8, 10, 64), ringMat);
  // Torus lies in its XY plane (faces ±z); turn it to face along the heading.
  ring.rotation.y = -heading;
  const beamHeight = Math.max(1, y - radius - surface);
  const beamMat = new MeshBasicMaterial({ color: NEXT, fog: false, transparent: true, opacity: 0.25, depthWrite: false });
  const beam = new Mesh(new CylinderGeometry(1.2, 1.2, beamHeight, 8, 1, true), beamMat);
  beam.position.y = -radius - beamHeight / 2;
  group.add(ring, beam);
  group.position.set(x, y, z);
  return {
    group,
    setState(state) {
      group.visible = state !== 'passed';
      const color = state === 'next' ? NEXT : LATER;
      ringMat.color.setHex(color);
      beamMat.color.setHex(color);
      ringMat.opacity = state === 'next' ? 0.95 : 0.45;
      beamMat.opacity = state === 'next' ? 0.3 : 0.12;
    },
  };
}

/**
 * Landing markers on the water at `level`: a floating ring on the mark and two rows of buoys
 * marking a 30 m lane along compass `heading` (rad) from the mark.
 */
export function landingMarkers(x: number, z: number, heading: number, level: number): Group {
  const group = new Group();
  group.name = 'landing markers';
  const fx = Math.sin(heading), fz = -Math.cos(heading); // along the landing direction
  const rx = -fz, rz = fx; // to the right of it
  const buoy = new SphereGeometry(1.3, 12, 8);
  const orange = new MeshLambertMaterial({ color: 0xf97316 });
  for (const along of [-120, -60, 0, 60, 120, 180]) {
    for (const side of [-15, 15]) {
      const b = new Mesh(buoy, orange);
      b.position.set(x + fx * along + rx * side, level + 0.4, z + fz * along + rz * side);
      group.add(b);
    }
  }
  const mark = new Mesh(new RingGeometry(9, 11, 40), new MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.85 }));
  mark.rotation.x = -Math.PI / 2;
  mark.position.set(x, level + 0.15, z);
  group.add(mark);
  return group;
}

/** Remove a marker group from its parent and free its GPU buffers. */
export function disposeGroup(group: Group): void {
  group.removeFromParent();
  group.traverse((o) => {
    const m = o as Mesh;
    if (m.isMesh) {
      m.geometry.dispose();
      const mat = m.material;
      (Array.isArray(mat) ? mat : [mat]).forEach((x) => x.dispose());
    }
  });
}
