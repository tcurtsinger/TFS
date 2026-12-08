/**
 * PLACEHOLDER (owner: Ziggy). Kinematic stand-in that fills every AircraftState field so the
 * HUD and cameras can be built now. Replaced by the 6-DOF ultralight flight model.
 */
import { BoxGeometry, Group, Mesh, MeshLambertMaterial, Quaternion, Vector3, Euler } from 'three';
import type { Aircraft, AircraftState, Controls, World } from '../core/contracts';

// Over Lake Travis just upstream (north-west) of Mansfield Dam, flying west up the lake.
const START = { x: -300, z: -600, altitudeMSL: 350, heading: Math.PI * 1.5 };

export class PlaceholderAircraft implements Aircraft {
  readonly object3d = new Group();
  readonly eyeOffset = new Vector3(0, 0.9, 0.2);
  readonly state: AircraftState = {
    position: new Vector3(), quaternion: new Quaternion(), velocity: new Vector3(),
    airspeed: 0, aoa: 0, sideslip: 0, altitudeMSL: 0, altitudeAGL: 0, verticalSpeed: 0,
    heading: 0, throttle: 0, rpm: 0, fuel: 1, stallWarning: false, onGround: false, crashed: false,
  };
  private prevPos = new Vector3();
  private prevQuat = new Quaternion();

  constructor(world: World) {
    const mat = new MeshLambertMaterial({ color: 0xf2c230 });
    const wing = new Mesh(new BoxGeometry(10, 0.1, 1.5), mat);
    wing.position.y = 1.2;
    const body = new Mesh(new BoxGeometry(0.6, 0.6, 5), new MeshLambertMaterial({ color: 0x888888 }));
    this.object3d.add(wing, body);
    this.reset(world);
  }

  reset(world: World): void {
    const s = this.state;
    s.position.set(START.x, START.altitudeMSL, START.z);
    // three.js forward is -z; compass heading clockwise from north => yaw = -heading.
    s.quaternion.setFromEuler(new Euler(0, -START.heading, 0, 'YXZ'));
    s.throttle = 0.6;
    s.fuel = 1;
    s.crashed = false;
    this.prevPos.copy(s.position);
    this.prevQuat.copy(s.quaternion);
    this.updateDerived(world);
    this.interpolate(1);
  }

  step(dt: number, c: Controls, world: World): void {
    const s = this.state;
    if (s.crashed) return;
    this.prevPos.copy(s.position);
    this.prevQuat.copy(s.quaternion);
    s.throttle = c.throttle;
    const rates = new Quaternion().setFromEuler(new Euler(c.pitch * 0.8 * dt, -c.yaw * 0.4 * dt, -c.roll * 1.2 * dt, 'YXZ'));
    s.quaternion.multiply(rates).normalize();
    const speed = 15 + c.throttle * 10;
    s.velocity.set(0, 0, -speed).applyQuaternion(s.quaternion);
    s.position.addScaledVector(s.velocity, dt);
    s.fuel = Math.max(0, s.fuel - c.throttle * dt / 3600);
    this.updateDerived(world);
    if (s.position.y < world.heightAt(s.position.x, s.position.z) + 0.5) s.crashed = true;
  }

  interpolate(alpha: number): void {
    this.object3d.position.lerpVectors(this.prevPos, this.state.position, alpha);
    this.object3d.quaternion.slerpQuaternions(this.prevQuat, this.state.quaternion, alpha);
  }

  private updateDerived(world: World): void {
    const s = this.state;
    s.airspeed = s.velocity.length();
    s.altitudeMSL = s.position.y;
    const { x, z } = s.position;
    s.altitudeAGL = s.position.y - (world.waterLevelAt(x, z) ?? world.heightAt(x, z));
    s.verticalSpeed = s.velocity.y;
    const fwd = new Vector3(0, 0, -1).applyQuaternion(s.quaternion);
    s.heading = (Math.atan2(fwd.x, -fwd.z) + Math.PI * 2) % (Math.PI * 2);
    s.rpm = 2_000 + s.throttle * 4_500;
    s.stallWarning = s.airspeed < 12;
  }
}
