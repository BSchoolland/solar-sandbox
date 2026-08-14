# Architecture

A 2D mining/building/exploration game on round planets, multiplayer from day one.
This document records the decisions we've made and — more importantly — why, so
future work doesn't relitigate them. Change it when a decision actually changes.

## The game, in phases

1. Mine rare resources, build a base with blocks
2. Tech tree, fight creatures
3. Planet files: different planets, biomes on and below the surface
4. Spaceships, travel to other planets (different stats, visuals, life, resources), visit friends' planets
5. Aliens, bosses, more creatures, PVP
6. Maybe: group expeditions, space battles, stations, ground vehicles, base automation

Phases 1–2 are where nearly all engine work lives. Everything later is content
and data if the foundations below hold.

Beyond the phases, three north-star visions. They are not mutually exclusive,
none is committed to, and the rule is that **the tech must not foreclose any
of them**:

- **Terraria-in-space**: many planets, ordinary friend-server multiplayer.
- **Shared galaxy**: fewer but persistent planets on a durable server;
  players cross paths and find each other's discoveries.
- **Living planets**: trees grow block by block, abandoned tunnels slowly
  collapse, weather and a water cycle, creatures that dig and graze, moss
  that turns stone to dirt. Expressed in the five time primitives below; the
  hard problem is dormant time (see Efficiency model).

## Core invariants

These are the load-bearing rules. Breaking one is an architecture change, not a
refactor.

1. **All game logic lives in rectangular tile space `(u, v)`.** `u` is the
   column (wraps around the planet), `v` is depth (0 = surface, increasing
   toward the core). Gravity is `+v`. The round planet is purely a rendering
   projection. No system outside the renderer may reason in polar coordinates.
2. **State is plain serializable data; behavior is code that operates on it.**
   Typed arrays for tiles, plain records for entities. No per-instance state
   trapped in object graphs. This is what makes netcode, saving, replay, and
   headless testing fall out for free.
3. **`shared` imports nothing from `server` or `client`.** If a file in shared
   needs `window` or `Bun`, it is misplaced.
4. **Server owns the world; each client owns its own player's movement**
   (the Terraria model). Blocks, drops, mobs, inventories, damage: server.
   Your own position and animation: your client. No prediction/rollback
   anywhere. PVP hit registration is shooter's-client — this is a game for
   friends; we do not build anti-cheat.
5. **The server sim is deterministic and closed.** It advances purely as a
   function of (state, tick's inbound messages). No `Math.random` (seeded PRNG
   carried in state), no wall clock (tick counter), no environment reads.
   Worldgen hashes integers from the seed, so pristine terrain is
   reproducible anywhere from one integer.
6. **Rendering is a pure reader of state.** The renderer never mutates the sim.
7. **All rates and gameplay constants are configuration.** One `config.ts` in
   shared for the engine, and one per content module beside its code (see
   Engine and content modules). Gameplay constants are expressed in per-second
   units and converted at boot, so changing tick rates never silently changes
   game feel.
8. **The sim consumes `InputFrame`s** (move axis, aim vector, buttons, hotbar)
   and never knows whether one came from keyboard, gamepad, or the network.
   Keyboard+mouse and controller are both first-class from day one.

## Repo layout

```
solar-sandbox/
  packages/
    shared/     # the actual game: sim, worldgen, protocol, registries, config
      src/world/    # tiles, objects, worldgen, the tick scheduler
      src/net/      # protocol and transport
      src/player/   # player state and input frames
      src/util/     # rng, perf
      src/content/  # content modules; nothing outside imports from inside
    server/     # Bun: WebSocket host, authoritative loop, persistence, replay
    client/     # Vite + TS: renderer, input, interpolation, UI
      src/render/   # passes, lighting, GL plumbing
      src/content/  # client half of the content modules
  spikes/       # throwaway experiments; render-spike.html is the renderer reference
```

Engine code lives in the topic directories; everything under `src/content/` is a
content module and is reachable only through the interfaces in
`src/world/objects.ts` and `client/src/render/worldObjects.ts`.

Bun workspaces. TypeScript everywhere, strict.

## World model

Log-polar grid: `N` columns at every depth. Ring radii shrink geometrically by
`S = 1 - 2π/N` per ring so cells stay square at every depth (the map from tile
space to world space is the complex exponential — conformal, so locally always
rotation + uniform scale, never shear). Radius at depth `v` is `R·S^v`. The
core is a solid rendered object, not tiles.

Consequences worth remembering:

- A planet is `columns × rows` of tiles; both are planet-file fields and the
  primary size parameters. The core's visual size is derived (`S^rows`), so
  deep planets have small, distant cores — accepted, not fought. Default is
  the prototype's 240×66 until playing the real game teaches us what sizes
  should be.
- Physics runs in tile units, so movement/feel is identical at every depth. A
  player is ~1.6 tiles tall everywhere and therefore physically smaller near
  the core. Depth zoom makes this invisible. This is world law; don't fight it.
- A planet file is `{seed, size, biome tables, ore tables, palette}` plus
  saved state (tiles, entities, player data). **State transfer and
  persistence are region-granular, never diff-from-genesis**: a pristine
  region costs nothing (regenerate from seed), a touched region is a
  compressed snapshot. A diff entry pays ~4 bytes to say *where*; a snapshot
  pays 1 implied byte per tile and compresses 10–20x, so change-lists lose
  once a region is meaningfully mutated — and a living world eventually
  mutates everything. The seed's job is to make untouched space free, not to
  be a base for patches. Live changes stream as events while connected.
  Today the whole 240×66 planet is one region, sent whole on join — the
  degenerate case of this model, not a different one. Persistence is the
  server writing flat files on an interval; no database until there's a
  demonstrated reason.

Trees are a content module (see below) and the first world-object kind. They
are grid-locked structures layered over terrain rather than terrain block ids:
roots can coexist with dirt, while trunks and canopies occupy negative `v` sky
rows that the terrain array does not store. Synced tree state is plain
`{id, kind, speciesId, anchor, blocks}` data with anchor-relative block
coordinates; energy, random state, attempt count, and scheduling remain
authoritative server-only simulation state. Planet saves must persist that
simulation state alongside visible tree blocks or resumed growth will diverge.
A derived occupancy index normalizes `u` for growth competition and client
lighting.

Species are versioned, validated module data in
`packages/shared/src/content/trees/data/tree-species.json`, keyed by stable explicit IDs rather
than array position. Worldgen chooses among species with positive weights using
a separate position-stable hash, then resolves each tree's physiology, habits,
cadence, and semantic colors through that registry. Tree Studio
(`packages/client/tools/tree-studio`, `bun run tree-studio`) owns this exact data
file. Its practice plots are ignored local files and cannot enter the game
without an explicit promotion. Its preview passes unsaved species through the
same shared growth-attempt function and client tree compositor used by the game,
but models an isolated flat plot rather than terrain and competition. Saving
species deliberately does not hot-swap an active world: restart the game server
and regenerate the planet so deterministic simulation rules cannot change
mid-world.

Trees do not collide with players;
chopping, drops, planting, and reactions to mined supporting terrain arrive
with the item/mining systems rather than being partially implemented here.

## Engine and content modules

The repo splits into an **engine** — world state, protocol, scheduler, worldgen
pipeline, renderer skeleton — and **content modules** that put things in the
world. Trees are the first, and the split exists because of how they arrived:
~2,600 lines of growth rules written by an agent, not read line by line the way
the engine is. Content that has not been fully audited must not be load-bearing,
so it is quarantined.

The rule: **a content module sits entirely behind an interface the engine owns,
and the engine never imports the module.**

- `shared/src/world/objects.ts` is that interface. `WorldObject` is an id and a kind
  and nothing else; `WorldObjectKind` is the hook set — worldgen placement,
  clone, apply-changes, hash contribution, and a per-world `ObjectSimulation`
  whose scheduled tick returns opaque changes plus its next wakeup.
- `client/src/render/worldObjects.ts` is the client half: what a kind
  contributes to the light-material field, and its camera-window render pass.
  Split in two because lighting is plain CPU work and a pass needs GL.
- A module's state is opaque above it. Object payloads cross the wire as
  kind-owned blobs; the receiver dispatches on the kind it already holds for
  that id and throws on a kind nobody registered. Simulation state — energy,
  RNG, occupancy — never leaves the server and is never hashed.
- Registration is one line per side, in `shared/src/content/index.ts` and
  `client/src/content/index.ts`. Those two files are the only places a module is
  named, which is what keeps the dependency pointing one way.
- A module owns its own constants and data files. Tree spacing lives in
  `shared/src/content/trees/`, not in `config.ts`.
- The quarantine is a path: everything under `src/content/` is a module, so
  "unaudited code" is a directory rather than a convention, and deleting a
  module is deleting one directory.

What this buys beyond quarantine: the next kind — plants, machines, whatever
grows or runs on its own clock — implements the same interface instead of
copying tree patterns, and none of it lands in the files we read closely. What
it costs: the engine arbitrates one object id space and one scheduler for
everyone, and there is an indirection between "a tree grew" and "the server
broadcast it".

`WorldObject` deliberately carries no position. A tree anchors to a column and
grows relative to it; a machine will sit in the tile array. Where a kind lives
is the kind's business until something in the engine needs to ask.

## Time

One base clock; everything else is a cadence on top of it. Stolen largely from
Minecraft, which got this right.

- **Base tick** (default 60Hz, configurable): physics, player-adjacent
  entities, anything that must feel instant.
- **System cadences**: each system declares "every N ticks" (fluids every 5,
  mob AI every 10, ...). Staggered so heavy systems don't share a tick.
- **Block update events**: a tile change notifies neighbors, which may react
  (sand falls, water finds an opening, machines notice inputs). Cost scales
  with change, not world size.
- **Scheduled ticks**: a priority queue of `(tick, target, kind)` for anything
  that takes time — fire spread, fluid steps, growth. A target is either a tile
  index or something with its own identity, because not everything that grows
  lives in the tile array. The queue only holds real pending work; a quiet
  planet costs nothing. Trees are its first live consumer: each due event
  analytically accrues energy for elapsed time, attempts at most one growth
  action, and schedules the next attempt.
- **Random ticks**: active regions hand out a few random positions per tick to
  tile types that opt in (grass spread, ambient change). Life without ever
  scanning the world.

These five primitives are the vocabulary for future world behavior. Prefer
expressing a new idea in them over inventing a sixth.

## Efficiency model

**Simulation cost scales with activity near players, never with planet size.**
The world is chunked (ring-band × column-range). Chunks near players are
active; base-tick systems, random ticks, and AI touch only active chunks.
Frozen chunks progress via lazy catch-up where design wants it (store a
timestamp, compute elapsed effect on wake — crops, furnaces). Planet-scale
background life (weather, migrations), if ever wanted, is a deliberately
coarse global system at a slow cadence — a separate, consciously spent budget.

At galaxy scale the same rule goes planetary: **the world runs where there is
an observer; elsewhere it sleeps and catches up on approach** (statistical
fast-forward, designed per system: "9 days passed — advance trees ~k stages,
settle this fraction of unsupported tunnel"). This is what makes the
living-planets vision affordable. Today one 15k-tile planet just ticks
everything, always — measured at effectively zero cost.

## Networking

- **Topology**: one server owns one planet (later possibly several). Solo play
  is the real Bun server on localhost — solo sessions exercise the multiplayer
  path every time. A browser-embedded solo server (same code behind the
  loopback transport) is a packaging option for later, not a maintained path
  now. Visiting a friend's planet is pointing your client at their server.
  Hosted always-on planets are the same Bun process on a VPS; the only new
  needs are identity and discovery, both deferred.
- **Transport abstraction**: tiny interface (`send`, `onMessage`) with two
  implementations — WebSocket and same-process loopback (used by tests; the
  insurance that embedded solo stays cheap to add).
- **Protocol**: typed message unions in `shared/protocol.ts`, JSON first
  (binary is a later optimization), with a version field from day one. The
  tile snapshot rides as a binary blob; the smaller world-object snapshot
  accompanies the JSON welcome, followed by per-object change deltas while
  connected. Those deltas are written and read by the object's kind alone.
- **No client world prediction, including your own mining**: the client's
  world is a mirror mutated only by server events; your block breaks when the
  server says so. On a local server the round-trip is sub-millisecond; over
  the internet the crack animation masks it. Revisit only after real latency
  is felt and hated.
- **Rates** (defaults, all configurable, tuned by play): server ticks at base
  rate; entity snapshots ~20Hz; client state reports ~20Hz. Tile changes are
  reliable events, not snapshots. Remote entities render ~100ms in the past,
  interpolated between snapshots — that is the entire lag-hiding story.
- **Interest management**: none at first (broadcast everything); chunk
  subscription slots behind the same protocol when planets get real.

## Replay, testing, logging

The server records the starting state plus a tick-stamped log of every inbound
message. Replaying that log headlessly (Bun, no client) reproduces the session
byte for byte — golden master tests assert a final `hashWorld(state)`. This is
also the bug-repro mechanism ("send me your session log") and a free demo
recorder. `hashWorld` and the message log exist from the first commit; they
are what make determinism trustworthy rather than aspirational.

## Rendering

Established by `spikes/render-spike.html`; the spike is the reference
implementation for all of this.

- **Pipeline**: draw everything grid-locked axis-aligned into a flat tile-space
  texture (a camera window, ~96×64 tiles, redrawn only when its origin or
  visible world state changes), then one fragment-shader pass performs the
  inverse log-polar warp (screen px → radius/angle → `(u,v)` → sample). Terrain
  uses atlas instances; each world-object kind registers a pass that stamps
  into the same framebuffer (procedural tree composites, cached per tree), so
  content inherits the warp, lighting, and pixel treatment without a parallel
  render path. The buffer extends above the
  surface so airborne sprites and canopies exist. LOD swaps to merged color
  bands at whole-planet zoom.
- **Look**: world-anchored pixels, raw nearest sampling (spike mode 1).
  Texels rotate with the world; camera counter-rotation keeps the area near
  screen center axis-aligned, so crawl lives only at the periphery. Fat-pixel
  AA (mode 2) and screen-anchored pixelation (mode 4) remain one uniform away
  if real art changes the verdict.
- **The jitter theorem** (hard-won, do not rediscover): temporal aliasing is
  *relative* phase change between grids. Rules: integer scales only onto the
  buffer; snap every buffer-drawn position to the buffer texel grid; smooth
  motion belongs to the whole frame, never to individual objects. On a single
  world grid you choose who breathes — the world (snapped camera) or the
  followed target (continuous camera). We escape the theorem with the
  movement layer:
- **Movement layer**: dynamic entities (players, mobs, items, vehicles,
  projectiles) render in a screen-resolution pass after the warp, positioned
  continuously (quantized to screen pixels, not world texels), via the general
  transform: `(u,v)` → screen position + local rotation + depth scale. Their
  pixels sit off the world grid; that is the accepted Terraria trade. Grid-
  locked content lives in the buffer; movers live here.
- **Lighting**: flood propagation with the transmittance decomposition,
  chosen by side-by-side comparison in the lighting lab
  (`packages/client/spikes/lighting`, `/lighting.html` — kept as the tuning
  tool; retune there first, then update `src/render/lighting.ts`). The
  lightmap is one RGBA texel per window tile: RGB = local sources (core,
  later torches), A = sky transmittance. The warp shader converts A to color
  per pixel via the analytic sun — a world direction derived from the
  server-synced `world.tick`, so day/night and the terminator are
  multiplayer-consistent with zero protocol. Flooding runs over a material
  field (`lightMaterials.ts`) rather than the tile array, so terrain and the
  object layer compose outside the algorithm; terrain, wood, and foliage carry
  distinct transmittance so trees shade the world without turning trunks and
  canopy undersides into opaque black shafts. Post look: gamma 0.7, 5 light
  levels + bayer dither, darkness floor 0.01. Entities are tinted CPU-side
  (`EntityDraw.tint`) from the same lightmap; the sky palette is
  single-sourced to GLSL and TS from `lighting.ts`. Lighting is cosmetic
  only — if gameplay ever reads light (spawns, growth), that will be a
  separate, dumber server-side system.
- **Art pipeline**: all visuals come from a sprite atlas. Hand-made pixel art
  (Ben's, deliberately — the human fingerprint on the project), 16px tiles.
  The atlas is a plain PNG + JSON pair; the game only ever loads that pair,
  so any tool can produce it. The current tool is Atlas Studio
  (`packages/client/tools/studio`, `bun run studio`): a browser pixel editor
  backed by a Bun server that owns `atlas.{png,json}` — saving repacks the
  sheet, and the game's Vite dev server hot-reloads it, so art lands in-game
  seconds after a save. PNG encode/decode is server-side (`tools/png.ts`)
  because canvas roundtrips corrupt semi-transparent pixels (premultiplied
  alpha). Later still: an in-game pixel editor as a client debug panel — the
  only tool that can preview art under the warp, in-world, live. Build it
  only after the game exists; tooling is where hobby projects die.

## Blocks, items, enemies: classes for behavior, data for state

The flyweight pattern, i.e. how Minecraft does it. `WaterBlock extends Block`
overrides `onNeighborChanged` / `onScheduledTick` — but exactly one instance
exists, registered at its id; the world stores the id. Same for items
(`onUse`, `onMine`) and enemy kinds (`updateAI` on a kind singleton operating
on plain `{u, v, hp, ...}` records). Full OOP — inheritance, polymorphism,
override-a-method-to-add-a-block — while state stays serializable, hashable,
network-friendly. The line to hold: class instances are stateless behavior +
static properties; anything per-tile or per-entity lives in the data.

**ECS: deliberately deferred.** Plain kind-classes + records until composition
pressure actually appears (machines that are containers that are vehicles).
Because state is plain data, adding component-style optional fields later is a
migration, not a rewrite. That reversibility is the decision.

## Decisions parked, on purpose

- Exact tick/net rates — configurable, tuned by playing, not by faith
- Mining interaction — aim-vector + reach as the starting design, expect weeks
  of feel iteration
- Entity model details — until creatures exist and counts are known
- Final art style call — leaning world-anchored raw; revisit with real art
- Hosted-server identity/auth/discovery — when hosted servers exist
- Region size/boundaries — one boundary should eventually serve rendering
  (camera-window texture), sync, storage, and the active-simulation set;
  defined when planets outgrow "the whole planet is one region"
- ECS — see above

## Build order (Phase 1 vertical slice)

Each step playable:

1. Scaffold: workspace, config, registries with starter blocks, tick/cadence/
   scheduled-tick skeleton, transport interface + loopback, message log +
   `hashWorld` stubs — done
2. Shared sim: tile world, gravity/collision player controller — done
3. Real WS server: welcome carries the world snapshot, clients report player
   state, server relays and owns all tile changes — two browser windows
   seeing each other move and mine — done
4. Mining/placing: block HP, drops, hotbar, all server-authoritative
5. Movement/mining feel polish (open-ended, by design)
