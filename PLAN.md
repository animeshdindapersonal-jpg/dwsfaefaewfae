# ULTRAKINETIC — v2.0 "NEURAL WARFARE" UPGRADE PLAN

> Status: **EXECUTED — M1-M7 implemented, 23/23 E2E green, deployed.**
> Scope owner notes in `[DECIDE]` markers = questions sent to you at the bottom.

---

## 0. CONFIRMED BUG (fixed first, in Milestone 1)

### Inverted controls (W goes backward)
**Root cause found & verified in code** — `PlayerController.getInputDirection()`:
```
dirX = move.x·cos(yaw) − move.z·sin(yaw)      // ← both z-terms mirrored
dirZ = move.x·sin(yaw) + move.z·cos(yaw)
```
Three.js camera forward at `rotation.y = yaw` is `(−sin yaw, −cos yaw)`, so the correct
mixing is `dirX = move.x·cos + move.z·sin`, `dirZ = −move.x·sin + move.z·cos`.
The current formula is a **mirror across the facing axis**: fine at yaw 0, increasingly
wrong as you turn, and fully inverted when facing ±X — exactly "W goes back".
**Fix:** corrected basis-vector math (camera-derived forward/right), + new E2E test
that walks W against 8 yaw angles and asserts the velocity aligns with camera forward
(this test FAILS on current code, proving the regression pin).

---

## 1. PYSCRIPT AI BRAIN (`/ai` — Python, embedded, real)

**Stack:** PyScript (Pyodide/WASM) loaded from CDN, numpy for the tactical math.
The TypeScript game stays the renderer/simulation; Python owns **brains & tactics**.

### 1.1 Architecture — dual-channel bridge (no frame stalls)
```
TS GameLoop (60fps)                  Python Brain (Pyodide)           tick 4Hz
┌──────────────────┐   sensor snapshot ┌──────────────────────┐
│ GameDirector     │ ────────────────► │ ai/brain.py          │
│ (TS, three.js)   │                   │  • DirectorAI  (macro: spawns, counters)
│ 38 monsters max  │ ◄──────────────── │  • SquadMind   (micro: per-squad orders)
└──────────────────┘   order broadcast └──────────────────────┘
        │                                       ▲
   HUD telepathy feed                    shared blackboard (per-wave model of YOU)
```
- TS writes a **snapshot** (player pose/vel/weapon/accuracy-by-range/dash-usage/
  camping-heatmap, monster states, threat lines) into a ring buffer.
- Python `SquadMind.tick()` runs at 4 Hz (async, off the render thread):
  evaluates counters, issues orders, updates the player-model.
- Orders return as typed JSON (`FLANK`, `FOCUS:angel-3`, `RETREAT`, `PINCER`,
  `SNIPE_HOLD`, `RUSH`, `SHIELD_TITAN`, `SPAWN:request{species}`) — the TS FSM
  consumes them as **steering intents**, never raw teleports. Deterministic, testable.
- **Fallback:** if PyScript/CDN fails (offline/preview iframe), a compiled TS
  `LocalBrain` with identical interface keeps the game 100% playable — zero
  white-screens, E2E-tested by blocking the CDN in one test run.

### 1.2 "Learns your tactics" — real adaptation, not random
Python maintains an exponential-decay feature model of the player:
- `preferred_range` (EWMA of engagement distances),
- `strafe_bias` / `dash_evade_rate` (dodges per incoming projectile),
- `weapon_affinity[5]`, `headshot_ratio`, `camp_index` (top-3 heatmap cells),
- `aggression` (damage dealt:taken ratio, closing speed).
Each wave the DirectorAI solves a **counter-policy**: e.g. high `dash_evade_rate` →
creepers with predictive detonation + gunner crossfire triangles; high `camp_index` →
sappers to the camp cells + wyvern area denial; sniper affinity → fast zigzag rushers
closing preferred_range. Every counter-decision is logged with its reason string —
the SAME string is rendered in the HUD telepathy feed, so chatter is **grounded in
the actual decision**, never flavor text. Tests assert: feed messages map 1:1 to
orders actually executed that tick.

### 1.3 Telepathy = real comms channel
Monsters publish **callouts** on a shared bus when state transitions fire
(`ON_FLANK_START`, `TARGET_LOCKED:angel`, `REQUESTING_SUPPORT`, `DEPLOYED_SAPPER`,
`REGROUP`). SquadMind subscribes, may accept/deny/redirect — e.g. two flank requests
from the same vector get merged into a PINCER. The HUD renders the accepted callouts
as a glitchy "psychic intercept" feed (this is literally the message log). Monsters
target angels through this channel (threat scoring includes "ally DPS on me").

### 1.4 Files
```
ai/brain.py            SquadMind + DirectorAI + player model + counter-policy tables
ai/bridge.ts           PyScript loader, snapshot ring buffer, order dispatch, TS fallback
ai/protocol.ts         zod-style runtime validators for every order/callout type
public/pyscript.json   runtime config (CDN, numpy)
```

---

## 2. WAVE-END GLITCH TRANSITION (smooth, shader-driven)
On quota clear → 900 ms composed transition (GPU-side, zero frame drops):
1. **0–250 ms** reality "de-rez": fullscreen post pass — RGB split + line-desync +
   block quantization ramps in (custom shader on an ortho quad, WebGL2).
2. **250–650 ms** old arena collapses to voxels (existing geometry dissolved via
   per-mesh scale/noise — pooled, no new allocs); new arena streams in behind
   a scanline wipe; **the Python DirectorAI narrates the new map's tactical brief
   in the telepathy feed** (grounded in the real generated layout stats).
3. **650–900 ms** de-rez reverses; player lands with a chromatic flash + hitstop.
Wave timer, spawner and physics pause gracefully; input is captured but buffered.
E2E: force-complete a wave, assert 0 long frames (>50 ms) during transition window,
assert arena actually changed + no ghost entities (regression from v1 kept pinned).

---

## 3. FULLY SYSTEM-GENERATED MAPS — infinite, never repeated
Replaces v1's "4 fixed archetypes" with a **seeded generative grammar**:

### 3.1 Generator stack (all RNG-driven, zero hand-placed geometry)
- **Wave Chaos Pass:** `seed = H(run_uuid, wave, epoch_salt)`; a **novelty ledger**
  (hash of structural signature: tier histogram, connectivity graph, pad graph) is
  kept per-run in memory + localStorage — the generator **re-rolls** if a signature
  collides with any previous map this run/browsing profile → *no map ever repeats*.
- **Structural grammar:** `EnvironmentClass` chosen by DirectorAI counter-policy +
  RNG: `FLOATING_ISLES` (bright sky, **no walls — fall off and you take 30 damage +
  respawn**, super-jump pads island→island, void kill-plane at y=−30) · `TITAN_YARD`
  (tiered ziggurat + catwalks) · `HELIX_RING` (spiral ramps around a spire) ·
  `SKY_REEF` / `MAGMA_SPINE` / `GLASS_LABYRINTH` (new) — each is a *grammar*, not a
  layout: island counts, radii, tier heights, bridge graphs, pad placement, decor
  density all sampled per seed. Output = colliders (AABB), supports, nav-blockers,
  sky/fog palette, pad graph.
- **Non-blocky kit:** cylinders, hex prisms, cones, torus trims, stepped tiers,
  angled monolith decor, organic low-poly rock (radial-jitter cylinders), trims with
  emissive neon. Shared geometry cache; disposed on teardown (v1 leak fix retained).
- **NavMesh 2.0:** bakes `walkable = !blocked && has-support` so island maps path
  correctly; ground monsters get edge-aware movement (won't walk into void);
  knocked-off monsters fall and die (kill credited to last damager).

### 3.2 Bright/open requirement
`FLOATING_ISLES` + `SKY_REEF` default to bright palettes (sky 0x9fd8ff, warm sun,
light fog, volumetric-ish god-ray cones), no perimeter walls — only void.
Super-jump pads: 3× pad power, ring FX, arc-helper decal; E2E: launch from pad A,
assert ballistic arrival on island B's support AABB.

---

## 4. SYSTEM-GENERATED MONSTERS (procedural species grammar)
**No precrafted monster types.** A `GenomeForge` (TS, seed-driven) assembles each
spawn from a parts grammar — then the **Python brain adopts** the resulting unit:

- **Chassis classes** (role templates the AI reasons over): `RUSHER` (melee lunge,
  zigzag), `MARKSMAN` (strafes, predictive aim, retreats), `BRUTE` (slam AOE,
  enrage), `FLYER` (orbits, fireball bursts — your requested flame wyverns),
  **`SAPPER`** (creeper-style: sneaks low, hiss telegraph, predictive detonation —
  fuse timed to YOUR dash cadence learned by the brain), ** `SPAWNER_QUEEN`**
  (births **baby monsters** — small, fast, weak, erratic), `SNIPER`.
- Each unit = seeded assembly: body plan (torso taper, limb proportions, digitigrade
  vs biped, horn/crown/crest, jaw, tail, wings), palette (biome-harmonized),
  stat spread (hp/speed/damage/cooldowns within role bounds), 1–2 behavior alleles
  (e.g. "opens with strafe", "feints retreat", "pack-bonds with kin").
- **Articulated animated rigs** (procedural skeleton: hips→spine→head/jaw, shoulders
  →elbows→claws, wings with flap cycles, tail chains) — replaces v1 boxes; pooled &
  shared-geometry, still zero-GC. Wounds flash, gibs inherit palette.
- Babies: queens emit broods (2–4) that harass; they inherit parent palette alleles.
- E2E: N=200 generation seeds → assert phenotype diversity (unique body-plan hashes
  > threshold), stat bounds per chassis, animation smoke (limb transforms change),
  memory ceiling (heap delta < budget over 10 waves).

---

## 5. WEAPONS: 13× PULSE CHARGE + CRATE LOOT SYSTEM

### 5.1 Right-mouse PULSE CHARGE (all guns)
Hold RMB → charge 0→1 over 1.1 s (weapon panks/spins up, rising audio, HUD arc
meter); release → **damage ×13 at full charge** (×1+12·charge, so taps stay useful),
with unique per-weapon charged payload: revolver = railbeam pierce, shotgun = core
nova, nailgun = 13-spike fan, RPG = triple warhead, grenade/C4 = bigger radius.
Movement slows 15% while charging (risk/reward); overcharge hold >2 s auto-releases.
`[DECIDE]` Q2: keep quick-tap = legacy alt-fire, hold = charge? (recommended)

### 5.2 Armor crates (random spawns, random system-crafted contents)
- Pooled `SupplyCrate` entities airdrop at wave start + randomly mid-wave (glitch
  flare delivery, bounce-land, idle beacon). Walk over / press **E** to open.
- Loot table (seed-crafted, rarity-weighted, brain-aware — DirectorAI can bias
  counters to your weak weapon affinity):
  - **PULSE RPG** — rocket with splash + knockback; charged = warhead trio.
  - **SCI-FI C4** — throw/stick a charge, detonator on **F** (sticky to geometry,
    remote-detonate; monsters fear it — brain routes around live charges).
  - **PLASMA GRENADE** — arc throw, 1.2 s fuse, area denial; charged = cluster.
  - **MEDKIT (armor/health)** — instant +40 HP or overshield +25.
  - **WEAPON CHIPs** — fire-rate / spread / charge-speed modifiers (stack, capped).
- Ammo economy: pickups grant charges (e.g., C4 ×2, grenades ×4); HUD arsenal strip
  shows charge counts + active chips. E2E: crate spawn→pickup→fire→effect asserted
  for every loot type; no double-pickup race; crates despawn on wave end cleanly.

---

## 6. FLYING FRIENDLY ANGELS (gifted ability)
- **Angel Ally System:** rare "GIFT" event (wave clear with ≥X style, or crate
  drop) grants **1–2 charges** of "SUMMON ANGELS" (key **G**).
- Angels: bright rig (halo, wing pair, lance), fly point-defense orbits around the
  player, prioritize SAPPERs/queens, lance beams + blind fireballs; pooled.
- **Monsters target angels for real:** threat table per monster = damage_taken_from·
  recency + proximity + role bias; SquadMind can broadcast `FOCUS:angel-2` when ally
  DPS exceeds player DPS (they "learn" who the real problem is).
- Angels expire (60 s) with ascend FX; max 2 concurrent (perf + balance).
- E2E: summon → angel damages monster; monster switches target when threatened;
  expiry releases cleanly; ≤2 cap enforced under spam.

---

## 7. POLISH & FEEL (industry-standard pass)
- **Custom cyber cursor:** hand-built SVG data-URI cursors (default reticle + hover
  "target-lock" + crosshair-kill red variant) for menu/HUD; in-game HUD crosshair
  upgraded: animated charge arc, hit-marker ×, kill-confirm bloom.
- Input buffer & coyote-time (80 ms) on jump/dash; dash cancel into slide;
  slide-jump momentum carry — "controller-feel" audit pass.
- Hitstop tiers, damage-direction indicators, kill-feed polish, 4 music intensity
  layers kept in sync with the brain's aggression estimate.
- Per-bome lighting LUTs; god-rays on bright maps; void gradient + wind streaks on
  isles; frame budget guards (auto particle-density scaler if frame > 18 ms).

---

## 8. QUALITY GATES — "0 defect" operationalized
- **CI (deploy.yml v2):** typecheck → unit tests (Vitest, pure systems: brain
  protocol, genome forge, novelty ledger, loot tables) → build → **full Playwright
  E2E** (targeting ~30 tests incl. all v1 regression pins) → only then deploy to
  gh-pages. Red build = no deploy, ever.
- **PyScript-gate test:** run E2E twice — brain ON (CDN reachable) and brain
  FALLBACK (CDN blocked) — both must pass 100%.
- **Perf E2E:** 300 fixed-step sim < 3 s headless; 2 s live rAF cadence; heap
  growth < 25 MB across 10 waves; zero console errors/rejections (strict, as v1).
- **Determinism harness:** seeded runs replay identically (map sig + spawn schedule
  hash comparison) so bug reports are reproducible.

---

## 9. MILESTONES (each independently shippable + tested + deployed)
| # | Deliverable | Est. | Gate |
|---|---|---|---|
| M1 | Controls fix + custom cursor + E2E pin | small | suite green, deploy |
| M2 | Map engine 2.0 (grammar, sky isles, no-repeat ledger, fall physics, super-jumps) | large | new map E2E batch |
| M3 | Monster genome forge + articulated rigs + SAPPER/QUEEN/babies + FLYER flames | large | diversity & perf tests |
| M4 | Charge 13× system + crates/RPG/C4/grenade/medkit + HUD arsenal | large | loot E2E batch |
| M5 | Angels + threat targeting + G-summon | medium | ally E2E batch |
| M6 | PyScript brain: bridge, SquadMind, learning counter-policy, telepathy feed + TS fallback | largest | dual-mode E2E gate |
| M7 | Wave glitch transition shader + polish/feel audit + CI v2 | medium | full suite + deploy |

Recommended order as listed (M1–M2 first de-risks physics/maps that M3–M5 depend on).

---

## 10. HONEST LIMITS (so there are no surprises)
- PyScript = Python in your **browser** (Pyodide/WASM). It cannot run Unity/Unreal
  or other engines; Three.js stays the 3D renderer — Python is the tactical brain.
  That combination is genuinely the strongest browser stack for this design.
- First load pulls Pyodide from CDN (~8–12 s once, cached after). Offline first-run
  → TS fallback brain (game fully playable; telepathy feed labels it "LOCAL LINK").
- "Learns you" persists per-browser (localStorage) `[DECIDE]` Q4.
- No real network multiplayer — "monsters communicate" is in-process real messaging.
