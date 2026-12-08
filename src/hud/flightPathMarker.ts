/**
 * Flight-path marker: where the aircraft is actually going over the ground, drawn over the 3D view.
 * Descending, it sits where the path meets the water or ground (aim it at the landing ring);
 * level or climbing, it marks the path's direction 3 km out. It takes in wind drift and sink,
 * which the nose doesn't show. Hidden on the water, when slow, or off the view.
 */
import { Vector3, type PerspectiveCamera } from 'three';
import type { Aircraft, World } from '../core/contracts';
import { FRAME_H, FRAME_W } from './glassHud';

/** How far ahead to look for the surface, and the step, m. */
const REACH = 3_000;
const STEP = 20;
/** Below this ground speed, m/s, the path means little. */
const MIN_SPEED = 5;

const _dir = new Vector3();
const _p = new Vector3();

/** Where a path from `from` along unit `dir` first meets the surface within REACH, or null. */
export function pathHitsSurface(world: Pick<World, 'heightAt' | 'waterLevelAt'>, from: Vector3, dir: Vector3, out: Vector3): Vector3 | null {
  if (dir.y >= 0) return null;
  const surface = (x: number, z: number) => Math.max(world.heightAt(x, z), world.waterLevelAt(x, z) ?? -Infinity);
  let prevGap = from.y - surface(from.x, from.z);
  if (prevGap <= 0) return out.copy(from);
  for (let d = STEP; d <= REACH; d += STEP) {
    out.copy(from).addScaledVector(dir, d);
    const gap = out.y - surface(out.x, out.z);
    if (gap <= 0) {
      // Between the last two samples: where the gap crosses zero.
      const back = (STEP * -gap) / (prevGap - gap);
      return out.addScaledVector(dir, -back);
    }
    prevGap = gap;
  }
  return null;
}

export class FlightPathMarker {
  private readonly el: SVGSVGElement;
  private shown = false;

  constructor(
    frame: HTMLElement,
    private readonly world: World,
    private readonly camera: PerspectiveCamera,
  ) {
    this.el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    this.el.setAttribute('class', 'g-svg g-fpm');
    this.el.setAttribute('width', '1');
    this.el.setAttribute('height', '1');
    this.el.innerHTML = `<circle r="8"/><path d="M-8 0 H-21 M8 0 H21 M0 -8 V-16"/>`;
    this.el.style.display = 'none';
    frame.appendChild(this.el);
  }

  update(aircraft: Aircraft): void {
    const s = aircraft.state;
    const speed = s.velocity.length();
    let visible = !s.crashed && !s.onGround && speed > MIN_SPEED;
    if (visible) {
      const from = aircraft.object3d.position;
      _dir.copy(s.velocity).divideScalar(speed);
      if (!pathHitsSurface(this.world, from, _dir, _p)) _p.copy(from).addScaledVector(_dir, REACH);
      // The camera has moved this frame but its matrices are only refreshed at render.
      this.camera.updateMatrixWorld();
      _p.project(this.camera);
      const w = window.innerWidth;
      const h = window.innerHeight;
      const k = Math.min(w / FRAME_W, h / FRAME_H);
      const fx = FRAME_W / 2 + (_p.x * w) / 2 / k;
      const fy = FRAME_H / 2 - (_p.y * h) / 2 / k;
      visible = _p.z < 1 && Math.abs(_p.x) < 1 && Math.abs(_p.y) < 1;
      if (visible) this.el.style.transform = `translate(${fx.toFixed(1)}px, ${fy.toFixed(1)}px)`;
    }
    if (visible !== this.shown) {
      this.shown = visible;
      this.el.style.display = visible ? '' : 'none';
    }
  }
}
