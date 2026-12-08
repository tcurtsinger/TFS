# Lake Travis Ultralight

A three.js flight simulator: a Part 103-class float ultralight over Lake Travis, Texas.

```sh
npm install
npm run dev        # http://localhost:5173
npm run build      # typecheck + production build
```

## Controls
| | Keyboard | Gamepad |
|---|---|---|
| Pitch | W/S or ↑/↓ (↑ = nose down; can be inverted on the pause screen) | Left stick |
| Roll | A/D or ←/→ | Left stick |
| Rudder | Q/E | LT/RT |
| Throttle | R more, F less (or +/−) | RB more, LB less |
| Pitch trim | T nose down, G nose up | D-pad ↑ nose down, ↓ nose up |
| Water rudder | B (hold) | B |
| Camera | C: chase → cockpit → orbit; drag to look, wheel to zoom | Y; right stick to look, click to recentre |
| Pause · Reset | Esc or P · Backspace | Menu · View |

## Layout
- `src/core` — shared contracts (`contracts.ts`), lat/lon ↔ world (`geo.ts`), fixed-step loop.
- `src/world`, `src/aircraft`, `src/input`, `src/camera`, `src/hud` — one module each, wired in `src/main.ts`.
- `tools/` — offline scripts (terrain bake). `public/` — baked assets served as-is.

World units are meters, seconds, radians; +x east, +y up (meters MSL), −z north, origin at Mansfield Dam.

## Data
Elevation: AWS Open Data Terrain Tiles (Mapzen/Tilezen terrarium), derived from USGS NED/3DEP and SRTM.
