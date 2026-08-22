<div align="center">

# ULTRAKINETIC

### 3D High-Velocity Stylized Arena Shooter

**[▶ PLAY NOW](https://animeshdindapersonal-jpg.github.io/dwsfaefaewfae/)**

A browser-based, ULTRAKILL-inspired arena FPS built with **React 19 + Three.js + TypeScript + Vite** —
procedurally generated arenas, glitch-flash enemy spawns, dynamic navmesh AI,
object-pooled everything, and a fully procedural Web Audio soundtrack.

</div>

---

## Controls

| Input | Action |
|---|---|
| **WASD / Arrows** | Move |
| **Mouse** | Look (pointer-locked) |
| **Left Click** | Fire (hold for full-auto nailgun) |
| **Right Click (tap)** | Alt-Fire (charge shot / core grenade / stake burst) |
| **Right Click (HOLD)** | **PULSE CHARGE - up to x13 damage on any weapon** |
| **F** | Detonate Sci-Fi C4 charges |
| **G** | Summon friendly ANGEL allies (gift charges) |
| **4 / 5 / 6** | Crate weapons (Pulse RPG / Plasma Grenade / C4) |
| **Shift** | Dash (i-frames, 3 charges) |
| **Space** | Jump / Double Jump |
| **Ctrl / C** | Power Slide |
| **1 / 2 / 3 / Q** | Switch weapons (Revolver / Shotgun / Nailgun) |
| **Esc** | Release cursor / Pause |

**Blood is fuel** — no passive regen; close-range kills and hits within ~7m heal you. Stay aggressive.

## Features

- **Main Menu** — retro-brutalist UI with glitch text, chromatic aberration & scanline toggles,
  audio/video/input options (persisted to localStorage), and an **Arena Setup** panel
  (wave duration in minutes, monsters per wave, difficulty, biome).
- **FPS Controller** — dash with i-frames, double jump, slides, air-strafe, jump pads,
  sub-stepped AABB collision (no wall tunneling), FOV punch, screen shake & hitstop.
- **Floating Weapon System** — 3 procedural guns with sway, bob, recoil, muzzle flash.
  Zero hands, as nature intended.
- **Procedural Arenas** — 4 archetypes (center platform / catwalk cross / bunkers /
  monolith ring) + scattered pillars & jump pads, regenerated **every wave**, with
  GPU resource disposal on teardown and instant navmesh re-bake.
- **Generative Map Engine 2.0** — every arena is composed by a seeded grammar
  (5 environment classes incl. bright open **FLOATING_ISLES** with no walls: fall off
  and the void recalls you; super-jump pads fly you island to island). A persisted
  novelty ledger guarantees **no layout ever repeats**.
- **GenomeForge monsters** — no precrafted types: every spawn is a seeded assembly of
  chassis role (rusher / marksman / brute / flyer / creeper-sapper / brood queen +
  babies), body plan, palette, stats and behavior alleles on an articulated,
  procedurally animated rig.
- **Python AI brain (PyScript)** — a real tactical core (`ai/brain.py`) models your
  playstyle (dash rate, preferred range, weapon affinity), picks counter-doctrines,
  biases spawns/loot, and its decisions render in the **telepathy intercept feed** —
  grounded messages, never flavor text. Falls back to an identical TypeScript brain
  offline.
- **Supply crates** — airdropped armor crates with RPGs, remote-detonation C4,
  plasma grenades, medkits, overshields, weapon chips and angel gifts.
- **Angel allies** — summon flying warriors that fight for you; monsters track real
  threat and will genuinely retarget them.
- **Smooth wave glitch transitions** — reality de-rez, arena voxel collapse and
  re-materialization between waves (zero long frames).
- **Wave Spawner** — endless waves scaled by your menu config; spawns are telegraphed by a
  0.5s neon **glitch flash** (wire cube, scan rings, strobing light) before the monster materializes.
- **AI Monsters** — FSM (Idle/Chase/Attack/Flinch/Die), A* grid navmesh pathfinding with
  string-pulling, flocking separation, wall-sliding collision, melee + ranged archetypes
  (Swarmer / Gunner / Titan).
- **Zero-GC engineering** — strict object pooling for monsters, projectiles, gibs, tracers
  and glitch effects; in-place buffer mutation for tracers; cached materials everywhere.
- **Procedural Audio** — Web Audio synth engine: adaptive cyber-industrial soundtrack whose
  intensity follows your style rank, plus fully synthesized SFX.

## Development

```bash
npm install
npm run dev        # local dev server on :3000
npm run lint       # strict TypeScript check (tsc --noEmit)
npm run build      # production build -> dist/ (relative base, Pages-ready)
npm run test:e2e   # full Playwright E2E suite (Chromium, production build)
```

### E2E Test Suite (`tests/e2e.spec.ts`)

23 Playwright tests cover the entire loop — menu, arena config, spawning, combat,
wave transitions, death/retry, performance smoke — and pin regressions for every bug
fixed in this revision:

1. Ghost monsters on wave change (pool `releaseAll` now resets)
2. Melee multi-hit instant death (one hit per swing)
3. Shots/projectiles passing through walls (geometry occlusion)
4. Player tunneling at dash speed (sub-stepped collision)
5. Alt-fire infinite spam (cooldown enforcement)
6. Monsters floating on elevated spawn nodes (ground clamping)
7. Arena GPU memory leaks per wave (dispose on teardown)
8. Stuck movement keys on tab switch, pointer lock on death screen,
   FOV setting ignored, missing EXIT button, crash on corrupted settings, and more.

The suite asserts **zero console errors / unhandled rejections** across the whole session.

## Deployment (GitHub Pages)

The site deploys automatically via [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml):
every push to `main` runs typecheck + build + E2E, then publishes `dist/` to the
`gh-pages` branch (served at the URL above). The build uses a **relative base (`./`)** so it
works under the repo subpath.

Manual deploy:

```bash
npm run build
npx gh-pages -d dist   # or: git subtree push origin gh-pages
```

## Tech Stack

React 19 · TypeScript 5.8 · Three.js 0.185 · Tailwind CSS 4 · Vite 6 · Playwright · Web Audio API

---
`metadata.json` / `.env.example` are inert artifacts from the original AI Studio scaffold;
the game itself is 100% client-side and needs no API keys.
