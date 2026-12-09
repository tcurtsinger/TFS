/**
 * The roads (roads.ts) painted into the ground (terrainMaterial.ts, after the detail noise and before
 * the shore's wet band): asphalt or caliche over the road's width, and on main roads white edge
 * lines, a double yellow centre line (or a centre turn lane) and white dashed lane lines.
 *
 * Each ground pixel looks up its ROAD_CELL m cell, reads the pieces stored there, and paints the one
 * it's most inside. Edges and lines are anti-aliased across the road by the pixel's own width there
 * (from the position's derivatives, taken before any branch or loop); markings fade out as a pixel
 * grows past a line's width, and the paint gives way to the photo where a pixel is wider than a road.
 * Only the terrain calls `roadPaint`: the roofs share the photo code but get no roads.
 *
 * The surface keeps the photo's light and shade (tree shadows, cars), in asphalt's grey. It reads
 * `terrainNoise` from the terrain shader for its grain, so it goes after that in terrainMaterial.ts.
 */
import { DataTexture, FloatType, NearestFilter, RGBAFormat, UnsignedByteType, Vector2, Vector4 } from 'three';
import { ROAD_CELL, SEG_STRIDE, type RoadNetwork } from './roads';

/** Texture rows are this many texels wide. */
const ROW = 2048;
/** The most pieces a pixel looks at (cells listing more are cut short). */
const MOST_PIECES = 32;

export interface RoadUniforms {
  /** Each cell's pieces, cell after cell, two RGBA float texels a piece (a copy per cell it's in). */
  roadSegs: { value: DataTexture };
  /** Per cell: where its pieces start (24 bits over RGB) and how many (A). */
  roadCells: { value: DataTexture };
  /** minX, minZ of the grid, its cell, unused. */
  roadGrid: { value: Vector4 };
  /** Cells across and down. */
  roadGridN: { value: Vector2 };
  /** 1 paints the roads, 0 leaves the ground as it is (Settings). */
  roadsOn: { value: number };
}

export function roadUniforms(net: RoadNetwork): RoadUniforms {
  // The pieces in list order, so a cell's are side by side and the shader reads them straight off
  // (no lookup through the list): two RGBA texels (SEG_STRIDE floats) each, rows of ROW texels.
  const rows = Math.max(1, Math.ceil((net.list.length * SEG_STRIDE) / 4 / ROW));
  const segs = new Float32Array(rows * ROW * 4);
  for (let e = 0; e < net.list.length; e++) {
    segs.set(net.segments.subarray(net.list[e] * SEG_STRIDE, (net.list[e] + 1) * SEG_STRIDE), e * SEG_STRIDE);
  }
  const cells = new Uint8Array(net.nx * net.nz * 4);
  for (let k = 0; k < net.nx * net.nz; k++) {
    const start = net.cellStart[k];
    cells[4 * k] = start & 0xff;
    cells[4 * k + 1] = (start >> 8) & 0xff;
    cells[4 * k + 2] = (start >> 16) & 0xff;
    cells[4 * k + 3] = Math.min(255, net.cellCount[k]);
  }
  if (net.list.length >= 1 << 24) throw new Error('roads: too many pieces for the cell index');
  const cellTex = new DataTexture(cells, net.nx, net.nz, RGBAFormat, UnsignedByteType);
  cellTex.magFilter = cellTex.minFilter = NearestFilter;
  cellTex.generateMipmaps = false;
  cellTex.needsUpdate = true;
  return {
    roadSegs: { value: dataTexture(segs, ROW, rows) },
    roadCells: { value: cellTex },
    roadGrid: { value: new Vector4(net.rect.minX, net.rect.minZ, ROAD_CELL, 0) },
    roadGridN: { value: new Vector2(net.nx, net.nz) },
    roadsOn: { value: 1 },
  };
}

function dataTexture(data: Float32Array, width: number, height: number): DataTexture {
  const tex = new DataTexture(data, width, height, RGBAFormat, FloatType);
  tex.magFilter = tex.minFilter = NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * GLSL shared by the painted roads and the bridge decks (bridges.ts): anti-aliased lines and dashes,
 * and `roadMarkings`, a road's lines over its surface colour.
 */
export const ROAD_LINES_GLSL = /* glsl */ `
  /** Share of a pixel px m wide, centred d m from a line's middle, that a line w m wide covers. */
  float roadLine(float d, float w, float px) {
    d = abs(d);
    return clamp((min(d + 0.5 * px, 0.5 * w) - max(d - 0.5 * px, -0.5 * w)) / px, 0.0, 1.0);
  }

  /** Share of a pixel px m long, at s m along, covered by dashes \`on\` m long every \`period\` m. */
  float roadDash(float s, float on, float period, float px) {
    float u = mod(s, period);
    float a = clamp((min(u + 0.5 * px, on) - max(u - 0.5 * px, 0.0)) / px, 0.0, 1.0);
    float b = clamp((min(u + 0.5 * px - period, on) - max(u - 0.5 * px - period, 0.0)) / px, 0.0, 1.0);
    return min(1.0, a + b);
  }

  /**
   * A road's lines over its surface colour c: by its code (lanes, markings), travel half width, and
   * where the pixel is (across from the centreline, left +; along), with the pixel's size across and
   * along. Lines fade out once a pixel is several times a line's width.
   */
  vec3 roadMarkings(vec3 c, float code, float travel, float across, float along, float px, float pxAlong) {
    float kind = mod(floor(code / 16.0), 4.0);
    float shown = 1.0 - smoothstep(0.25, 0.7, px);
    if (kind < 0.5 || kind > 2.5 || shown <= 0.0) return c;
    float lanes = max(mod(code, 16.0), 1.0);
    float laneW = 2.0 * travel / lanes;
    float dash = roadDash(along, 3.0, 12.0, pxAlong);
    float a = abs(across);
    // Edge lines, just inside the travel lanes.
    float white = roadLine(a - (travel - 0.2), 0.15, px);
    float yellow = 0.0;
    if (kind < 1.5) {
      // Two-way: an odd lane count has a centre turn lane, between single yellow lines.
      bool turn = mod(lanes, 2.0) > 0.5;
      float centre = turn ? 0.5 * laneW : 0.0;
      yellow = turn ? roadLine(a - centre, 0.12, px) : roadLine(a - 0.12, 0.1, px);
      float side = floor(lanes / 2.0);
      for (int k = 1; k < 4; k++) {
        if (float(k) >= side) break;
        white = max(white, roadLine(a - centre - float(k) * laneW, 0.12, px) * dash);
      }
    } else {
      // One-way: lane lines across the whole width.
      for (int k = 1; k < 6; k++) {
        if (float(k) >= lanes) break;
        white = max(white, roadLine(across + travel - float(k) * laneW, 0.12, px) * dash);
      }
    }
    c = mix(c, vec3(0.6, 0.6, 0.58), white * shown * 0.9);
    return mix(c, vec3(0.6, 0.42, 0.07), yellow * shown * 0.9);
  }`;

/** GLSL: `vec3 roadPaint(vec3 ground, vec2 xz, vec2 dpx, vec2 dpy)`, inside #ifdef ROADS. */
export const ROAD_GLSL = /* glsl */ `
  #ifdef ROADS
  uniform highp sampler2D roadSegs;
  uniform sampler2D roadCells;
  uniform vec4 roadGrid;
  uniform vec2 roadGridN;
  uniform float roadsOn;
  ${ROAD_LINES_GLSL}

  /**
   * The ground with the roads painted over it, at xz. dpx, dpy: how xz changes to the next pixel
   * right and down (dFdx, dFdy, taken by the caller outside any branch). Under a bridge deck the
   * ground is shaded instead (it hides the photo's own picture of the deck, and reads as its shadow),
   * with the Roads switch on or off.
   */
  vec3 roadPaint(vec3 ground, vec2 xz, vec2 dpx, vec2 dpy) {
    vec2 g = (xz - roadGrid.xy) / roadGrid.z;
    if (any(lessThan(g, vec2(0.0))) || any(greaterThanEqual(g, roadGridN))) return ground;
    ivec4 cell = ivec4(texelFetch(roadCells, ivec2(g), 0) * 255.0 + 0.5);
    int count = cell.a;
    if (count == 0) return ground;
    int start = cell.r + cell.g * 256 + cell.b * 65536;

    float paved = 0.0, gravel = 0.0, shade = 0.0;
    // The piece the pixel is most inside, for its markings; and whether another road covers it too
    // (a junction: no markings there).
    float best = 1e9, coverId = -1.0;
    bool junction = false;
    vec4 bestB = vec4(0.0);
    float bestAcross = 0.0, bestAlong = 0.0, bestPx = 1.0, bestPxAlong = 1.0;
    for (int i = 0; i < ${MOST_PIECES}; i++) {
      if (i >= count) break;
      int k = 2 * (start + i);
      ivec2 t = ivec2(k % ${ROW}, k / ${ROW});
      vec4 A = texelFetch(roadSegs, t, 0);
      vec4 B = texelFetch(roadSegs, t + ivec2(1, 0), 0);
      vec2 ab = A.zw - A.xy;
      float len = length(ab);
      vec2 dir = ab / len, nrm = vec2(-dir.y, dir.x);
      vec2 ap = xz - A.xy;
      float along = clamp(dot(ap, dir), 0.0, len);
      float d = length(ap - dir * along);
      // The pixel's width across this piece and along it, m.
      float pxAcross = max(abs(dot(nrm, dpx)) + abs(dot(nrm, dpy)), 0.02);
      // A soft edge, ~0.4 m (the photo's own road edge is soft too), or a pixel when that's wider.
      float cover = clamp((B.x - d) / max(pxAcross, 0.4) + 0.5, 0.0, 1.0);
      if (cover <= 0.0) continue;
      float code = B.w;
      if (mod(floor(code / 16.0), 4.0) > 2.5) {
        shade = max(shade, cover);
        continue;
      }
      // The Roads switch leaves the photo's roads, but not the photo's deck under a 3D one.
      if (roadsOn < 0.5) continue;
      float id = floor(code / 128.0);
      if (mod(floor(code / 64.0), 2.0) > 0.5) gravel = max(gravel, cover); else paved = max(paved, cover);
      if (cover > 0.5) {
        if (coverId >= 0.0 && id != coverId) junction = true;
        coverId = id;
      }
      float inside = d / B.x;
      if (inside < best) {
        best = inside;
        bestB = B;
        bestAcross = dot(ap, nrm);
        bestAlong = B.z + along;
        bestPx = pxAcross;
        bestPxAlong = max(abs(dot(dir, dpx)) + abs(dot(dir, dpy)), 0.02);
      }
    }
    // Give way to the photo where a pixel is far wider than any road.
    float far = 1.0 - smoothstep(6.0, 15.0, bestPx);
    paved *= far;
    gravel *= far;
    vec3 c = ground;
    if (paved + gravel > 0.0) {
      // Asphalt: the photo's light and shade, in grey, held to asphalt's range and pulled toward one
      // tone, with a fine grain near the camera (terrainNoise: the terrain shader's).
      float l = dot(ground, vec3(0.299, 0.587, 0.114));
      float grain = 1.0 + (terrainNoise(xz / 0.7) - 0.5) * 0.18 * (1.0 - smoothstep(0.15, 0.5, bestPx));
      vec3 asphalt = mix(vec3(clamp(l, 0.06, 0.3)) * vec3(0.97, 0.98, 1.02), vec3(0.13, 0.13, 0.14), 0.25) * grain;
      vec3 caliche = mix(vec3(clamp(l, 0.22, 0.5)) * vec3(1.06, 1.0, 0.8), vec3(0.46, 0.41, 0.3), 0.4) * grain;
      c = mix(c, caliche, gravel);
      c = mix(c, asphalt, paved);
      if (!junction && best < 1.0) {
        vec3 marked = roadMarkings(c, bestB.w, bestB.y, bestAcross, bestAlong, bestPx, bestPxAlong);
        c = mix(c, marked, paved);
      }
    }
    // The photo shows the deck itself down here, bright concrete: shade it to a dark ground.
    return mix(c, min(c, vec3(0.2)) * 0.7, shade);
  }
  #endif`;
