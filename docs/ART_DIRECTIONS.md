# Art direction and motion studies

These are **proposals and prototypes**, not a replacement for the shipped art spec (`docs/ART_STYLE.md`). The live game still runs its current art. A gallery prototype only proves that an HTML/SVG treatment renders; it does not modify the 120 parts or make a physics change.

## Choose on the same drawing

The gallery at [`sprites/index.html`](../sprites/index.html) uses the same shapes with three treatments so comparing line weight and color is fair:

| Treatment | What changes | Motion test | Closest Scribblenauts quality |
| --- | --- | --- | --- |
| **A · Ink** | 2-tone cel fill, ink outline, light squash on landing. | Balloon drifts; flame flickers; anvil lands. | Cute paper-puppet readability with more game-like motion. |
| **B · Paper** | Flat cut-paper silhouettes, smaller shadow, pressed-ink palette. | Stride, drop, sway, steam; no screen shake. | Toy-like cutouts and simple facial marks. |
| **C · Neon** | Cyan/magenta/green glow; no attempt to copy an 80s game. | Same pose vocabulary in the preview; glow does not imply new physics. | **Weakest match** for Scribblenauts. Keep only if the goal changes away from toy-like charm. |

Closest overall: **A** for clay-like round shapes, readable faces and expressive squash; **B** as an optional paper-craft skin if it also has authored faces and poses. This is an editorial judgment from inspecting prototypes, not a measured player study.

The labels `Custom`, `Recipe`, and `Kit part` matter:
- **Custom:** a hand-authored silhouette in `sprites/art.js` for this study. It is not an existing production pack asset.
- **Recipe:** an existing pack assembled on the fly from kit parts. A pack recipe may not equal a polished drawing: for example, `core.anvil` currently combines a hammer and fence, so the anvil study is a custom silhouette instead.
- **Kit part:** an individual existing SVG part.

The gallery has a transparent **Save SVG** still in the selected treatment; that is an export of that prototype drawing. The automatic Recipe previews do **not** mean all packs have been redrawn.

## Procedural textures and the toss lab

- **Procedural textures:** selectable paper grain, halftone dots, diagonal hatch, and scanlines drawn as SVG `<pattern>` fills inside a `<mask>` derived from the sprite silhouette. They are deterministic, work in the saved SVG still, and are clipped to the object rather than covering the background.
- **Toss lab (`sprites/play.html`):** uses the same drawing pipeline plus each treatment's palette and line weight, with a tiny standalone 120 Hz fixed-step circle-physics prototype: gravity, floor/wall collisions, restitution by object family, drag-and-throw, size/weight adjectives (`giant`, `tiny`, `heavy`), lift for `flying`, and an ember for `flaming`. Unknown words generate a deterministic simple creature with a procedural outline; it is a toy fallback, not a proper authored asset.
- **Limits:** the lab uses circles for collision, not compound convex hulls; there is no fire/water chemistry or articulated legs; dragging/rotation are approximations. The production Rust/Rapier engine is untouched.

## Optional Unlimited-SVG tracing

[`docs/UNLIMITED_SVG.md`](UNLIMITED_SVG.md) describes the MIT-licensed Baidu Unlimited-SVG image-to-SVG project and the implemented batch pipeline (`tools/art-trace/`): render reference rasters for many pack objects, trace them on a CUDA GPU, sanitize and normalize to 64×64, apply procedural textures, emit a contact sheet with a report. The GPU trace itself needs a Linux GPU runner; the no-GPU demo and tests run on CPU.

## Motion vocabulary and how it will work

| Method | Status |
| --- | --- |
| Sample silhouettes authored in `sprites/art.js`; preview recolored by palette | Implemented in the prototype |
| Experimental CSS motion in `sprites/motion.css` | Implemented as a visual study; not simulation |
| Existing `npm run build:packs` / `parts/` generation | Existing repo pipeline; not changed here |
| Image-generation service or neural raster sprites | **Not configured / not built** in this change |
| Replacing every pack/object with authored art | **Not done** |
| Regenerating the 120 SVG parts and checking all pack compositions | **Not done** |
| Turning CSS preview motion into live Rapier/CelFx behavior | **Not done** |

A fair procedural route for picking one treatment: define palette, stroke, shadow, and contour rules per treatment, apply them to the finished source drawings, then review contact sheets of a fixed sample of objects before committing a full re-export. Palette swaps are not finished redraws of silhouette or expression.

## Motion vocabulary

- **Rigid object:** gravity, drag/impulse, tilting with travel, a short squash on impact, then rest. The preview is a loop, not a simulation curve.
- **Wheeled object:** wheel rotation should track the axle; suspension can bob; body lean should be visible. Preview: `spin` and `lift`.
- **Creature:** legs alternate around contact and swing; tail and head lag; a creature can react to fire or a loud impact. Preview: `step`, `back`, `tail`, `waddle`.
- **Buoyant/floaty:** drift and rotation with lift; no permanent vertical loop. Preview: `float`.
- **Fire/steam:** short flame flicker, rising steam/dust/splash tied to state or events. Preview: `flick`, `steam`.
- **Rope:** bend along linked segments rather than rotate as one rigid picture. Preview: `swing` is only a stand-in.

The 60-fps physics and presentation are separate concerns. Changes to motion that make objects move in the game must be tested against determinism/replay snapshots; the CSS previews do not change collision, forces, or step hashes.

## Proposed image-assets model (not implemented)

If the project later adds authored raster or AI images, store a distinct original or licensed source per object. A **style** should be a rule set—not just a recolored copy:

```json
{
  "id": "ink",
  "name": "Hand-inked toy",
  "stroke": { "color": "#1b1b1b", "width": 3 },
  "palette": { "wood_primary": "#b07a4b", "wood_dark": "#7a4f2b" },
  "shading": "2-tone-flat",
  "motion": { "squashOnLand": 1.15, "pivot": "contact" },
  "sourceLicense": "CC0-1.0"
}
```

For each object, the images need a source, provenance/license and state-independent anchors (feet/axle/grip). A second image style is a variant of the same licensed source, not a new third-party character. Attribution and license stay attached on export. Avoid using a proprietary character's name, likeness, or sound as a prompt or reference asset.

## Compatibility with the current game

- The current renderer expects an atlas of parts and flat part instances. The gallery is an independent prototype, not wired to the renderer or packs.
- The live **CelFxSystem** emits bounded dust/splash/spark particles and micro-shake from collision events; the existing art spec documents pose channels and presentation motion. This gallery does not claim to change those systems.
- Today the production art spec mandates 3 px world-space ink, 2-tone fills, no gradients/raster assets, 64×64 authored parts, and semantic palette tokens. Paper/Neon do not meet that spec, so choosing them requires an explicit art-spec change and rework of the parts pipeline.

## Reference comparison: Scribblenauts

Reference points researched 2026-12-25; this is a design comparison, **not legal advice**:

- [Scribblenauts series — Wikipedia](https://en.wikipedia.org/wiki/Scribblenauts): 2009 launch by 5th Cell; typed nouns, then adjectives in Super; reviewers praised a cute, paper-doll-like style; criticism included objects that did not behave as players expected.
- [5th Cell — Wikipedia](https://en.wikipedia.org/wiki/5th_Cell): history, sequels, object editor in Unlimited.
- [Wired, 2009](https://www.wired.com/2009/06/scribblenauts/): game had tens of thousands of words researched by people; notebook interface; E-rated choices; abstract ideas were hard to represent as objects.

What to take: fast word-to-object recognition, readable object silhouettes, expressive creatures, and object properties that produce **visible consequences**. What not to do: copy its characters, exact art, branding or sound; promise thousands of unrestricted objects; ship an animation preview and call it a usable physics behavior.

Our open approach: original CC0 art/objects and MIT code (`ASSETS-LICENSE`, `LICENSE`), composable recipes, an in-browser forge, and physics rules with deterministic replay checks. Contributors' code and assets remain under their own licenses unless explicitly dedicated.

## Physics: what Rapier gives us and what we build

[Rapier](https://github.com/dimforge/rapier) is open-source (Apache-2.0 per the GitHub repository metadata on 2026-12-25), with [documentation](https://rapier.rs/docs/). The repo already depends on `rapier2d` 0.22 and has Rust + WASM integration; that is not new here. Rigid-body contact, joints, motors, and convex colliders fit this game. Fire/water/gas phase behavior and game-specific word logic are not automatically free from Rapier—they require our own systems. Perf and cross-OS determinism claims stay pending measured tests.

## What to build next / acceptance checks

1. A real style call: pick Ink or Paper. Do not spend on three visual systems at once.
2. Re-author a fixed sample—cat, anvil, balloon, chai, auto rickshaw—as part recipes with authored silhouettes and anchors; compare at 0.5× / 1× / 2×.
3. Add live pose channels for that sample, test against replay snapshots and mobile frame budget.
4. Define generated/raster provenance and a transformer that applies one chosen rule set without overwriting source art. Do not label palette swaps as redrawn assets.

Visual-show status: the prototype gallery and comparison are code/text artifacts; its browser rendering and motions have not been device-tested in this change.
