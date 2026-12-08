import { loadingDone, loadingFailed, loadingProgress } from './hud/loading';
import { Scene, Vector2, WebGLRenderer, ACESFilmicToneMapping, SRGBColorSpace } from 'three';
import type { GameContext } from './core/contracts';
import { startLoop } from './core/loop';
import { LakeTravisWorld } from './world/lakeTravisWorld';
import { FloatUltralight, START } from './aircraft/floatUltralight';
import { LakeWeather } from './weather/lakeWeather';
import { onSettingsChange, settings } from './core/settings';
import { FlightAudio } from './audio/flightAudio';
import { Spray } from './effects/spray';
import { ThermalClouds } from './effects/clouds';
import { GameInput } from './input/gameInput';
import { FlightCameras } from './camera/flightCameras';
import { GameHud } from './hud/gameHud';
import { Activities } from './activities/activities';
import './style.css';

const app = document.getElementById('app')!;
const hudRoot = document.getElementById('hud')!;

const renderer = new WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = SRGBColorSpace;
renderer.toneMapping = ACESFilmicToneMapping;
app.appendChild(renderer.domElement);

const scene = new Scene();
loadingProgress(null, 'Loading the lake…');
const world = await LakeTravisWorld.load(scene, renderer, { preloadAt: START, onProgress: loadingProgress }).catch((err: unknown) => {
  loadingFailed(err);
  throw err;
});
const aircraft = new FloatUltralight(world);
scene.add(aircraft.object3d);

const input = new GameInput(renderer.domElement);
// Wind, gusts and thermals follow the pause-screen settings.
const weather = new LakeWeather(world, settings);
onSettingsChange((s) => weather.configure(s));
const activities = new Activities(scene, world, aircraft, weather);
// Aerial photos or painted ground, from the pause screen.
world.setGroundLook(settings.ground);
onSettingsChange((s) => world.setGroundLook(s.ground));

const cameras = new FlightCameras(input.look, world);
const ctx: GameContext = {
  scene,
  world,
  weather,
  aircraft,
  input,
  cameraRig: cameras,
  hud: new GameHud(hudRoot, input, world, aircraft, activities, weather, cameras.camera),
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
loadingDone();

const audio = new FlightAudio();
const spray = new Spray();
const bufferSize = new Vector2();
scene.add(spray.object);
// Cumulus over the stronger thermals (they show where the lift is).
const clouds = new ThermalClouds(weather);
scene.add(clouds.object);
if (import.meta.env.DEV) Object.assign(window, { tfsAudio: audio, tfsClouds: clouds });

// Start paused: the HUD shows the start screen until the player starts flying.
let paused = true;
// A hidden tab stops the frames, and the flight would carry straight on when the player comes back:
// pause instead (the action is taken on the first frame back, before any physics runs).
document.addEventListener('visibilitychange', () => {
  if (document.hidden && !paused) input.trigger('togglePause');
});
let fps = 60;

startLoop({
  frame(dt) {
    ctx.aircraft.clearEvents();
    ctx.input.update(dt);
    const a = ctx.input.actions;
    if (a.togglePause) paused = !paused;
    // Reset restarts the current activity (or the default start in free flight).
    if (a.reset) activities.restart();
    if (a.cycleCamera) ctx.cameraRig.cycle();
    if (dt > 0) fps += (1 / dt - fps) * 0.05;
  },
  step(dt) {
    if (paused) return;
    ctx.weather.step(dt);
    ctx.aircraft.step(dt, ctx.input.controls, ctx.world, ctx.weather);
  },
  render(alpha, dt) {
    ctx.aircraft.interpolate(paused ? 1 : alpha);
    activities.update(dt, paused);
    ctx.cameraRig.update(dt, ctx.aircraft, paused);
    ctx.world.update(dt, ctx.cameraRig.camera);
    clouds.update(dt, ctx.cameraRig.camera.position);
    audio.update(ctx.aircraft, paused, dt);
    spray.update(dt, ctx.aircraft, ctx.world, paused);
    spray.setView(renderer.getDrawingBufferSize(bufferSize).y, ctx.cameraRig.camera.fov);
    ctx.hud.update(ctx.aircraft.state, { paused, cameraMode: ctx.cameraRig.mode, fps });
    renderer.render(ctx.scene, ctx.cameraRig.camera);
  },
});
