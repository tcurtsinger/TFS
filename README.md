# Lake Travis Ultralight

A three.js flight simulator: a Part 103-class float ultralight over Lake Travis, Texas.

```sh
npm install
npm run fetch:imagery   # the sharp aerial photos, ~110 MB (optional: without them the ground is softer)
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

The pause screen also sets the weather: pick a preset (calm morning, breezy afternoon, gusty front), or set the wind, turbulence, thermals and variometer one by one. Its Settings tab has the **Aircraft** colours (classic red and yellow, lake, cedar or texas: the sail's trim and pinstripe, the floats and the pilot's jacket, in `src/aircraft/colorSchemes.ts`), a **HUD size** (small for big monitors, large for small laptops), and
**Graphics**: auto (the default), high, or low for older graphics cards and laptops. Auto draws
at high until the frame rate in flight stays under 45 fps for 5 s (after the first 10 s of flying),
then drops to low once, says so, and starts at low on later visits; picking a level forgets that
(`src/core/autoGraphics.ts`). Low draws one pixel per CSS pixel
on high-density screens, keeps the 0.5 m photos by the water only within 500 m, draws plainer
tree crowns (80 triangles, no leaf clumps), shortens the trees' range to 1.5 km and the
buildings' to 2 km, and has the lakes reflect only the sky (`src/core/graphics.ts`).

**Reflections:** on high, the lake mirrors the shores, trees, docks, boats, bridges, clouds and the
aircraft itself (`src/world/reflection.ts`). Each frame the scene is drawn a second time, at half
size, from the camera mirrored in the water and cut at the water's surface. The water reads it in
place of the sky's reflection, broken up by the ripples: sharp on glassy water, scattered in a
breeze. Only the lake under or nearest the camera is mirrored, and none is drawn when no lake is in
view.

## Layout
- `src/core` — shared contracts (`contracts.ts`), lat/lon ↔ world (`geo.ts`), fixed-step loop.
- `src/world`, `src/aircraft`, `src/input`, `src/camera`, `src/hud`, `src/activities` — one module each, wired in `src/main.ts`.
- `tools/` — offline scripts (terrain and photo bakes). `public/` — baked assets served as-is.

World units are meters, seconds, radians; +x east, +y up (meters MSL), −z north, origin at Mansfield Dam.

## Terrain
The world is baked once from real elevation into `public/terrain/` (committed), so the game needs
no network. Rebake after changing `src/core/geo.ts` or the settings in `tools/bake-terrain/bake.mjs`:

```sh
npm run bake:terrain                        # downloads are cached in tools/.cache
npm run bake:terrain -- --preview map.png   # also write a shaded map of the result
```

- Detailed area: 8 m cells from the USGS 3DEP 1 m lidar (flown March 2017,
  `tools/bake-terrain/lidar.mjs`), ~20 × 18 km from Mansfield Dam (the origin) west past Pace Bend.
  The game draws them within ~800 m of the camera and coarser beyond.
- Surroundings: 64 m cells (AWS Terrain Tiles) out to ~53 × 49 km, so the horizon is real hills.
  `world.bounds` is this whole area.
- Lake Travis is full, at 681 ft (the lidar was flown with it at 681.5 ft). Lake Austin is at its
  usual 492.8 ft. The bake fills each lake from the lidar's flat water, and the lake bed drops
  from 0.6 m deep at the shore.
- Mansfield Dam's concrete section is modeled (`src/world/damGeometry.ts`, traced from USGS aerial
  photos): crest at 750 ft, road and parapets, spillway piers. The bake cuts the data's dam away
  under it, and `heightAt` includes the dam's top. Lake Travis meets its lake side; Lake Austin
  starts at its foot.
- Starnes Island is under water with the lake full, as it really is (it shows below ~670 ft).

## Aerial photos
The ground shows real aerial photos, in two sets. The game uses the first one it finds:

- **Sharp photos** (`public/imagery-hd/`): the Texas state photos (TxGIO StratMap 2019), flown
  5–23 January 2019 at 15 cm, leaf-off. At ~140 MB they are too big for git, so they live in a
  GitHub release. `npm run fetch:imagery` downloads the one named in `tools/imagery-hd.json` and
  checks its SHA-256; the Pages workflow does the same.
  - 256 m squares at 33 cm per pixel, wherever land is within 600 m of the water (where people
    fly low), streamed in within ~1 km of the camera (~400 m on low graphics).
  - The detailed area's 1 km tiles at 2 m, streamed in within ~3.5 km, an 8 m overview of it, and
    the hills around at 32 m. All come from the same photos, so no seams show between them.
- **Committed photos** (`public/imagery/`): older USGS photos at 4 m (8 m overview, 32 m hills), so
  a fresh checkout has ground without the download.

Both are baked from the terrain, so rebake after the terrain bake (photos are cached in
`tools/.cache`):

```sh
npm run bake:hd        # the sharp set: writes public/imagery-hd and a pack, and says how to publish it
                       #   (-- --source naip: from USDA NAIP 2022 at 0.5 m, as before)
npm run bake:imagery   # the committed set
```

Publishing a new sharp set: run `gh release create` as `bake:hd` prints, then commit
`tools/imagery-hd.json`. The tag carries the pack's checksum, so every bake is its own release.

- The photos show Lake Travis lower than our full lake: the NAIP ones at ~652 ft, the USGS ones at
  ~667 ft. Under our water their banks and water give way to a plain bed that darkens with depth
  (`tools/bake-imagery/bed.mjs`).
- The photos already hold the real sun's light and shade, so the ground shows them as they are,
  with only a touch of relief from the game's sun so the hills still read beside the trees.
- The pause screen's **Ground** switch shows the painted colors instead. If the photos can't load,
  the ground is painted.

## Trees
Cedar and live oak crowns stand where the photos show woods (`src/world/trees.ts`): every ~9 m
spot whose 4 m patches of photo are dark green canopy gets a crown tinted the photo's color, placed
from the photo tiles already loaded around the camera (no extra download), within ~2.2 km. Near
tiles draw rounder crowns and all their trees; farther ones a share, shrinking away at the edge.
The pause screen's **Trees** switch turns them off on slow graphics cards.
- **Solid:** the trees on screen around the aircraft can be hit, near ones and those on the hills past the detailed area ("The right wingtip hit a tree"). Each is hit a little inside its drawn crown, with air under a live oak's crown beside its trunk (`src/world/treeStrikes.ts`). Hidden trees can't be hit.

## Buildings
About 35,000 houses and buildings stand where OpenStreetMap has their footprints (`src/world/buildings.ts`).
- **Heights:** most footprints here carry a measured height, to the roof top. Houses without one get walls of one or two storeys with the roof on top; big buildings get more.
- **Ground:** each building stands on the terrain at its lowest corner, so taller elevation data later needs no rebake.
- **Roofs:** hipped at 7:12, or flat on big footprints and where tagged. The hips rise from eaves standing 0.5 m out past the walls all the way to their ridges, over L, T and U-shaped houses too (`hipRoof` in `src/world/footprint.ts`, a straight skeleton). Their color is the aerial photo right under them, read exactly as the ground reads it (`src/world/photoShader.ts`), so every roof keeps its real look and sharpens with the photos.
- **Walls:** stone, stucco and brick colors, with rows of windows a storey apart: a regular grid on bigger buildings, and on houses wider bays, some blank and some picture windows.
- **Drawing:** one mesh per 1 km photo tile, built near the camera a few milliseconds a frame, within ~3 km. They sink away into the ground at the edge of that range.
- **Solid:** a crash into one names it ("The floats hit a house").
- **Left out:** boathouses on the water, and docks left on Lake Travis's dry bed below full pool.
- **Switch:** the pause screen's **Buildings** switch turns them off.

```
npm run bake:buildings   # footprints from Overpass, cached in tools/.cache/osm (delete to refresh)
```
The bake keeps only footprints and a few tags, simplified to 0.5 m and grouped on the photo tiles, in
`public/buildings` (~0.9 MB).

## Roads
About 1,700 km of roads from OpenStreetMap are painted onto the ground of the detailed area (`src/world/roads.ts`, `src/world/roadShader.ts`).
- **Which:** highways down to residential streets, plus service roads to marinas and parking (no driveways, tracks or paths).
- **Widths:** OSM's `width` where it's tagged, else lanes x a lane width plus shoulders by class. Streets come out about 6 m, two-lane roads 8 m and RR 620 about 19-23 m, as measured on the 2019 state photos.
- **Surface:** OSM's `surface` where it's set. Otherwise the bake reads the January 2019 Texas state photos at 1 m along each road: grey is asphalt, warm and bright is caliche or gravel, and samples under trees are skipped.
- **Markings:** main roads get white edge lines, a double yellow centre line (or a centre turn lane on five-lane stretches) and white dashed lane lines. Streets and unpaved roads get none.
- **Drawing:** in the ground's shader, not as meshes, so roads lie exactly on the terrain at every level of detail and add no draw calls.
  - Each pixel looks up its 16 m cell and the few road pieces stored there.
  - Edges are anti-aliased by the pixel's width across the road.
  - Lines fade out from a few hundred metres, and the roads give way to the photo from high up.
  - The asphalt keeps the photo's light and shade (tree shadows, cars).
  - On the painted ground setting the roads show too.
- **Left out:**
  - Bridges (drawn as decks: see Bridges below) and tunnels.
  - Unpaved streets imported from the US Census map that nobody has checked. Those were found 3-9 m off their real place, and the photo shows them anyway.
- **Trees:** no tree stands on a painted road or within 1 m of its edge.
- **Switch:** the pause screen's **Roads** switch turns the paint off.

```
npm run bake:roads   # roads from Overpass (cached in tools/.cache/osm), surfaces from the state photos (cached in tools/.cache/stratmap-1m)
```
`public/roads` (~270 KB).

## Bridges
Where a road crosses water or a valley, it goes over a concrete deck on piers (`src/world/bridgeLayout.ts`, `src/world/bridges.ts`). They're laid out at load from the baked roads and the terrain, so new elevation needs no rebake.
- **Which:** OSM's bridges. Where the ground dips less than 1.5 m under one, it's a culvert and the road is painted over it. The low-water crossing under RR 620 is left to the photo.
- **Decks:** each end meets the ground at the bridge's end, with a smooth rise between that matches the approach grades and clears water by 2 m.
  - About 1 m deep under short bridges, 2.6 m under long ones.
  - Barriers on both sides, and the road's own lane lines on top.
  - The ground under a deck is shaded, which also hides the photo's own picture of the deck.
- **Piers:** under decks more than 4 m up, at equal spans. RR 620's are every ~64 m, from its deck joints on the 2019 state photos. Abutments close each end.
- **Solid:** the deck, barriers and piers stop the aircraft ("The left wingtip hit the RM 620 bridge"). There's room to fly or taxi under them.
- **Trees:** none under (or just beside) a deck less than 12 m up.
- 21 decks, about 11,000 triangles in two draw calls.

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
Each marina's docks are traced from the aerial photos (built in `src/world/docks.ts`): covered and open slips, walkways and gangways up the bank.
- **The five named marinas** (`src/world/marinaDocks.ts`) are landmarks, with a landing challenge and a windsock on the shore that swings and fills with the wind. They were traced with the lake at ~667 ft; with it full, the gangways run on up to the new shore.
- **31 more marinas and community docks** (`src/world/otherMarinas.ts`) were traced by hand over the 2019 state photos at 15 cm, with the lake within 0.5 m of full. Each roof has its own colour from the photo.
  - They have no names, so a crash says "a marina dock".
  - They're drawn merged per 4 km square: 12 meshes.
- **Boats in the slips:** about two slips in three hold a boat, about 3,400 in all.
  - Power marinas mix bass, ski and wake boats, pontoons and cabin cruisers, the bigger boats more often in the bigger slips (`src/world/boatModels.ts`).
  - The sailing clubs have sailboats with their sails furled under coloured covers. Those are Austin Yacht Club, the piers at Hurst Creek's mouth, the cove by the dam and two more.
  - Within 1.5 km of the camera they are those models, one instanced mesh per kind per marina (or square). Farther off, each one's boats are simple boxes in one mesh.
- **Solid:** the decks are solid. The floats or a wingtip hitting one crash with its name, and every landing lane the challenges can pick keeps 30 m clear.
  - Hurst Harbor's landing mark moved 80 m north, heading 30°, to clear the sailboat piers at Hurst Creek's mouth.
- **Boats:** the moving boats steer round every marina. A boat with nothing in sight (in a pocket between a marina and the shore) first heads for any open water it can see.

## Boat docks
About 2,000 private docks line the shores (`src/world/privateDocks.ts`), found on the 2019 Texas state photos by `npm run bake:docks` (`tools/bake-docks`). In January 2019 the lake stood within 0.5 m of full, so floating docks show where they sit at our level.
- **Finding them:** over our water near the shore, anything clearly brighter than the water or of another colour is a structure. Patches the size and shape of a dock are kept. Boats, wakes, tree shadows and the photo's own bank are left out.
  - On three held-out 1 km² samples counted by hand (`Shared/docks-check.md`), it found 92% of the docks, and 90% of what it found were docks.
  - Bigger patches go to `tools/.cache/docks/marinas.json`; they were traced by hand into `otherMarinas.ts`, which the bake then skips.
- **Looks:** a boathouse is a gabled roof in the photo's colour on posts over a U-shaped deck, open to the lake. An open deck is a plain platform.
  - One instanced mesh per part per 2 km tile, drawn within the buildings' range.
- **Solid:** a dock stops the aircraft ("The floats hit a boat dock", "…a boathouse").
  - Every landing lane the challenges can pick keeps 30 m off them.
  - The boats' chart counts them as no water, and rafts tie up at least 50 m from them.

## Data
Elevation: USGS 3DEP 1 m lidar DEM, TX Central B1 2017 (detailed area), via The National Map; AWS Open Data Terrain Tiles (Mapzen/Tilezen terrarium), derived from USGS NED/3DEP and SRTM (surroundings). Public domain.
Lake levels on the survey dates: Texas Water Development Board, Water Data for Texas.
Aerial photos: TxGIO StratMap 2019 Capital Area orthoimagery, Texas Geographic Information Office, CC0 (sharp set); USDA, USGS The National Map: Orthoimagery (committed set and Mansfield Dam's line), public domain.
Landmark positions (`src/core/landmarks.ts`): © OpenStreetMap contributors, ODbL, looked up via Nominatim.
Buildings (`public/buildings`) and roads (`public/roads`): © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright).
Road surfaces and boat docks (`public/docks`) read from TxGIO StratMap 2019 CapArea orthoimagery (Texas Geographic Information Office), CC0.
