# CLAUDE.md

Project rules, architecture and gotchas are in `AGENTS.md`; read it first. This file holds the current work plan.

**Never commit or push.** The user commits manually. Leave changes in the working tree, say what to review, and at the end of every big update suggest the commit message. Match the repo's style: Spanish, one line, starting with a third-person verb ("Agrega…", "Implementa…"), with no co-author line. If the update mixes unrelated changes, give one message per commit and list each one's files.

## Plan: make the reaction-diffusion skin look closer to the painted jaguar

### Why
Next to the model's painted texture (`Original` palette), our `Jaguar` look reads as polka dots:
- **Coverage.** The painted back (measured on `Jaguar_BaseColor.png`) is 40% black, 18% brown and 42% bare. Ours is mostly bare gold.
- **Shape.** Painted rosettes are irregular, angular and often broken rings, with a brown center that sometimes holds 1–3 small dots. Ours are perfect, identical circles.
- **Regions.** The painted texture has rosettes on the back and flanks, solid blotches on the legs, belly and tail (38% black, 5% brown), and tiny dots on the face. Ours is nearly uniform.
- **Scale.** Painted rosettes are about 1/20 of the UV width, which is our grid at `Spot scale` ≈ 1 (now 2).
- **Colors.** Painted: black (4, 2, 1), brown center (151, 98, 56), bare (233, 179, 108). Our center (172, 96, 30) is too orange.

The goal is "clearly closer", not a copy: the pattern must still come from our Gray-Scott simulation (AGENTS.md requirements).

### State before starting
The uncommitted `Even spot size` change (per-UV-island lookup scale, `patternScaleMap()` in `jaguar.js`) is in the working tree. Keep it as the base. Phase B replaces its lookup scaling with per-cell diffusion, reusing its island rasterization and density measurement. If the user discards it with `git checkout .`, Phase B rebuilds that part.

### Phase A: retune pattern and palette (low effort, biggest win)
**Status: implemented, uncommitted, waiting for the user's review (gate 6).** Result: `Jaguar` f 0.025 / k 0.0575, palette brown (151, 98, 56) for t < 0.18, black 0.21–0.64, transparent from 0.67 (same bands for `Panther` and `Snow Leopard`), `Spot scale` default **2.4**, not 1: the new blobs are bigger in field cells than the old spots. Back coverage 41/19/40 against the painted 38/22/40. Not reached in A: broken rings and the region hierarchy (legs and neck still show outlined rosettes). The harness is in `.claude/tune/` (`harness.js`, `sweep.sh`, `app.html` + `probe.js` for headless app shots).
1. **Tuning harness, outside the repo** (in `.claude/`, which is git-ignored). A Node script loads `reactionDiffusion.js` and `palettes.js` with `vm` (as was done to benchmark `Skin.composite`), runs N steps, composites with the real LUT, and writes a PNG. Use Node `zlib` for the PNG; PIL isn't installed. It also prints the black, brown and bare coverage of the result, so candidates are judged by the numbers above, not by eye alone.
2. **`Spot scale` default 1** (`params.spotScale` in `gui.js`). Keep the slider, maybe 0.5–2.
3. **New f/k for the `Jaguar` preset** (`PATTERNS` in `reactionDiffusion.js`). Search the band between spots and worms (about f 0.026–0.036, k 0.057–0.063) for big, irregular, tightly packed blobs that stay stable. Target about 55–60% ink on the back once the palette is applied.
4. **`Jaguar` palette** (`PALETTES` in `palettes.js`). Make the black ring thicker and the center the measured brown (151, 98, 56). If big spots show a B peak in the middle, map that narrow low-t band back to black for a center dot.
5. Check the `Leopard`, `Stripes` and `Coral` presets and the other palettes at `Spot scale` 1, and retune whatever breaks.
6. **Gate:** show the user before/after screenshots next to `Original`, then go on to B only with their OK.

### Phase B: different parameters per body region (medium effort, gets the hierarchy)
Only valid with the field read at one scale (each cell lands on exactly one place on the body), so `Spot scale` stops tiling the field.
**Resolution risk found in A:** a `Jaguar` blob is about 21 cells across at D = 1, and the look needs it 2.4× smaller on the body. Untiled at 256², that's about 9 cells per blob with a ring about 2 cells thick. Prototype it in the harness first. If it's too coarse, a larger grid costs about (N/256)² in time (384² ≈ 2.25×, over the frame budget at 10 steps/frame), so the fallback is fewer steps per frame or keeping tiling and applying regions only to the palette/mask.
1. **Per-cell parameter arrays** in `ReactionDiffusion`: `f`, `k` and a spot-size factor `s` (`Float32Array`, 256²), plus a uniform fast path when they're constant. Spot size goes as √(D / reaction rate). For each cell, use local time stepping with `dt = min(1, 1/s²)`: diffusion weight `dt·s²`, reaction weight `dt`. This keeps `D·dt` ≤ 1 (explicit Euler is stable for D ≲ 1.25 with this stencil), and steady patterns don't depend on dt. Keep the loop allocation-free. Measure: the target is about 60 fps (10 steps ≤ ~9 ms on the i5 in powersave).
2. **Region map from the painted texture** (built at load time next to `buildSpotMask()` in `palettes.js`, reusing `isInk()`):
   - rosette weight = blurred density of brown ink (the rosette centers), so rosettes go on the back and flanks
   - spot-size factor from the local blob size of the black ink (distance transform, then blur), for big blotches on the legs and tail and small ones elsewhere
   - the face keeps the `Spot mask` shrink: 256² is too coarse to simulate its 2-cell dots
3. **Blend f/k per cell** between a rosette set (Phase A's `Jaguar`) and a blotch set (around `Leopard`, retuned) by rosette weight. `s` = the size factor times the UV density correction (the per-texel density from `patternScaleMap()`'s rasterization). Then remove the per-island lookup scale from `skinColor()`, `Skin.composite()` and `paint()`, so the field is read at plain `uv`.
4. **`Spot scale` changes meaning**: it becomes a global factor in `s` (spot size), no longer a UV repeat. Add a checkbox (e.g. `Body regions`) that turns the region map on or off, for the before/after demo. It replaces `Even spot size`.
5. Presets other than `Jaguar` either use uniform parameters (region map off) or get their own region sets. Decide after seeing them.
6. **Gate:** screenshots and user review.

### Phase C (stretch): two-stage rosettes
After Liu, Liaw and Maini (2006), *Two-stage Turing model for generating pigment patterns on the leopard and the jaguar* (Phys. Rev. E 74, 011914). Stage 1 forms spots. Stage 2 switches the parameters so each spot spreads into a ring that breaks into a cluster around a center, which is the jaguar rosette. Implement it as a preset that changes f/k after N steps and pauses itself once rosettes form. Timebox it: drop it if the harness can't produce rosettes, and say so.

## Polish backlog (earlier recommendations)
Status and suggested order. Items 1 and 4 are covered above. Do the rest one at a time, when the user picks them.

| # | Item | Effort | Status / notes |
|---|---|---|---|
| 1 | **Even spot size across UV islands** (tail was 1.51× denser, spots a third smaller) | medium | Done, uncommitted (`Even spot size`, `patternScaleMap()`). Replaced by per-cell `s` in Phase B |
| 2 | **Seams between UV islands** (spots cut at the base of the tail and some leg pieces) | medium | Can be reduced, not removed, on the UV grid (e.g. let the `Spot mask` fade spots near island borders). Only item 8 removes them fully |
| 3 | **f/k parameter map** in the Pattern folder: click a point to set f and k, presets marked (the Pearson / Karl Sims chart) | medium | Good teaching aid. Precompute a small map image once (or ship one rendered by the harness) |
| 4 | **Different f/k per body region** | low–medium | Now Phase B |
| 5 | **Bump from the reaction-diffusion field**: tilt N in `phong.frag` by the slope of t (sample `uField` at ±1 texel, build a tangent frame), plus a `Bump` slider in the Phong folder | low | Recommended next after the look. Shows Phong reacting to the texture. README Phong section and equation note need updating |
| 6 | **Blinn-Phong toggle** (half vector H = normalize(L+V), `(N·H)^n`) next to plain Phong | low | Presentation comparison. Keep plain Phong the default (requirement) |
| 7 | **Paint directly on the 3D model**: render the model once with UV as color into a `p5.Framebuffer`, read the pixel under the mouse, call `paint(u, v)` | medium | The most impressive interaction upgrade. Orbiting must stay on a modifier key or empty space |
| 8 | **Simulate on the mesh vertices** (mesh Laplacian) instead of the UV grid | high | Removes seams and size differences, but rewrites the core and needs a subdivided mesh. Skip unless there's time |
| 9 | **Small UX**: keyboard shortcuts (Space pause, R reseed, S screenshot), a `Randomize` button, settings saved in the URL | low | Add the shortcuts to the README Controles table |
| 10 | **GitHub Pages** and the README "Ver en línea" URL | 5 min | **Only when the user asks** (AGENTS.md TODO). Settings: deploy from branch `main` / `(root)`; `.nojekyll` is already there |
| 11 | **Gamma correction**: light in linear space (decode sRGB textures and colors, encode at the end), applied the same way in `Skin.composite()` | low | Subtle. Lower priority |

Suggested overall order: Phase A → 5 → Phase B → 3 or 7 → 6, 9, 11 → C / 2 / 8 if time remains. 10 whenever the user asks.

## Every phase and backlog item
- Keep README (Spanish: Controles table, Patrones table, Color/Mapeo UV sections, Estructura) and AGENTS.md (architecture, CPU/GPU sync notes, gotchas, Verify) in sync with the code.
- The palette and field-coordinate math lives in `skinColor()` (`shaders/phong.frag`), `Skin.composite()` and `paint()` (`sketch.js`). Keep all three in agreement.
- Regenerate `docs/screenshots/` (760×470 canvas at the default view, texture at 1024²) once the look settles.
- Verify: headless Chromium (`chromium --headless=new --use-angle=swiftshader --enable-unsafe-swiftshader --virtual-time-budget=9000`, with a probe page using `<base href="/">` under `.claude/`), console clean, painting lands under the cursor, fps about 60, plus AGENTS.md's Verify list.
- No commits; finish with the suggested commit message(s). Delete temporary files afterwards.
