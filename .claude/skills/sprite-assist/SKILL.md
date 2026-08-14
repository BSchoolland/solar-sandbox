---
name: sprite-assist
description: Extend or vary Ben's pixel art in his style — new sprite variants, filling out sprite sets from his hand-drawn anchors. Use when asked to draw, generate, or fix sprites for the atlas or practice workspace.
user_invocable: true
---

Work from his pixels, not from impressions. Decode the relevant sprites with
`packages/client/tools/png.ts` (never canvas — premultiplied alpha corrupts)
and dump them as letter-coded pixel grids with a palette census. Study them
until you can state the family's implicit rules: palette bands and their
adjacency grammar, highlight and accent habits, how tiles behave across seams
against every variant they can sit next to. Encode those rules as a linter
script, confirm his existing sprites actually pass it (adjust the rules where
they don't — his art is the spec), and refuse to save anything that fails.

Author new sprites as letter grids in the exact palette, so color drift is
structurally impossible. Render your work nearest-neighbor upscaled beside the
originals and in seam-heavy tiled strips, and actually look at it; iterate
until it disappears into the family. Where he hand-mixes one-off accent
colors, do the same — don't palette-lock what he varies.

Save candidates to the studio practice workspace
(`packages/client/tools/studio/practice/*.png`), never to `atlas.{png,json}`.
Promoting art into the game is Ben's call, after his eye passes it.
