# World design

Captured from the worldgen interview (Aug 2026). Status: discussion notes, not
ratified. Correct what's wrong here; when a piece stops moving, promote it into
ARCHITECTURE.md and delete it from this file.

## Thesis

At its core this is a **sci-fi jungle survival game** — only some "jungles"
are not literally green. Dense, alive, overgrown is the default texture of the
world; other biomes are that same idea in a different idiom (fungal, frozen,
dark), or the contrast against it.

The planet is a mostly solid ball of material, and **excavation is the
exploration verb**. Biomes are pockets and layers of stuff you tunnel between
(the ONI model), not decorated caves you fall through (the Terraria model).
Pre-existing open space — caves, shafts, ruins — is rare and therefore a gift.

The surface is not a different world stapled on top. It is the outermost biome
shell — probably the most important biome, but continuous with everything
below it.

The world is alive and hostile. It does not respect player builds: growth
reclaims what you abandon, and creatures reshape terrain the same way you do —
burrowing, nesting, breaking down walls to reach you. Survival pressure comes
from creatures, not weather or hunger.

Movement is made, not had. Terrain is exaggerated and extreme, players start
with modest mobility, and the gap is closed by building — ladders, ropes,
carved paths. Extreme terrain is not friction; it is what the building game
spends.

The author's hand stays visible: hand-built ruins, dungeons, and points of
interest, and a hand-painted planet layout.

## Working decisions

**The macro map is a data format, not a commitment.** A planet file carries a
low-resolution layout — biome regions, surface relief, POI anchors — and the
tile-level generator consumes it. For now Ben paints that layout by hand;
in phase 4 a macro-map generator can slot in front without reworking anything
downstream. The micro layer keeps a regen button today: same painted macro,
reroll the seed, detail reshuffles.

**Mining is deliberate, and hardness is relative to tool tier.** No
pillar-up-to-cheese-a-fight, no tunnel-away-from-danger at the frontier —
Minecraft's mistake is that mining is fast everywhere from minute one, so the
world switches to the player's side. Here the frontier is always slow, but a
biome you have out-teched becomes soft. "Winning an area" = out-tech its rock
and remove its teeth (dig out the nests, kill the growth sources); then a base
there is the earned victory lap. A base should protect you while you protect
it — the world hurting bases does not mean bases are pointless.

**Reclamation is regeneration.** The attack system and the world-renewal
system are the same system: abandoned areas get overgrown, re-tunneled,
re-nested. Open problem: biology regenerates, geology doesn't — something must
renew minerals if mined-out areas are ever worth returning to. Candidate
fictions: life that concentrates minerals (nests as new veins, plants that
fruit metal the way trees fruit wood), or slow geology at a glacial cadence
(lava contact mineralizing stone). All expressible in the five time
primitives; pick a fiction later.

**Biomes scale difficulty but gate softly.** Deeper/harsher biomes are
genuinely dangerous before you're ready, but no full-ONI hard hazard walls —
this is a game where you run around, not a pure management sim.

**Fluids exist, at middle weight.** Lighter than ONI (no per-cell
mass/temperature/pressure coupling), smarter than Minecraft's infinite
springs. Likely shape: conserved volume, discrete levels per tile, flow on a
cadence. Engine work is deferred, but surface-ocean is one of only three
surface biomes, so fluids are on the critical path for the first real planet,
not optional.

## The midgame trap (ONI's lesson)

ONI loses Ben the moment the colony is doing okay. Diagnosis: its difficulty
is front-loaded into problems that stay solved — nothing contests gains, so
"stable" is an absorbing state and every remaining challenge is elective. The
game runs out of early-game.

The counter-structure, assembled from decisions above:

- **Content lives at the frontier.** Hardness-relative-to-tech means the game
  is always contested somewhere; a secure base is a checkpoint, not a terminal
  state — the camp you push from, not the home you perfect.
- **Reclamation contests the absorbing state** — but entropy prunes the
  *abandoned*, never taxes the attended. If the world nags active bases,
  midgame becomes maintenance drudgery, which is the same quit with extra
  steps. "A base shouldn't be a chore."
- **Each foothold is a manufactured early-game.** Slow frontier mining means
  establishing a base in a new biome is genuinely precarious — night one
  again, underequipped and improvising. The game is a chain of first nights.
- **Punctuation still needed.** Elective goals need drumbeats; this is the
  job bosses (later phases) exist to do.

## Biome roster (brainstorm, no commitment)

Surface:
- **surface-jungle** — the identity of the game expressed on the surface
- **surface-ravines** — rocky, arid, very vertical
- **surface-ocean** — coral, islands, underwater caves

Shallow:
- **shallow-jungle** — the thing you picture when you think of this game:
  plants and trees growing underground, creature nests in the walls, lush
  groundcover, caves and old mineshafts through dirt
- **shallow-caves** — rockier, raw-material rich; still has plants, but
  trades plant-density danger for more enemy danger

Deep:
- **icy depths**
- **fungus overgrowth**
- **deep dark** — spiders, no light, oppressive darkness and cold, creatures
  border on actually scary
- **magma caves**
- **deep jungle** — plants get weirder, older, prehistoric

The macro structure: depth-banded layers with pockets. The jungle thread
running surface → shallow → deep is deliberate — it is the identity biome
family (see Thesis); the rest exist in relation to it.

## The surface (from Ben's sketch)

Slot ravines plunging several tree-heights deep, sharp peaks, ledges carrying
vegetation at every elevation, overhangs, trees on plateaus. Vertical drama is
large relative to a screen — this is terrain you climb and descend through,
not walk across.

Floating terrain is a feature, not a sketch accident — small detached
outcrops, handwaved by the right background art in a 2D sci-fi world.

Engine implication: terrain must occupy rows above the current `v = 0`
baseline. Tree objects already live in negative-`v` sky rows, but peaks and
overhangs mean *tiles* up there too — either the terrain array grows sky rows
or the surface baseline moves deeper into it.

## Open dials

- Mineral-renewal fiction (life vs. geology, or none)
- Fluid model specifics and when to pay the engine cost
- Real planet size and depth — bigger than 240×66, tuned by experiment
- Macro map vocabulary: exactly what the painted layers encode
- Pacification mechanics: how "this area is won" is expressed in state
- Route topology: if gating is soft, does worldgen still need to guarantee a
  survivable path down at every tech stage?
- Collapse rules vs. floating terrain: living-planets imagines abandoned
  tunnels settling, but floating outcrops must persist — so "unsupported
  falls" can't be the naive rule. What distinguishes them?
