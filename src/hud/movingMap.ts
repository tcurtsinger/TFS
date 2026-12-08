/**
 * Moving map: a small north-up inset in the top-left corner that follows the aircraft, and a
 * full map of the flying area (M / gamepad X) with every landmark named.
 *
 * The base picture (lake, shaded hills) is drawn once from world.isWater / world.heightAt into an
 * offscreen canvas, a few rows per frame so start-up doesn't stall. Each frame only copies part of
 * it and draws the overlays: landmarks, the route of a tour or challenge, the track flown, and the
 * aircraft.
 */
import type { AircraftState, ThermalMark, World } from '../core/contracts';
import { LANDMARKS, type LandmarkKind, type PlacedLandmark } from '../core/landmarks';
import { placeLabel, type Box } from './mapLabels';

/** Meters per pixel of the base picture. */
const BASE_M_PER_PX = 25;
/** Rows of the base picture drawn per frame while it is being built. */
const ROWS_PER_FRAME = 48;
/** Inset: meters across, and its size in HUD-frame pixels. */
const INSET_SPAN = 5_000;
const INSET_PX = 220;
/** Full map width in HUD-frame pixels (height follows the area's shape). */
const FULL_PX = 720;
/** Canvas backing pixels per HUD-frame pixel (sharp on hi-dpi and when the HUD frame is scaled up). */
const BACKING = 2;
/** Track: one point every this many seconds, kept for this many points. */
const TRACK_EVERY = 1;
const TRACK_POINTS = 600;

const WATER_SHALLOW = [70, 140, 160];
const WATER_DEEP = [28, 82, 104];
const LAND_LOW = [190, 178, 136];
const LAND_HIGH = [104, 124, 80];

/** Names placed first get the best spots: marinas (the landing challenges), then the dam, island, parks, towns. */
const LABEL_ORDER: Record<LandmarkKind, number> = { marina: 0, dam: 1, island: 2, park: 3, town: 4 };
const KIND_COLOR: Record<LandmarkKind, string> = {
  dam: '#e5e7eb',
  marina: '#fbbf24',
  park: '#4ade80',
  town: '#f1f5f9',
  island: '#a3e635',
};

export interface Rect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** A route or target to draw over the map (tour gates, a landing spot). */
export interface MapOverlay {
  /** Points joined by a dashed line, in order. */
  route?: { x: number; z: number }[];
  /** The next point to fly to, drawn as a ring. */
  next?: { x: number; z: number };
  /** A landing spot: drawn as a runway-like strip along `heading` (compass rad). */
  landing?: { x: number; z: number; heading: number; length: number };
}

/** Seconds between fresh thermal lists (they live for minutes). */
const THERMALS_EVERY = 1;

export class MovingMap {
  /** The full map is open. */
  open = false;
  overlay: MapOverlay = {};
  /** Show live thermals (the variometer is on and the weather can list them). */
  showThermals = false;

  private readonly area: Rect;
  private readonly base: HTMLCanvasElement;
  private readonly baseCtx: CanvasRenderingContext2D;
  private readonly image: ImageData;
  private baseRow = 0;
  private readonly inset: HTMLCanvasElement;
  private readonly full: HTMLCanvasElement;
  private readonly fullWrap: HTMLElement;
  private readonly track: { x: number; z: number }[] = [];
  private trackClock = 0;
  private wasCrashed = false;
  private readonly thermalLists = new Map<HTMLCanvasElement, { age: number; list: ThermalMark[] }>();

  /**
   * @param frame the HUD's 1600×900 frame element the map is placed in.
   * @param thermalsNear where to find the live thermals (Weather.thermalsNear), if anywhere.
   */
  constructor(
    frame: HTMLElement,
    private readonly world: World,
    private readonly thermalsNear?: (x: number, z: number, range: number) => ThermalMark[],
  ) {
    // The fine-detail area when the world has one (LakeTravisWorld.detailBounds), else all of it.
    const detail = (world as { detailBounds?: Rect }).detailBounds;
    this.area = detail ?? world.bounds;
    const w = Math.ceil((this.area.maxX - this.area.minX) / BASE_M_PER_PX);
    const h = Math.ceil((this.area.maxZ - this.area.minZ) / BASE_M_PER_PX);
    this.base = document.createElement('canvas');
    this.base.width = w;
    this.base.height = h;
    this.baseCtx = this.base.getContext('2d')!;
    this.image = this.baseCtx.createImageData(w, h);

    this.inset = canvas(INSET_PX);
    this.inset.className = 'map-inset';
    this.fullWrap = document.createElement('div');
    this.fullWrap.className = 'map-full';
    const aspect = (this.area.maxZ - this.area.minZ) / (this.area.maxX - this.area.minX);
    this.full = canvas(FULL_PX, Math.round(FULL_PX * aspect));
    this.fullWrap.innerHTML = '<div class="map-title">Lake Travis <i class="map-key">thermals</i><span>M to close</span></div>';
    this.fullWrap.appendChild(this.full);
    frame.append(this.inset, this.fullWrap);
  }

  private lastTime = performance.now();

  update(s: AircraftState, paused: boolean): void {
    const now = performance.now();
    const dt = Math.min(0.25, (now - this.lastTime) / 1000);
    this.lastTime = now;
    if (this.baseRow < this.base.height) this.buildRows(ROWS_PER_FRAME);
    for (const t of this.thermalLists.values()) t.age += dt;

    // Track flown: a point a second while flying; cleared on reset (a crash ends it).
    if (this.wasCrashed && !s.crashed) this.track.length = 0;
    this.wasCrashed = s.crashed;
    if (!paused && !s.crashed) {
      this.trackClock += dt;
      if (this.trackClock >= TRACK_EVERY || this.track.length === 0) {
        this.trackClock = 0;
        const last = this.track[this.track.length - 1];
        // A jump of more than 2 km is a reset: start a new track.
        if (last && Math.hypot(last.x - s.position.x, last.z - s.position.z) > 2_000) this.track.length = 0;
        this.track.push({ x: s.position.x, z: s.position.z });
        if (this.track.length > TRACK_POINTS) this.track.shift();
      }
    }

    this.fullWrap.classList.toggle('on', this.open && !paused);
    this.fullWrap.classList.toggle('thermals', this.showThermals && !!this.thermalsNear);
    if (this.open && !paused) {
      const cx = (this.area.minX + this.area.maxX) / 2;
      const cz = (this.area.minZ + this.area.maxZ) / 2;
      this.draw(this.full, cx, cz, this.area.maxX - this.area.minX, s, true);
    }
    this.draw(this.inset, s.position.x, s.position.z, INSET_SPAN, s, false);
  }

  // ------------------------------------------------------------------------------------------

  /** Draw a north-up view `span` meters wide, centred on (cx, cz). */
  private draw(c: HTMLCanvasElement, cx: number, cz: number, span: number, s: AircraftState, full: boolean): void {
    const g = c.getContext('2d')!;
    const px = c.width / span; // backing pixels per meter
    const left = cx - span / 2;
    const top = cz - c.height / px / 2;
    const toX = (x: number) => (x - left) * px;
    const toY = (z: number) => (z - top) * px;

    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#5c6b48';
    g.fillRect(0, 0, c.width, c.height);
    // Base picture: the part of it under this view.
    const a = this.area;
    g.imageSmoothingEnabled = true;
    g.drawImage(
      this.base,
      0, 0, this.base.width, this.base.height,
      toX(a.minX), toY(a.minZ), (a.maxX - a.minX) * px, (a.maxZ - a.minZ) * px,
    );

    // Live thermals: soft orange discs, an up-chevron on each.
    if (this.showThermals && this.thermalsNear) {
      let t = this.thermalLists.get(c);
      if (!t || t.age >= THERMALS_EVERY) {
        // Far enough to cover the corners, plus a margin for the inset moving until the next list.
        const reach = Math.hypot(span, c.height / px) / 2 + 1_500;
        t = { age: 0, list: this.thermalsNear(cx, cz, reach) };
        this.thermalLists.set(c, t);
      }
      for (const th of t.list) drawThermal(g, toX(th.x), toY(th.z), th.radius * px, th.strength);
    }

    // Track flown.
    if (this.track.length > 1) {
      g.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      g.lineWidth = 1.5 * BACKING;
      g.beginPath();
      this.track.forEach((p, i) => (i ? g.lineTo(toX(p.x), toY(p.z)) : g.moveTo(toX(p.x), toY(p.z))));
      g.lineTo(toX(s.position.x), toY(s.position.z));
      g.stroke();
    }

    // Landmarks: all the markers, then each name where it overlaps nothing, marinas first.
    const fontPx = (full ? 13 : 11) * BACKING;
    g.font = `600 ${fontPx}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    g.textBaseline = 'middle';
    // Round joins: mitred outlines spike above sharp letters like M and W.
    g.lineJoin = 'round';
    const taken: Box[] = [];
    const named: { l: PlacedLandmark; x: number; y: number }[] = [];
    const r = 6 * BACKING;
    for (const l of LANDMARKS) {
      const x = toX(l.x), y = toY(l.z);
      if (x < -50 || y < -50 || x > c.width + 50 || y > c.height + 50) continue;
      marker(g, l, x, y);
      taken.push({ x0: x - r, y0: y - r, x1: x + r, y1: y + r });
      // Name only the markers on the map: a name without its marker means nothing.
      const onMap = x >= 0 && y >= 0 && x <= c.width && y <= c.height;
      if (onMap && (full || l.kind !== 'town')) named.push({ l, x, y });
    }
    // Keep names off the aircraft and the activity's target, which are drawn over them.
    const ax = toX(s.position.x), ay = toY(s.position.z), ar = 12 * (full ? 1.2 : 1) * BACKING;
    taken.push({ x0: ax - ar, y0: ay - ar, x1: ax + ar, y1: ay + ar });
    for (const p of this.overlayPoints(toX, toY, px)) taken.push({ x0: p.x - r * 1.6, y0: p.y - r * 1.6, x1: p.x + r * 1.6, y1: p.y + r * 1.6 });
    named.sort((a, b) => LABEL_ORDER[a.l.kind] - LABEL_ORDER[b.l.kind]);
    g.lineWidth = 3 * BACKING;
    g.strokeStyle = 'rgba(8, 16, 26, 0.85)';
    g.fillStyle = '#fff';
    for (const { l, x, y } of named) {
      const spot = placeLabel(x, y, g.measureText(l.name).width, fontPx, taken, c.width, c.height, 8 * BACKING, 1.5 * BACKING);
      taken.push(spot.box);
      g.textAlign = spot.align;
      g.strokeText(l.name, spot.x, spot.y);
      g.fillText(l.name, spot.x, spot.y);
    }
    g.textAlign = 'left';

    // Route, next point and landing spot of the active tour or challenge, over the labels.
    const o = this.overlay;
    if (o.route && o.route.length > 1) {
      g.save();
      g.setLineDash([6 * BACKING, 5 * BACKING]);
      g.strokeStyle = 'rgba(251, 191, 36, 0.9)';
      g.lineWidth = 2 * BACKING;
      g.beginPath();
      o.route.forEach((p, i) => (i ? g.lineTo(toX(p.x), toY(p.z)) : g.moveTo(toX(p.x), toY(p.z))));
      g.stroke();
      g.restore();
    }
    if (o.landing) {
      const { x, z, heading, length } = o.landing;
      g.save();
      g.translate(toX(x), toY(z));
      g.rotate(heading);
      const L = Math.max(length * px, 18 * BACKING);
      g.fillStyle = 'rgba(251, 191, 36, 0.35)';
      g.strokeStyle = '#fbbf24';
      g.lineWidth = 1.5 * BACKING;
      g.fillRect(-4 * BACKING, -L, 8 * BACKING, L * 1.3);
      g.strokeRect(-4 * BACKING, -L, 8 * BACKING, L * 1.3);
      g.restore();
    }
    if (o.next) {
      g.strokeStyle = '#fbbf24';
      g.lineWidth = 3 * BACKING;
      g.beginPath();
      g.arc(toX(o.next.x), toY(o.next.z), 8 * BACKING, 0, Math.PI * 2);
      g.stroke();
    }

    // Aircraft.
    g.save();
    g.translate(toX(s.position.x), toY(s.position.z));
    g.rotate(s.heading);
    const k = (full ? 1.2 : 1) * BACKING;
    g.fillStyle = s.crashed ? '#f43f5e' : '#fbbf24';
    g.strokeStyle = '#0b1420';
    g.lineWidth = 1.5 * BACKING;
    g.beginPath();
    g.moveTo(0, -10 * k);
    g.lineTo(7 * k, 7 * k);
    g.lineTo(0, 3 * k);
    g.lineTo(-7 * k, 7 * k);
    g.closePath();
    g.fill();
    g.stroke();
    g.restore();

    // North mark and scale.
    g.fillStyle = 'rgba(255, 255, 255, 0.85)';
    g.font = `700 ${12 * BACKING}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    g.textAlign = 'center';
    g.fillText('N', c.width - 14 * BACKING, 14 * BACKING);
    g.textAlign = 'left';
    const km = full ? 5 : 1;
    const barPx = km * 1000 * px;
    const bx = 10 * BACKING, by = c.height - 12 * BACKING;
    g.fillRect(bx, by, barPx, 2 * BACKING);
    g.font = `600 ${10 * BACKING}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
    g.fillText(`${km} km`, bx + barPx + 6 * BACKING, by);
  }

  /** Canvas points covered by the activity's ring and landing strip (to keep names off them). */
  private overlayPoints(toX: (x: number) => number, toY: (z: number) => number, px: number): { x: number; y: number }[] {
    const o = this.overlay;
    const pts: { x: number; y: number }[] = [];
    if (o.next) pts.push({ x: toX(o.next.x), y: toY(o.next.z) });
    if (o.landing) {
      const { x, z, heading, length } = o.landing;
      // The strip as drawn: from L ahead of the mark to 0.3 L behind it.
      const L = Math.max(length * px, 18 * BACKING);
      const fx = Math.sin(heading), fy = -Math.cos(heading);
      for (let d = -0.3 * L; d <= L; d += 8 * BACKING) pts.push({ x: toX(x) + fx * d, y: toY(z) + fy * d });
    }
    return pts;
  }

  /** Draw the next `n` rows of the base picture: lake shaded by depth, land by height and slope. */
  private buildRows(n: number): void {
    const { world, area, image } = this;
    const w = this.base.width;
    const data = image.data;
    const y0 = this.baseRow;
    const y1 = Math.min(this.base.height, y0 + n);
    for (let j = y0; j < y1; j++) {
      const z = area.minZ + (j + 0.5) * BASE_M_PER_PX;
      let hWest = world.heightAt(area.minX, z);
      for (let i = 0; i < w; i++) {
        const x = area.minX + (i + 0.5) * BASE_M_PER_PX;
        const h = world.heightAt(x, z);
        const level = world.waterLevelAt(x, z);
        const p = (j * w + i) * 4;
        let rgb: number[];
        if (level !== null) {
          const depth = Math.min(1, Math.max(0, (level - h) / 40));
          rgb = mix(WATER_SHALLOW, WATER_DEEP, depth);
        } else {
          const t = Math.min(1, Math.max(0, (h - 200) / 120));
          const base = mix(LAND_LOW, LAND_HIGH, t);
          // Light from the north-west: ground rising to the east or south faces it and is brighter.
          const hNorth = world.heightAt(x, z - BASE_M_PER_PX);
          const shade = 1 + Math.max(-0.35, Math.min(0.35, ((h - hWest) + (h - hNorth)) * 0.03));
          rgb = base.map((v) => v * shade);
        }
        hWest = h;
        data[p] = rgb[0];
        data[p + 1] = rgb[1];
        data[p + 2] = rgb[2];
        data[p + 3] = 255;
      }
    }
    this.baseCtx.putImageData(image, 0, 0, 0, y0, w, y1 - y0);
    this.baseRow = y1;
  }
}

function canvas(widthPx: number, heightPx = widthPx): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = widthPx * BACKING;
  c.height = heightPx * BACKING;
  c.style.width = `${widthPx}px`;
  c.style.height = `${heightPx}px`;
  return c;
}

function mix(a: number[], b: number[], t: number): number[] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** A thermal on the map: a disc as wide as its core (at least a few px), stronger = bolder. */
function drawThermal(g: CanvasRenderingContext2D, x: number, y: number, radius: number, strength: number): void {
  const r = Math.max(radius, 4 * BACKING);
  const k = Math.min(1, Math.max(0, (strength - 0.5) / 2.7));
  g.fillStyle = `rgba(249, 115, 22, ${(0.22 + 0.3 * k).toFixed(2)})`;
  g.strokeStyle = 'rgba(253, 186, 116, 0.9)';
  g.lineWidth = 1.2 * BACKING;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.stroke();
  const a = Math.min(r * 0.55, 5 * BACKING);
  g.strokeStyle = '#fff';
  g.lineWidth = 1.5 * BACKING;
  g.beginPath();
  g.moveTo(x - a, y + a * 0.45);
  g.lineTo(x, y - a * 0.55);
  g.lineTo(x + a, y + a * 0.45);
  g.stroke();
}

function marker(g: CanvasRenderingContext2D, l: PlacedLandmark, x: number, y: number): void {
  g.fillStyle = KIND_COLOR[l.kind];
  g.strokeStyle = 'rgba(8, 16, 26, 0.9)';
  g.lineWidth = 1.5 * BACKING;
  const r = 4 * BACKING;
  g.beginPath();
  if (l.kind === 'dam') g.rect(x - r * 1.6, y - r * 0.6, r * 3.2, r * 1.2);
  else if (l.kind === 'town') g.rect(x - r * 0.8, y - r * 0.8, r * 1.6, r * 1.6);
  else if (l.kind === 'marina') {
    g.moveTo(x, y - r * 1.2);
    g.lineTo(x + r * 1.1, y + r * 0.8);
    g.lineTo(x - r * 1.1, y + r * 0.8);
    g.closePath();
  } else g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.stroke();
}
