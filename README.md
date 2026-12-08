# Lake Travis Ultralight

A three.js flight simulator: a Part 103-class float ultralight over Lake Travis, Texas.

```sh
npm install
npm run dev        # http://localhost:5173
npm run build      # typecheck + production build
npm test           # automated checks
```

Every push to `main` is published to GitHub Pages at https://tcurtsinger.github.io/TFS/ by `.github/workflows/pages.yml`. Turning that on takes one step by a repo admin: Settings → Pages → Source: **GitHub Actions**.

## Controls
| | Keyboard | Gamepad |
|---|---|---|
| Pitch | W/S or ↑/↓ (↑ = nose down; can be inverted on the pause screen) | Left stick |
| Roll | A/D or ←/→ | Left stick |
| Rudder (and water rudders on the lake) | Q/E | LT/RT |
| Throttle | R more, F less (or +/−) | RB more, LB less |
| Pitch trim | T nose down, G nose up | D-pad ↑ nose down, ↓ nose up |
| Camera | C: chase → cockpit → orbit; drag to look, wheel to zoom | Y; right stick to look, click to recentre |
| Map | M: full map (a small one is always in the corner) | X |
| Photo mode | H (or the pause screen): flight frozen, display hidden; WASD/Q/E fly the camera, Shift faster, drag to look, wheel zooms, Enter saves a PNG, H or Esc goes back | L3; left stick, LT/RT, right stick, A saves |
| Pause · Reset | Esc or P · Backspace | Menu · View |

These are the default keys. To change a keyboard key, click it on the pause screen's Keys tab and press the new one: each action takes up to two keys. Esc always pauses. Shift, Enter and Space keep their photo-mode jobs.

## Things to fly
Pick one on the start or pause screen; Reset (Backspace) starts it again.
- **Free flight** from the main basin above Mansfield Dam.
- **Lower lake tour:** four gates from Hippie Hollow to Mansfield Dam, against the clock.
- **Up-lake tour:** four gates and about 18 km from the main basin past Starnes Island and Lago Vista to Pace Bend.
- **Marina landings:** a long final at each of five marinas, scored out of 100 on sink rate, distance from the mark and attitude.

Best times and scores stay in the browser, and so does the **flight log** on the Fly tab: time aloft, distance flown, landings on the water and the softest one, for this flight and all flights.

The pause screen also sets the weather: pick a preset (calm morning, breezy afternoon, gusty front), or set the wind, turbulence, thermals and variometer one by one. Its Settings tab has a **HUD size** (small for big monitors, large for small laptops).

## Layout
- `src/core` — shared contracts (`contracts.ts`), lat/lon ↔ world (`geo.ts`), fixed-step loop.
- `src/world`, `src/aircraft`, `src/input`, `src/camera`, `src/hud`, `src/activities` — one module each, wired in `src/main.ts`.
- `tools/` — offline scripts (terrain and photo bakes). `public/` — baked assets served as-is.

World units are meters, seconds, radians; +x east, +y up (meters MSL), −z north, origin at Mansfield Dam.

## Terrain
The world is baked once from real elevation into `public/terrain/` (committed), so the game needs
no network. Rebake after changing `src/core/geo.ts` or the settings in `tools/bake-terrain/bake.mjs`:

```sh
npm run bake:terrain                        # tiles are cached in tools/.cache
npm run bake:terrain -- --preview map.png   # also write a shaded map of the result
```

- Detailed area: 16 m cells, ~20 × 18 km from Mansfield Dam (the origin) west past Pace Bend.
- Surroundings: 64 m cells out to ~53 × 49 km, so the horizon is real hills. `world.bounds` is
  this whole area.
- Lake Travis (~644 ft, as in the data) and Lake Austin (~483 ft) each have their own level.
  The dry bed of Lake Travis up to full pool (681 ft) is painted as bare bank.
- Mansfield Dam's concrete section is modeled (`src/world/damGeometry.ts`, traced from USGS aerial
  photos): crest at 750 ft, road and parapets, spillway piers. The data smears it into a slope, so
  the bake clears that slope away and `heightAt` includes the dam's top. Lake Travis meets its lake
  side; Lake Austin starts at its foot.

## Aerial photos
The ground shows USGS aerial photos, baked into `public/imagery/` (committed). Rebake after the
terrain bake, since the photo areas are its grids and the dry lake bed comes from it:

```sh
npm run bake:imagery   # photo tiles are cached in tools/.cache/usgs
```

- Detailed area: 1 km tiles at 4 m per pixel, streamed in within ~3.5 km of the camera, plus an
  8 m overview of the whole area. Surroundings: one 32 m image.
- The photos show Lake Travis about 7 m higher than our 644 ft. Where they show water over ground
  that is dry at 644 ft, the bed is painted in the color of the real exposed bank
  (`tools/bake-imagery/bed.mjs`).
- The photos already hold the real sun's light and shade, so the ground shows them as they are,
  with only a touch of relief from the game's sun so the hills still read beside the trees.
- The pause screen's **Ground** switch shows the painted colors instead. If the photos can't load,
  the ground is painted.

## Trees
Cedar and live oak crowns stand where the photos show woods (`src/world/trees.ts`): every ~9 m
spot whose patch of 4 m photo is dark green canopy gets a crown tinted the photo's color, placed
from the photo tiles already loaded around the camera (no extra download), within ~2.2 km. Near
tiles draw rounder crowns and all their trees; farther ones a share, shrinking away at the edge.
The pause screen's **Trees** switch turns them off on slow graphics cards.

## Buildings
About 35,000 houses and buildings stand where OpenStreetMap has their footprints (`src/world/buildings.ts`).
- **Heights:** most footprints here carry a measured height. The rest get one or two storeys for a house, more for big buildings.
- **Ground:** each building stands on the terrain at its lowest corner, so taller elevation data later needs no rebake.
- **Roofs:** hipped, or flat on big footprints and where tagged. Their color is the aerial photo right under them, read exactly as the ground reads it (`src/world/photoShader.ts`), so every roof keeps its real look and sharpens with the photos.
- **Walls:** stone, stucco and brick colors, with rows of windows a storey apart.
- **Drawing:** one mesh per 1 km photo tile, built near the camera a few milliseconds a frame, within ~3 km. They sink away into the ground at the edge of that range.
- **Solid:** a crash into one names it ("The floats hit a house").
- **Left out:** boathouses on the water, and docks left on Lake Travis's dry bed below full pool.
- **Switch:** the pause screen's **Buildings** switch turns them off.

```
npm run bake:buildings   # footprints from Overpass, cached in tools/.cache/osm (delete to refresh)
```
The bake keeps only footprints and a few tags, simplified to 0.5 m and grouped on the photo tiles, in
`public/buildings` (~0.9 MB).

## Boats
About 56 boats are on the lakes (`src/world/boats.ts`).
- **Ski and wake boats:** long runs at 20–33 kn across the open reaches near their home, some towing a water-skier. A few run on Lake Austin.
- **Bass boats:** troll the shorelines at 2–3 kn, stop to fish, and now and then run fast to a new spot.
- **Pontoon boats:** cruise at 5–11 kn and anchor in coves for a while.
- **Rafts:** boats tie up side by side, bows into the wind, in the party coves: Devil's Cove (the mouth of Devils Hollow) and off Hippie Hollow's beach.
  - Each raft stays at least 300 m from the start and every landing mark, and 30 m off every lane a landing could use.
- **Steering:** boats steer by a chart of the water built at load (`src/world/lakeChart.ts`), never over less than 0.6 m of water, looking about 10 s ahead.
  - They keep out of the landing lane in use and leave it if they're in it. They keep 50 m from the aircraft when it's on the water.
  - The chart follows the water as it is, so a higher lake moves the boats with it.
- **Wind:** fewer boats are out in a strong wind, down to 40% at 18 kn.
- **Wakes:** boats within 1.5 km leave the same foam V as the aircraft.
- **Solid:** every boat is solid, so a crash names it ("The floats hit a pontoon boat").
- **Behaviour code:** `src/world/boatPilot.ts`. **Models:** `src/world/boatModels.ts`.

## Marinas
Each marina's docks are traced from the aerial photos (`src/world/marinaDocks.ts`, built in
`src/world/docks.ts`): covered and open slips with boats in most of them (sailboats at Austin Yacht
Club), walkways, gangways up the bank, and a windsock on the shore that swings and fills with the
wind. The photos show the lake about 7 m higher than our 644 ft, so docks now over dry bed sit out on
the water, as floating docks are moved when the lake drops. Decks are solid: the floats or a wingtip
hitting one crash with its name, and every landing lane the challenges can pick keeps 30 m clear.

## Data
Elevation: AWS Open Data Terrain Tiles (Mapzen/Tilezen terrarium), derived from USGS NED/3DEP and SRTM.
Aerial photos and Mansfield Dam's line: USDA, USGS The National Map: Orthoimagery (public domain).
Landmark positions (`src/core/landmarks.ts`): © OpenStreetMap contributors, ODbL, looked up via Nominatim.
Buildings (`public/buildings`): © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright).
