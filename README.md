# Lake Travis Ultralight

A three.js flight simulator: a Part 103-class float ultralight over Lake Travis, Texas.

```sh
npm install
npm run dev        # http://localhost:5173
npm run build      # typecheck + production build
```

## Controls (placeholder until the input module lands)
Arrows / WASD: pitch and roll (Up = nose down) · Q / E: rudder · Shift / Ctrl: throttle ·
C: camera · P / Esc: pause · R: reset

## Layout
- `src/core` — shared contracts (`contracts.ts`), lat/lon ↔ world (`geo.ts`), fixed-step loop.
- `src/world`, `src/aircraft`, `src/input`, `src/camera`, `src/hud` — one module each, wired in `src/main.ts`.
- `tools/` — offline scripts (terrain bake). `public/` — baked assets served as-is.

World units are meters, seconds, radians; +x east, +y up (meters MSL), −z north, origin at Mansfield Dam.

## Data
Elevation: AWS Open Data Terrain Tiles (Mapzen/Tilezen terrarium), derived from USGS NED/3DEP and SRTM.
