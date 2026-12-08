import { Scene, WebGLRenderer, ACESFilmicToneMapping, SRGBColorSpace } from 'three';
import type { GameContext } from './core/contracts';
import { startLoop } from './core/loop';
import { PlaceholderWorld } from './world/placeholderWorld';
import { PlaceholderAircraft } from './aircraft/placeholderAircraft';
import { GameInput } from './input/gameInput';
import { FlightCameras } from './camera/flightCameras';
import { GameHud } from './hud/gameHud';
import './style.css';

const app = document.getElementById('app')!;
const hudRoot = document.getElementById('hud')!;

const renderer = new WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = SRGBColorSpace;
renderer.toneMapping = ACESFilmicToneMapping;
app.appendChild(renderer.domElement);

const scene = new Scene();
const world = new PlaceholderWorld(scene);
const aircraft = new PlaceholderAircraft(world);
scene.add(aircraft.object3d);

const input = new GameInput(renderer.domElement);
const ctx: GameContext = {
  scene,
  world,
  aircraft,
  input,
  cameraRig: new FlightCameras(input.look, world),
  hud: new GameHud(hudRoot, input),
};

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h);
  ctx.cameraRig.resize(w, h);
}
window.addEventListener('resize', resize);
resize();

// Start paused: the HUD shows the start screen until the player starts flying.
let paused = true;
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
