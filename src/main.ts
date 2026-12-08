import { Scene, WebGLRenderer, ACESFilmicToneMapping, SRGBColorSpace } from 'three';
import type { GameContext } from './core/contracts';
import { startLoop } from './core/loop';
import { LakeTravisWorld } from './world/lakeTravisWorld';
import { PlaceholderAircraft } from './aircraft/placeholderAircraft';
import { PlaceholderInput } from './input/placeholderInput';
import { PlaceholderCamera } from './camera/placeholderCamera';
import { PlaceholderHud } from './hud/placeholderHud';
import './style.css';

const app = document.getElementById('app')!;
const hudRoot = document.getElementById('hud')!;

const renderer = new WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = SRGBColorSpace;
renderer.toneMapping = ACESFilmicToneMapping;
app.appendChild(renderer.domElement);

const scene = new Scene();
const world = await LakeTravisWorld.load(scene, renderer);
const aircraft = new PlaceholderAircraft(world);
scene.add(aircraft.object3d);

const ctx: GameContext = {
  scene,
  world,
  aircraft,
  input: new PlaceholderInput(),
  cameraRig: new PlaceholderCamera(),
  hud: new PlaceholderHud(hudRoot),
};
// Dev builds only: reach the game from the browser console (window.tfs) to inspect or debug.
if (import.meta.env.DEV) Object.assign(window, { tfs: { ...ctx, renderer } });

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h);
  ctx.cameraRig.resize(w, h);
}
window.addEventListener('resize', resize);
resize();

let paused = false;
let fps = 60;

startLoop({
  frame(dt) {
    ctx.input.update(dt);
    const a = ctx.input.actions;
    if (a.togglePause) paused = !paused;
    if (a.reset) ctx.aircraft.reset(ctx.world);
    if (a.cycleCamera) ctx.cameraRig.cycle();
    if (dt > 0) fps += (1 / dt - fps) * 0.05;
  },
  step(dt) {
    if (!paused) ctx.aircraft.step(dt, ctx.input.controls, ctx.world);
  },
  render(alpha, dt) {
    ctx.aircraft.interpolate(paused ? 1 : alpha);
    ctx.cameraRig.update(dt, ctx.aircraft);
    ctx.world.update(dt, ctx.cameraRig.camera);
    ctx.hud.update(ctx.aircraft.state, { paused, cameraMode: ctx.cameraRig.mode, fps });
    renderer.render(ctx.scene, ctx.cameraRig.camera);
  },
});
