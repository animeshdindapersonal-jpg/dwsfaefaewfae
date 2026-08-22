# Bugfix Changelog — "fix all bugs" revision

Every fix below is pinned by an automated Playwright E2E test (`tests/e2e.spec.ts`,
13 tests, run against both the local production build and the live deployment).

## Critical gameplay

| # | Bug | Fix |
|---|-----|-----|
| 1 | **Melee attacks dealt damage every frame** of the strike window (~15 hits × 25 dmg) — a single Swarmer could kill a full-health player in ~0.25s | `attackHasHit` flag: exactly one damage application per swing (`MonsterSystem`) |
| 2 | **Ghost monsters/glitches**: `ObjectPool.releaseAll()` never called `reset()`, so at every wave change all released entities stayed **visible and frozen** in the new arena | `release()`/`releaseAll()` now reset & hide entities (`ObjectPool`) |
| 3 | **Shooting through walls**: hitscan ignored arena geometry — monsters behind pillars/walls could be killed | Raycasts include arena meshes; nearest-surface wins (`GameDirector.executeHitscanShot`) |
| 4 | **Projectiles flew through all geometry** for their entire 3s lifetime | Wall/floor AABB collision each frame (`GameDirector.testProjectileCollisions`) |
| 5 | **Player could tunnel through perimeter walls** at dash speed on slow frames (2.1m/frame > 2m wall) | Movement integrated in ≤0.4m sub-steps (`PlayerController.resolveCollisions`) |
| 6 | **Alt-fire had no cooldown** — the per-weapon `altFireCooldown` registry values were never checked (infinite charge-shots/grenades) | `canAltFire()` enforced; nailgun gained the missing stake-burst alt-fire |
| 7 | **Monsters spawned floating** when an elevated walkable node (bunker roof) was chosen | Spawner only picks ground-level nodes; spawn y clamped to 0.02 |
| 8 | **A\* path aborted early** (200-iteration cap on a ~676-node grid) → fallback beelined into walls → monsters stuck | Cap raised to 2500 (still sub-ms) |
| 9 | **Flinch knockback shoved monsters through walls** | Knockback now uses the same collision-swept movement as chasing |

## Performance (the "locked 60 FPS, zero GC spikes" requirement)

| # | Bug | Fix |
|---|-----|-----|
| 10 | `STATS_UPDATED` emitted **every frame** → full React HUD re-render at 60Hz | Throttled to 10 Hz (+ final snapshot on death) |
| 11 | New `Float32Array` + `BufferAttribute` allocated **per shot** for tracers | Preallocated buffer mutated in place (`RailTracer`) |
| 12 | New `MeshBasicMaterial` allocated **per hit** (flash-white) — GPU leak + GC churn; non-flinch hits were **never restored** (monsters stayed permanently white); `restoreMaterials()` also used wrong GUNNER scales | Two cached materials per entity, mutated in place; timed flash restores for every hit; single `MONSTER_SPECS` source of truth |
| 13 | Every wave **leaked the entire old arena's geometries/materials** to the GPU | `ProceduralArena.disposeArena()` on wave teardown + full scene disposal on unmount |
| 14 | Shotgun rebuilt the monster-raycast target list **per pellet** (8× redundant) | Hoisted out of the pellet loop |
| 15 | Blood-heal procced **per pellet** (shotgun = instant full heal) | Once per shot |

## UX / robustness / correctness

| # | Bug | Fix |
|---|-----|-----|
| 16 | Corrupted `localStorage` settings crashed the app at boot (raw `JSON.parse` in state initializers) | Defensive parse + deep merge over defaults (`App.loadSettings`) |
| 17 | FOV video setting ignored in-game (hardcoded 85/96/102); render scale never applied | `player.baseFov` driven by settings, applied live; pixel ratio × renderScale |
| 18 | Pointer stayed locked on the Game Over screen → modal unusable | Lock released on `GAME_OVER` |
| 19 | Nailgun flagged `isAutomatic` but click-only | Hold-to-fire with mouse-up/pointer-unlock/blur clearing |
| 20 | Alt-tab left movement keys stuck ("eternal slide"), wave race could double-complete, `PLAYER_DAMAGED` double-emitted | `clearAllKeys()` on blur; completion lock; single emit path |
| 21 | Key auto-repeat burned the double-jump while holding Space | `e.repeat` ignored |
| 22 | Random pillars could spawn **on the player spawn** (stuck inside geometry at wave start) or **on jump pads** | Keep-clear exclusion zones in the generator |
| 23 | Style event feed accumulated forever; Game Over fade-in class was never defined; HUD divide-by-zero on 0 quota; missing EXIT button; wrong control guide text | Expiring feed entries, `animate-fade-in` keyframes, quota guard, EXIT button with graceful fallback, corrected text |
| 24 | Jump pads re-triggered every frame inside the volume (audio spam) | 0.6s per-pad retrigger cooldown |

## Deployment

| # | Bug | Fix |
|---|-----|-----|
| 25 | Vite default `base: '/'` → **all assets 404 on GitHub Pages** subpath | `base: './'` + repo restructured to root |
| 26 | No CI/CD | `deploy.yml`: typecheck + build + publish `dist/` to `gh-pages` on every push to `main` |
