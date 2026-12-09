import { loadingDone, loadingFailed, loadingProgress } from './hud/loading';
import { Scene, Vector2, WebGLRenderer, ACESFilmicToneMapping, SRGBColorSpace } from 'three';
import type { GameContext } from './core/contracts';
import { startLoop } from './core/loop';
import { LakeTravisWorld } from './world/lakeTravisWorld';
import { FloatUltralight, START } from './aircraft/floatUltralight';
import { LakeWeather } from './weather/lakeWeather';
import { onSettingsChange, settings } from './core/settings';
import { GRAPHICS, type GraphicsQuality } from './core/graphics';
import { FrameWatch, graphicsFor, rememberAutoLow } from './core/autoGraphics';
import { COLOR_SCHEMES } from './aircraft/colorSchemes';
import { FlightAudio } from './audio/flightAudio';
import { Spray } from './effects/spray';
import { AircraftShadow } from './effects/shadow';
import { ThermalClouds } from './effects/clouds';
import { Wake } from './effects/wake';
import { Boats } from './world/boats';
import { GameInput } from './input/gameInput';
import { FlightCameras } from './camera/flightCameras';
import { GameHud } from './hud/gameHud';
import { savePicture } from './hud/savePicture';
import { Activities } from './activities/activities';
import './style.css';

const app = document.getElementById('app')!;
const hudRoot = document.getElementById('hud')!;

const renderer = new WebGLRenderer({ antialias: true, logarithmicDepthBuffer: true });
// The level drawn at: the one picked in Settings, or auto's (high until the frames run slow).
let graphics: GraphicsQuality = graphicsFor(settings.graphics);
const pixelRatio = () => Math.min(window.devicePixelRatio, GRAPHICS[graphics].maxPixelRatio);
renderer.setPixelRatio(pixelRatio());
renderer.outputColorSpace = SRGBColorSpace;
renderer.toneMapping = ACESFilmicToneMapping;
app.appendChild(renderer.domElement);

const scene = new Scene();
loadingProgress(null, 'Loading the lake…');
const world = await LakeTravisWorld.load(scene, renderer, {
  preloadAt: START, onProgress: loadingProgress, graphics,
}).catch((err: unknown) => {
  loadingFailed(err);
  throw err;
});
const aircraft = new FloatUltralight(world);
// The metal, floats and windscreen reflect the same sky as the lake.
aircraft.model.setEnvironment(world.envMap);
// Its colours, from the pause screen.
let colors = settings.colors;
aircraft.model.setScheme(COLOR_SCHEMES[colors]);
onSettingsChange((s) => {
  if (s.colors !== colors) aircraft.model.setScheme(COLOR_SCHEMES[(colors = s.colors)]);
});
scene.add(aircraft.object3d);
// Its shadow on the water and ground, cast along the sun (judging the last few feet of a landing).
const shadow = new AircraftShadow(world.sunDirection);
scene.add(shadow.object);

const input = new GameInput(renderer.domElement);
// Wind, gusts and thermals follow the pause-screen settings.
const weather = new LakeWeather(world, settings);
world.setWeather(weather);
onSettingsChange((s) => weather.configure(s));
const activities = new Activities(scene, world, aircraft, weather);
// Boats on the lakes: steering by the water as it is, rafts bows into the wind, fewer in a gale.
const boats = new Boats(world, world.detailBounds, {
  lakes: world.lakes, start: START, windFromDeg: settings.windFromDeg, windSpeedKt: settings.windSpeedKt,
  docks: world.privateDocks?.layout.circles(),
});
boats.setEnvironment(world.envMap);
world.addBoats(boats);
onSettingsChange((s) => boats.setWind(s.windFromDeg, s.windSpeedKt));
// Aerial photos or painted ground, from the pause screen.
world.setGroundLook(settings.ground);
world.setTrees(settings.trees);
world.setBuildings(settings.buildings);
world.setRoads(settings.roads);
// Watches the frame rate in flight while auto is on high.
const frameWatch = new FrameWatch();
function setGraphics(level: GraphicsQuality): void {
  if (level === graphics) return;
  graphics = level;
  world.setGraphics(level);
  renderer.setPixelRatio(pixelRatio());
  resize();
  frameWatch.reset();
}
onSettingsChange((s) => {
  setGraphics(graphicsFor(s.graphics));
  world.setGroundLook(s.ground);
  world.setTrees(s.trees);
  world.setBuildings(s.buildings);
  world.setRoads(s.roads);
});

const cameras = new FlightCameras(input.look, world);
const hud = new GameHud(hudRoot, input, world, aircraft, activities, weather, cameras.camera);
const ctx: GameContext = {
  scene,
  world,
  weather,
  aircraft,
  input,
  cameraRig: cameras,
  hud,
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
// Foam behind the floats and ripple rings on the lake.
const wake = new Wake();
scene.add(wake.object);
// Cumulus over the stronger thermals (they show where the lift is).
const clouds = new ThermalClouds(weather);
scene.add(clouds.object);
// What lies on the water isn't in the lake's mirror image.
world.mirror.hidden.push(wake.object, spray.object, shadow.object);
if (import.meta.env.DEV) Object.assign(window, { tfsAudio: audio, tfsClouds: clouds, tfsWake: wake, tfsBoats: boats });

// Start paused: the HUD shows the start screen until the player starts flying.
let paused = true;
// Photo mode: the flight is frozen, the HUD hidden and a free camera flies (H, L3 or the pause screen).
let photo = false;
// A hidden tab stops the frames, and the flight would carry straight on when the player comes back:
// pause instead (the action is taken on the first frame back, before any physics runs).
document.addEventListener('visibilitychange', () => {
  if (document.hidden) activities.log.save();
  if (document.hidden && !paused && !photo) input.trigger('togglePause');
});
// Keep the flight log when the page is closed (a hidden tab saves it above too).
window.addEventListener('pagehide', () => activities.log.save());
let fps = 60;

startLoop({
  frame(dt) {
    ctx.aircraft.clearEvents();
    ctx.input.update(dt);
    const a = ctx.input.actions;
    // In photo mode, Esc/P/Menu leave it rather than pause; going back returns to the flight or the
    // pause screen, whichever it came from.
    if (input.ui.togglePhoto || (photo && a.togglePause)) {
      photo = !photo;
      input.photo = photo;
      cameras.setPhoto(photo);
    } else if (a.togglePause) paused = !paused;
    // Reset restarts the current activity (or the default start in free flight).
    if (a.reset) activities.restart();
    if (a.cycleCamera) ctx.cameraRig.cycle();
    if (dt > 0) fps += (1 / dt - fps) * 0.05;
    // Auto: drop to low, once, when flying runs slow on high (remembered for the next visit).
    if (settings.graphics === 'auto' && graphics === 'high' && frameWatch.frame(dt, !paused && !photo && !document.hidden)) {
      rememberAutoLow();
      setGraphics('low');
      hud.note('Graphics set to low: the frames ran slow · Settings can change it');
    }
  },
  step(dt) {
    if (paused || photo) return;
    ctx.weather.step(dt);
    ctx.aircraft.step(dt, ctx.input.controls, ctx.world, ctx.weather);
  },
  render(alpha, dt) {
    const frozen = paused || photo;
    ctx.aircraft.interpolate(frozen ? 1 : alpha);
    // The gauges on the instrument pod: redrawn often when seen from the cockpit.
    aircraft.model.updateInstruments(dt, aircraft.state, settings.speedUnits, ctx.cameraRig.mode === 'cockpit');
    shadow.update(ctx.aircraft.object3d, ctx.world);
    activities.update(dt, frozen);
    ctx.cameraRig.update(dt, ctx.aircraft, frozen);
    ctx.world.update(dt, ctx.cameraRig.camera);
    clouds.update(dt, ctx.cameraRig.camera.position);
    audio.update(ctx.aircraft, frozen, dt);
    spray.update(dt, ctx.aircraft, ctx.world, frozen);
    {
      // Boats keep clear of the landing lane in use and of the aircraft on the water.
      const s = ctx.aircraft.state, p = s.position;
      const onWater = s.onGround && !s.crashed && ctx.world.waterLevelAt(p.x, p.z) !== null;
      boats.update(frozen ? 0 : dt, ctx.cameraRig.camera.position, {
        aircraft: onWater ? { x: p.x, z: p.z } : null,
        lane: activities.active?.overlay.landing ?? null,
      });
    }
    wake.others = boats.trails;
    wake.update(dt, ctx.aircraft, ctx.world, frozen, ctx.cameraRig.camera.position);
    spray.setView(renderer.getDrawingBufferSize(bufferSize).y, ctx.cameraRig.camera.fov);
    ctx.hud.update(ctx.aircraft.state, { paused, cameraMode: ctx.cameraRig.mode, fps });
    world.renderMirror(renderer, ctx.cameraRig.camera);
    renderer.render(ctx.scene, ctx.cameraRig.camera);
    if (input.ui.savePicture) hud.pictureSaved(savePicture(renderer.domElement));
  },
});
