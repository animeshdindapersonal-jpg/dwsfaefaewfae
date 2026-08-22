/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ULTRAKINETIC Generative Map Engine 2.0
 *
 * Fully system-generated arenas: every map is composed at runtime by a seeded
 * generative grammar (counts, radii, heights, angles, connectivity all sampled
 * per seed). Nothing is hand-placed, and a structural-signature novelty ledger
 * guarantees no layout ever repeats within a profile.
 *
 * Environment classes:
 *  - FLOATING_ISLES : bright open sky, NO walls, super-jump pads, void kill-plane
 *  - TITAN_YARD     : enclosed ziggurat + catwalks + cylinder pillars
 *  - HELIX_RING     : octagonal wall ring + spiral steps around a spire
 *  - MAGMA_SPINE    : ridgeline of rock spines with lava glow
 *  - GLASS_LABYRINTH: carved maze of emissive glass walls
 *
 * All solid colliders stay axis-aligned AABBs (instant "baking", zero physics
 * clipping). Visuals use cylinders / hex prisms / cones / torus / stepped tiers
 * so maps never read as "blocky".
 */

import * as THREE from 'three';
import { BoundingBox, ArenaBiome } from './Types';

export interface JumpPad {
  position: THREE.Vector3;
  mesh: THREE.Mesh;
  power: number;
  isSuper: boolean;
}

export interface ArenaData {
  archetype: ArenaBiome | 'AUTO';
  rootGroup: THREE.Group;
  colliders: BoundingBox[]; // all solid AABBs (player + monster collision)
  blockers: BoundingBox[]; // tall obstacles -> navmesh blocked test
  supports: BoundingBox[]; // walkable tops   -> navmesh support test
  walkableNodes: THREE.Vector3[];
  jumpPads: JumpPad[];
  playerSpawn: THREE.Vector3;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  hasGroundPlane: boolean; // false => you can fall off into the void
  killY: number; // fall plane (respawn + damage below this)
  skyColor: number;
  fogColor: number;
  fogDensity: number;
  signature: string; // structural signature for the novelty ledger
  surfaceHeightAt: (x: number, z: number, maxSearch?: number) => number;
}

/** Seeded deterministic RNG (mulberry32). */
function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/* ------------------------------------------------------------------ *
 * Shared geometry cache (created once per session, NEVER disposed)
 * ------------------------------------------------------------------ */
const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  cyl: new THREE.CylinderGeometry(1, 1, 1, 14),
  hex: new THREE.CylinderGeometry(1, 1, 1, 6),
  lowCyl: new THREE.CylinderGeometry(1, 1.12, 1, 9), // tapered low-poly
  cone: new THREE.ConeGeometry(1, 1, 8),
  torus: new THREE.TorusGeometry(1, 0.08, 8, 24),
  sphere: new THREE.SphereGeometry(1, 10, 8),
  rock: [0, 1, 2, 3].map((i) => {
    // radial-jitter "organic" rock columns
    const g = new THREE.CylinderGeometry(1, 1.25, 1, 7, 1);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const rng = makeRng(1337 + i * 777);
    for (let v = 0; v < pos.count; v++) {
      const y = pos.getY(v);
      if (Math.abs(y) < 0.49) {
        const j = 0.82 + rng() * 0.42;
        pos.setX(v, pos.getX(v) * j);
        pos.setZ(v, pos.getZ(v) * j);
      }
    }
    g.computeVertexNormals();
    return g;
  }),
};

interface Palette {
  sky: number;
  fog: number;
  fogDensity: number;
  base: number; // primary structural material
  accent: number; // secondary structure
  trimA: number; // neon trim (emissive)
  trimB: number;
  ground: number; // ground / island top
  ambient: number;
  ambientIntensity: number;
  sunColor: number;
  sunIntensity: number;
}

const PALETTES: Record<string, Palette> = {
  FLOATING_ISLES: {
    sky: 0x9fd9ff, fog: 0xcfeaff, fogDensity: 0.0075,
    base: 0xd8dee9, accent: 0xb9c4d4,
    trimA: 0x00f0ff, trimB: 0xffcf4d,
    ground: 0xe8f0f7,
    ambient: 0xcfe4ff, ambientIntensity: 1.6,
    sunColor: 0xfff2d8, sunIntensity: 1.5,
  },
  TITAN_YARD: {
    sky: 0x0c0d13, fog: 0x0c0d13, fogDensity: 0.02,
    base: 0x1f2029, accent: 0x2b2d3a,
    trimA: 0xff7733, trimB: 0x00f0ff,
    ground: 0x15161d,
    ambient: 0x2a2c40, ambientIntensity: 1.1,
    sunColor: 0xffd9b0, sunIntensity: 0.7,
  },
  HELIX_RING: {
    sky: 0x051217, fog: 0x051217, fogDensity: 0.018,
    base: 0x14262b, accent: 0x1d3a42,
    trimA: 0x00f0ff, trimB: 0x9dffdf,
    ground: 0x0d1c20,
    ambient: 0x1c3a42, ambientIntensity: 1.2,
    sunColor: 0xbdfff0, sunIntensity: 0.8,
  },
  MAGMA_SPINE: {
    sky: 0x160808, fog: 0x1c0a08, fogDensity: 0.024,
    base: 0x241512, accent: 0x33201a,
    trimA: 0xff4411, trimB: 0xffaa00,
    ground: 0x1a0e0a,
    ambient: 0x40180c, ambientIntensity: 1.3,
    sunColor: 0xff9a66, sunIntensity: 0.6,
  },
  GLASS_LABYRINTH: {
    sky: 0x0b0714, fog: 0x0d0918, fogDensity: 0.02,
    base: 0x1b1430, accent: 0x241a40,
    trimA: 0xb44dff, trimB: 0x00f0ff,
    ground: 0x120d20,
    ambient: 0x2c1f4d, ambientIntensity: 1.2,
    sunColor: 0xd9c2ff, sunIntensity: 0.7,
  },
};

const WALL_HEIGHT = 12;

export class ProceduralArenaGenerator {
  // Cached canvas textures (per-session, reused across arenas)
  private rockTexture: THREE.CanvasTexture;
  private floorTexture: THREE.CanvasTexture;
  private hazardTexture: THREE.CanvasTexture;

  constructor() {
    this.rockTexture = ProceduralArenaGenerator.makeNoiseTexture('#7a8494', '#525a68', 3);
    this.floorTexture = ProceduralArenaGenerator.makeFloorTexture();
    this.hazardTexture = ProceduralArenaGenerator.makeHazardTexture();
  }

  /* ------------------------------ textures ------------------------------ */

  private static makeNoiseTexture(light: string, dark: string, speckles: number): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = dark;
    ctx.fillRect(0, 0, 256, 256);
    const rng = makeRng(42);
    for (let i = 0; i < speckles * 400; i++) {
      ctx.fillStyle = rng() > 0.5 ? light : dark;
      const s = 1 + rng() * 3;
      ctx.fillRect(rng() * 256, rng() * 256, s, s);
    }
    ctx.strokeStyle = light;
    ctx.globalAlpha = 0.25;
    for (let i = 0; i < 10; i++) {
      ctx.beginPath();
      ctx.moveTo(rng() * 256, 0);
      ctx.lineTo(rng() * 256, 256);
      ctx.stroke();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }

  private static makeFloorTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#101017';
    ctx.fillRect(0, 0, 512, 512);
    ctx.fillStyle = '#191a26';
    for (let x = 0; x < 2; x++) {
      for (let y = 0; y < 2; y++) ctx.fillRect(x * 258 + 8, y * 258 + 8, 240, 240);
    }
    ctx.strokeStyle = '#2c2d40';
    ctx.lineWidth = 4;
    ctx.strokeRect(8, 8, 496, 496);
    ctx.fillStyle = '#ff0055';
    ctx.fillRect(252, 252, 8, 8);
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(8, 8);
    return tex;
  }

  private static makeHazardTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#111';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#ffbb00';
    for (let i = -256; i < 512; i += 40) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 20, 0);
      ctx.lineTo(i + 276, 256);
      ctx.lineTo(i + 256, 256);
      ctx.closePath();
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }

  /* ------------------------------ public API ------------------------------ */

  /** All non-AUTO classes the AUTO director picks from. */
  public static readonly AUTO_CLASSES: Exclude<ArenaBiome, 'AUTO'>[] = [
    'FLOATING_ISLES', 'TITAN_YARD', 'HELIX_RING', 'MAGMA_SPINE', 'GLASS_LABYRINTH',
  ];

  public generateArena(seed: number, biome: ArenaBiome = 'AUTO'): ArenaData {
    const actual = biome === 'AUTO'
      ? ProceduralArenaGenerator.AUTO_CLASSES[seed % ProceduralArenaGenerator.AUTO_CLASSES.length]
      : biome;
    switch (actual) {
      case 'FLOATING_ISLES': return this.buildFloatingIsles(seed);
      case 'HELIX_RING': return this.buildHelixRing(seed);
      case 'MAGMA_SPINE': return this.buildMagmaSpine(seed);
      case 'GLASS_LABYRINTH': return this.buildGlassLabyrinth(seed);
      case 'TITAN_YARD':
      default: return this.buildTitanYard(seed);
    }
  }

  public disposeArena(arena: ArenaData): void {
    arena.rootGroup.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh || (child as THREE.Line).isLine) {
        const shared = Object.values(GEO).some((set) =>
          Array.isArray(set)
            ? (set as THREE.BufferGeometry[]).includes(mesh.geometry)
            : set === mesh.geometry
        );
        if (mesh.geometry && !shared) {
          mesh.geometry.dispose();
        }
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      }
    });
    arena.rootGroup.clear();
    arena.colliders.length = 0;
    arena.blockers.length = 0;
    arena.supports.length = 0;
    arena.walkableNodes.length = 0;
    arena.jumpPads.length = 0;
  }

  /* ------------------------------ shared builders ------------------------------ */

  private makeArena(ctx: {
    archetype: ArenaBiome;
    palette: Palette;
    hasGroundPlane: boolean;
    killY: number;
    halfW: number;
    halfD: number;
    wallHeight: number;
    seed: number;
    rng: () => number;
    structural: number[];
  }): {
    rootGroup: THREE.Group;
    colliders: BoundingBox[];
    blockers: BoundingBox[];
    supports: BoundingBox[];
    bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
    materials: THREE.Material[];
  } {
    const p = ctx.palette;
    const rootGroup = new THREE.Group();

    const matBase = new THREE.MeshStandardMaterial({ color: p.base, roughness: 0.55, metalness: 0.45 });
    const matAccent = new THREE.MeshStandardMaterial({ color: p.accent, roughness: 0.5, metalness: 0.55 });
    const matGround = new THREE.MeshStandardMaterial({
      color: p.ground, map: ctx.archetype === 'FLOATING_ISLES' ? this.rockTexture : this.floorTexture,
      roughness: 0.7, metalness: 0.25,
    });
    const matRock = new THREE.MeshStandardMaterial({
      color: p.accent, map: this.rockTexture, roughness: 0.85, metalness: 0.15,
    });
    const matTrimA = new THREE.MeshBasicMaterial({ color: p.trimA });
    const matTrimB = new THREE.MeshBasicMaterial({ color: p.trimB });

    // Lighting rig per palette
    const ambient = new THREE.AmbientLight(p.ambient, p.ambientIntensity);
    rootGroup.add(ambient);
    const sun = new THREE.DirectionalLight(p.sunColor, p.sunIntensity);
    sun.position.set(24, 42, 18);
    rootGroup.add(sun);
    for (let i = 0; i < 4; i++) {
      const corner = new THREE.PointLight(i % 2 === 0 ? p.trimA : p.trimB, 2.2, 34, 2);
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      corner.position.set(Math.cos(a) * (ctx.halfW - 6), 6, Math.sin(a) * (ctx.halfD - 6));
      rootGroup.add(corner);
    }

    return {
      rootGroup, colliders: [], blockers: [], supports: [],
      bounds: { minX: -ctx.halfW + 2, maxX: ctx.halfW - 2, minZ: -ctx.halfD + 2, maxZ: ctx.halfD - 2 },
      materials: [matBase, matAccent, matGround, matRock, matTrimA, matTrimB],
    };
  }

  private box(
    g: THREE.Group, w: number, h: number, d: number, x: number, y: number, z: number,
    mat: THREE.Material, colliders: BoundingBox[], role: 'solid' | 'blocker' | 'support' | 'decor',
    rotY = 0
  ): THREE.Mesh {
    const m = new THREE.Mesh(GEO.box, mat);
    m.scale.set(w, h, d);
    m.position.set(x, y, z);
    m.rotation.y = rotY;
    g.add(m);
    if (role !== 'decor') {
      const bb: BoundingBox = {
        minX: x - w / 2, maxX: x + w / 2, minY: y - h / 2, maxY: y + h / 2,
        minZ: z - d / 2, maxZ: z + d / 2,
      };
      colliders.push(bb);
    }
    return m;
  }

  private prism(
    g: THREE.Group, geo: THREE.BufferGeometry, radius: number, h: number,
    x: number, y: number, z: number, mat: THREE.Material,
    colliders: BoundingBox[], role: 'solid' | 'blocker' | 'support' | 'decor',
    rotY = 0, radiusScaleForCollider = 1
  ): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.scale.set(radius, h, radius);
    m.position.set(x, y, z);
    m.rotation.y = rotY;
    g.add(m);
    if (role !== 'decor') {
      const r = radius * radiusScaleForCollider;
      colliders.push({
        minX: x - r, maxX: x + r, minY: y - h / 2, maxY: y + h / 2, minZ: z - r, maxZ: z + r,
      });
    }
    return m;
  }

  /** Stepped staircase of AABBs (climbable via step-up logic). */
  private stairs(
    g: THREE.Group, x0: number, z0: number, dirX: number, dirZ: number,
    width: number, steps: number, stepH: number, stepD: number,
    mat: THREE.Material, colliders: BoundingBox[]
  ): void {
    for (let i = 0; i < steps; i++) {
      const cx = x0 + dirX * stepD * (i + 0.5);
      const cz = z0 + dirZ * stepD * (i + 0.5);
      const h = stepH * (i + 1);
      const w = dirX !== 0 ? stepD : width;
      const d = dirZ !== 0 ? stepD : width;
      this.box(g, w, h, d, cx, h / 2, cz, mat, colliders, 'support');
    }
  }

  private jumpPad(
    g: THREE.Group, x: number, y: number, z: number, power: number, isSuper: boolean,
    pads: JumpPad[], colliders: BoundingBox[]
  ): void {
    const group = new THREE.Group();
    group.position.set(x, y, z);

    const ringMat = new THREE.MeshBasicMaterial({ color: isSuper ? 0xffcf4d : 0x00f0ff });
    const base = new THREE.Mesh(GEO.torus, new THREE.MeshStandardMaterial({
      color: 0x0a0a10, map: this.hazardTexture, metalness: 0.7,
    }));
    base.rotation.x = Math.PI / 2;
    base.scale.set(2, 2, 2);
    group.add(base);

    const glow = new THREE.Mesh(GEO.cyl, ringMat);
    glow.scale.set(isSuper ? 1.5 : 1.15, 0.12, isSuper ? 1.5 : 1.15);
    glow.position.y = 0.1;
    group.add(glow);

    const beamH = isSuper ? 8 : 4;
    const beam = new THREE.Mesh(GEO.cyl, new THREE.MeshBasicMaterial({
      color: isSuper ? 0xffcf4d : 0x00f0ff, transparent: true, opacity: 0.18,
      side: THREE.DoubleSide, depthWrite: false,
    }));
    beam.scale.set(isSuper ? 1.5 : 1.1, beamH, isSuper ? 1.5 : 1.1);
    beam.position.y = beamH / 2;
    group.add(beam);

    g.add(group);
    pads.push({ position: new THREE.Vector3(x, y + 0.2, z), mesh: glow, power, isSuper });
    void colliders;
  }

  private trimRing(
    g: THREE.Group, radius: number, y: number, x: number, z: number, mat: THREE.Material
  ): void {
    const t = new THREE.Mesh(GEO.torus, mat);
    t.rotation.x = Math.PI / 2;
    t.scale.set(radius, radius, radius);
    t.position.set(x, y, z);
    g.add(t);
  }

  /* ------------------------------ TITAN YARD ------------------------------ */

  private buildTitanYard(seed: number): ArenaData {
    const rng = makeRng(seed);
    const halfW = 28, halfD = 28;
    const pal = PALETTES.TITAN_YARD;
    const structural: number[] = [];
    const pads: JumpPad[] = [];

    const { rootGroup, colliders, blockers, supports, bounds, materials } = this.makeArena({
      archetype: 'TITAN_YARD', palette: pal, hasGroundPlane: true, killY: -10,
      halfW, halfD, wallHeight: WALL_HEIGHT, seed, rng, structural,
    });
    const [matBase, matAccent, matGround, matRock, matTrimA, matTrimB] = materials as THREE.MeshStandardMaterial[];

    // Ground slab
    const floor = new THREE.Mesh(GEO.box, matGround);
    floor.scale.set(halfW * 2, 1, halfD * 2);
    floor.position.y = -0.5;
    rootGroup.add(floor);
    supports.push({ minX: -halfW, maxX: halfW, minY: -1, maxY: 0, minZ: -halfD, maxZ: halfD });

    // Perimeter walls + angled outer monolith decor (reads industrial, not blocky)
    const wallT = 2;
    const walls: Array<[number, number, number, number]> = [
      [0, -halfD - wallT / 2, halfW * 2 + wallT * 2, wallT],
      [0, halfD + wallT / 2, halfW * 2 + wallT * 2, wallT],
    ];
    for (const [x, z, w, d] of walls) {
      this.box(rootGroup, w, WALL_HEIGHT, d, x, WALL_HEIGHT / 2, z, matBase, colliders, 'blocker');
    }
    this.box(rootGroup, wallT, WALL_HEIGHT, halfD * 2, -halfW - wallT / 2, WALL_HEIGHT / 2, 0, matBase, colliders, 'blocker');
    this.box(rootGroup, wallT, WALL_HEIGHT, halfD * 2, halfW + wallT / 2, WALL_HEIGHT / 2, 0, matBase, colliders, 'blocker');
    structural.push(WALL_HEIGHT);

    // Neon wall strips
    for (const z of [-halfD + 0.15, halfD - 0.15]) {
      this.box(rootGroup, halfW * 2, 0.22, 0.2, 0, 0.11, z, matTrimA, [], 'decor');
    }

    // Angled outer monolith silhouettes (decor, break the boxiness)
    const monoCount = 6 + Math.floor(rng() * 5);
    structural.push(monoCount);
    for (let i = 0; i < monoCount; i++) {
      const a = rng() * Math.PI * 2;
      const r = halfW + 6 + rng() * 10;
      const h = 8 + rng() * 16;
      const m = this.prism(rootGroup, rng() > 0.5 ? GEO.hex : GEO.lowCyl, 1.4 + rng() * 1.6, h,
        Math.cos(a) * r, h / 2 - 2, Math.sin(a) * r, matAccent, [], 'decor', rng() * Math.PI);
      m.rotation.z = (rng() - 0.5) * 0.22;
    }

    // Central ziggurat (2-4 tiers) with staircases on RNG sides
    const tiers = 2 + Math.floor(rng() * 3);
    structural.push(tiers);
    let radius = 9 + rng() * 2;
    const baseRadius = radius;
    for (let t = 0; t < tiers; t++) {
      const h = 1.6;
      const y = t * h;
      this.prism(rootGroup, t % 2 === 0 ? GEO.lowCyl : GEO.hex, radius, h, 0, y + h / 2, 0,
        t % 2 === 0 ? matBase : matAccent, colliders, 'support');
      this.trimRing(rootGroup, radius + 0.15, y + h, 0, 0, t % 2 === 0 ? matTrimA : matTrimB);
      supports.push({ minX: -radius, maxX: radius, minY: y, maxY: y + h, minZ: -radius, maxZ: radius });
      radius -= 1.7 + rng() * 1.1;
    }

    // Staircases to first tier from RNG compass directions
    const dirs: Array<[number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const stairCount = 2 + Math.floor(rng() * 3);
    structural.push(stairCount);
    for (let i = 0; i < stairCount; i++) {
      const [dx, dz] = dirs[Math.floor(rng() * dirs.length)];
      this.stairs(rootGroup, dx * (baseRadius + 0.2) - dx * 0.001, dz * (baseRadius + 0.2) - dz * 0.001,
        -dx, -dz, 4, Math.ceil(1.6 / 0.5), 0.5, 1.4, matAccent, colliders);
    }

    // Cylinder pillars with torus collars (keep the spawn corridor clear)
    const pillarCount = 7 + Math.floor(rng() * 5);
    structural.push(pillarCount);
    let placed = 0, guard = 0;
    while (placed < pillarCount && guard++ < 80) {
      const px = (rng() * 2 - 1) * (halfW - 7);
      const pz = (rng() * 2 - 1) * (halfD - 7);
      if (this.inSpawnLane(px, pz) || (Math.abs(px) < baseRadius + 3 && Math.abs(pz) < baseRadius + 3)) continue;
      const r = 1.1 + rng() * 0.9;
      const h = 5 + rng() * 5;
      this.prism(rootGroup, GEO.cyl, r, h, px, h / 2, pz, matRock, colliders, 'blocker');
      this.trimRing(rootGroup, r + 0.25, h * 0.75, px, pz, rng() > 0.5 ? matTrimA : matTrimB);
      placed++;
    }

    // Elevated corner platforms + catwalk bridges + jump pads
    const corners: Array<[number, number]> = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
    const cornerCount = 2 + Math.floor(rng() * 3);
    structural.push(cornerCount);
    for (let i = 0; i < cornerCount; i++) {
      const [cx, cz] = corners[i];
      const x = cx * (halfW - 8), z = cz * (halfD - 8);
      const h = 3 + rng() * 2;
      this.prism(rootGroup, GEO.hex, 4.4, h, x, h / 2, z, matBase, colliders, 'support');
      this.trimRing(rootGroup, 4.6, h, x, z, matTrimB);
      supports.push({ minX: x - 4.4, maxX: x + 4.4, minY: 0, maxY: h, minZ: z - 4.4, maxZ: z + 4.4 });
      // catwalk bridge back toward the ziggurat
      const ang = Math.atan2(z, x);
      const walkLen = Math.max(4, Math.hypot(x, z) - baseRadius - 4.4);
      const walk = new THREE.Mesh(GEO.box, matAccent);
      walk.scale.set(walkLen, 0.4, 2.4);
      walk.position.set(x * 0.55, h - 0.2, z * 0.55);
      walk.rotation.y = -ang;
      rootGroup.add(walk);
      const wx = walk.position.x, wz = walk.position.z;
      colliders.push({
        minX: wx - walkLen / 2, maxX: wx + walkLen / 2,
        minY: h - 0.6, maxY: h - 0.2, minZ: wz - 1.2, maxZ: wz + 1.2,
      });
      this.jumpPad(rootGroup, x, h, z, 24, false, pads, colliders);
    }

    // Ground-level pads at classic corners
    for (const [sx, sz] of [[-1, -1], [1, 1]] as Array<[number, number]>) {
      this.jumpPad(rootGroup, sx * 18, 0.1, sz * 18, 24, false, pads, colliders);
    }

    return this.finalizeArena({
      archetype: 'TITAN_YARD', rootGroup, colliders, blockers, supports,
      pads, bounds, pal, hasGroundPlane: true, killY: -10,
      playerSpawn: new THREE.Vector3(0, 1.2, halfD - 8),
      structural, halfW, halfD, rng,
    });
  }

  /* ------------------------------ FLOATING ISLES ------------------------------ */

  private buildFloatingIsles(seed: number): ArenaData {
    const rng = makeRng(seed);
    const pal = PALETTES.FLOATING_ISLES;
    const structural: number[] = [];
    const { rootGroup, colliders, blockers, supports, bounds, materials } = this.makeArena({
      archetype: 'FLOATING_ISLES', palette: pal, hasGroundPlane: false, killY: -30,
      halfW: 40, halfD: 40, wallHeight: 0, seed, rng, structural,
    });
    const [matBase, matAccent, matGround, matRock, matTrimA, matTrimB] = materials as THREE.MeshStandardMaterial[];
    const pads: JumpPad[] = [];

    // ---- main island (tiered organic disc) around (0, 16)
    const mainR = 12 + rng() * 3;
    structural.push(Math.round(mainR * 10));
    const islandCenter = { x: 0, z: 16 };
    this.prism(rootGroup, GEO.rock[0], mainR, 3.2, islandCenter.x, -1.6, islandCenter.z, matRock, colliders, 'solid');
    this.prism(rootGroup, GEO.lowCyl, mainR * 0.86, 1.2, islandCenter.x, 1.0, islandCenter.z, matBase, colliders, 'support');
    this.trimRing(rootGroup, mainR * 0.88, 1.62, islandCenter.x, islandCenter.z, matTrimA);
    supports.push({ minX: islandCenter.x - mainR, maxX: islandCenter.x + mainR, minY: 0, maxY: 1.6, minZ: islandCenter.z - mainR, maxZ: islandCenter.z + mainR });

    // spawn marker obelisk decor
    this.prism(rootGroup, GEO.hex, 0.5, 4.2, islandCenter.x, 3.6, islandCenter.z + 6, matAccent, [], 'decor');
    structural.push(1);

    // ---- satellite islands (4-7), random ring placement with separation
    const sats: Array<{ x: number; z: number; r: number; y: number }> = [];
    const satCount = 4 + Math.floor(rng() * 4);
    structural.push(satCount);
    let guard = 0;
    while (sats.length < satCount && guard++ < 120) {
      const a = rng() * Math.PI * 2;
      const dist = 20 + rng() * 14;
      const x = islandCenter.x + Math.cos(a) * dist;
      const z = islandCenter.z + Math.sin(a) * dist;
      if (Math.abs(x) > 36 || Math.abs(z) > 36) continue;
      if (sats.some((s) => Math.hypot(s.x - x, s.z - z) < 13)) continue;
      const r = 4.5 + rng() * 3.5;
      const y = 2 + rng() * 7;
      sats.push({ x, z, r, y });
      // island: rock underbelly + walkable top
      const rockGeo = GEO.rock[sats.length % GEO.rock.length];
      this.prism(rootGroup, rockGeo, r, 2.6, x, y - 1.3, z, matRock, [], 'decor');
      this.prism(rootGroup, GEO.lowCyl, r, 0.9, x, y + 0.45, z, matBase, colliders, 'support');
      this.trimRing(rootGroup, r + 0.2, y + 0.92, x, z, sats.length % 2 === 0 ? matTrimA : matTrimB);
      supports.push({ minX: x - r, maxX: x + r, minY: y, maxY: y + 0.9, minZ: z - r, maxZ: z + r });
      // cover spire on some islands
      if (rng() > 0.4) {
        const sr = 0.8 + rng() * 0.6;
        const sh = 2.5 + rng() * 2.5;
        this.prism(rootGroup, GEO.rock[(sats.length + 1) % GEO.rock.length], sr, sh,
          x + (rng() - 0.5) * r, y + sh / 2, z + (rng() - 0.5) * r, matAccent, colliders, 'blocker');
      }
      structural.push(Math.round(r * 10), Math.round(y * 10));
    }

    // ---- hop rocks between main and far satellites
    const hopCount = 2 + Math.floor(rng() * 3);
    structural.push(hopCount);
    for (let i = 0; i < hopCount; i++) {
      const s = sats[Math.floor(rng() * sats.length)];
      if (!s) break;
      const t = 0.45 + rng() * 0.2;
      const hx = islandCenter.x + (s.x - islandCenter.x) * t;
      const hz = islandCenter.z + (s.z - islandCenter.z) * t;
      const hr = 1.6 + rng() * 1.2;
      const hy = 0.5 + rng() * 2.5;
      this.prism(rootGroup, GEO.rock[i % GEO.rock.length], hr, 1.6, hx, hy - 0.8, hz, matRock, [], 'decor');
      this.prism(rootGroup, GEO.lowCyl, hr * 0.9, 0.7, hx, hy + 0.35, hz, matAccent, colliders, 'support');
      supports.push({ minX: hx - hr, maxX: hx + hr, minY: hy, maxY: hy + 0.7, minZ: hz - hr, maxZ: hz + hr });
    }

    // ---- SUPER jump pads: main island ring + satellite pads
    const superCount = 2 + Math.floor(rng() * 2);
    structural.push(superCount);
    for (let i = 0; i < superCount && i < sats.length; i++) {
      const s = sats[i];
      const a = Math.atan2(islandCenter.z - s.z, islandCenter.x - s.x);
      this.jumpPad(rootGroup, s.x + Math.cos(a) * (s.r * 0.45), s.y + 0.9, s.z + Math.sin(a) * (s.r * 0.45),
        34 + rng() * 4, true, pads, colliders);
    }
    this.jumpPad(rootGroup, islandCenter.x - 4, 1.6, islandCenter.z - 3, 36, true, pads, colliders);
    this.jumpPad(rootGroup, islandCenter.x + 5, 1.6, islandCenter.z + 3, 33, true, pads, colliders);

    // ---- sky decor: clouds + distant floating shards + god rays
    for (let i = 0; i < 10; i++) {
      const cloud = new THREE.Mesh(GEO.sphere, new THREE.MeshBasicMaterial({
        color: 0xffffff, transparent: true, opacity: 0.16, depthWrite: false,
      }));
      cloud.scale.set(6 + rng() * 10, 1.6 + rng() * 1.4, 4 + rng() * 6);
      cloud.position.set((rng() * 2 - 1) * 60, 14 + rng() * 22, (rng() * 2 - 1) * 60);
      rootGroup.add(cloud);
    }
    for (let i = 0; i < 8; i++) {
      const shard = this.prism(rootGroup, GEO.rock[i % GEO.rock.length], 1 + rng() * 2.2, 3 + rng() * 6,
        (rng() * 2 - 1) * 55, -6 + rng() * 30, (rng() * 2 - 1) * 55, matAccent, [], 'decor', rng() * Math.PI);
      shard.rotation.z = (rng() - 0.5) * 0.5;
    }
    for (let i = 0; i < 4; i++) {
      const ray = new THREE.Mesh(GEO.cone, new THREE.MeshBasicMaterial({
        color: 0xfff3d0, transparent: true, opacity: 0.07, depthWrite: false,
        blending: THREE.AdditiveBlending,
      }));
      ray.scale.set(6 + rng() * 4, 26, 6 + rng() * 4);
      ray.position.set((rng() * 2 - 1) * 30, 14, (rng() * 2 - 1) * 30);
      rootGroup.add(ray);
    }

    return this.finalizeArena({
      archetype: 'FLOATING_ISLES', rootGroup, colliders, blockers, supports,
      pads, bounds, pal, hasGroundPlane: false, killY: -30,
      playerSpawn: new THREE.Vector3(islandCenter.x, 2.8, islandCenter.z + 4),
      structural, halfW: 40, halfD: 40, rng,
    });
  }

  /* ------------------------------ HELIX RING ------------------------------ */

  private buildHelixRing(seed: number): ArenaData {
    const rng = makeRng(seed);
    const pal = PALETTES.HELIX_RING;
    const structural: number[] = [];
    const { rootGroup, colliders, blockers, supports, bounds, materials } = this.makeArena({
      archetype: 'HELIX_RING', palette: pal, hasGroundPlane: true, killY: -10,
      halfW: 28, halfD: 28, wallHeight: WALL_HEIGHT, seed, rng, structural,
    });
    const [matBase, matAccent, matGround, matRock, matTrimA, matTrimB] = materials as THREE.MeshStandardMaterial[];
    const pads: JumpPad[] = [];

    // Ground disc
    const disc = this.prism(rootGroup, GEO.lowCyl, 27, 1, 0, -0.5, 0, matGround, [], 'decor');
    disc.scale.set(27, 1, 27);
    supports.push({ minX: -27, maxX: 27, minY: -1, maxY: 0, minZ: -27, maxZ: 27 });

    // Octagonal wall ring (straight segments approximating a circle)
    const segments = 10 + Math.floor(rng() * 5);
    structural.push(segments);
    const ringR = 26;
    for (let i = 0; i < segments; i++) {
      const a = (i / segments) * Math.PI * 2;
      const x = Math.cos(a) * ringR;
      const z = Math.sin(a) * ringR;
      const segLen = 2 * ringR * Math.tan(Math.PI / segments) + 1.5;
      this.box(rootGroup, segLen, WALL_HEIGHT, 2, x, WALL_HEIGHT / 2, z, matBase, colliders, 'blocker', -a + Math.PI / 2);
      // neon cap rail
      const cap = new THREE.Mesh(GEO.box, matTrimA);
      cap.scale.set(segLen, 0.25, 2.2);
      cap.position.set(x, WALL_HEIGHT - 0.4, z);
      cap.rotation.y = -a + Math.PI / 2;
      rootGroup.add(cap);
    }

    // Central spire of rotating hex prisms
    const spireTiers = 3 + Math.floor(rng() * 3);
    structural.push(spireTiers);
    let sr = 6 + rng() * 2;
    const spireBase = sr;
    for (let t = 0; t < spireTiers; t++) {
      const h = 2.2;
      this.prism(rootGroup, GEO.hex, sr, h, 0, t * h + h / 2, 0, t % 2 ? matAccent : matBase, colliders, 'support', t * 0.5);
      this.trimRing(rootGroup, sr + 0.2, t * h + h, 0, 0, matTrimB);
      supports.push({ minX: -sr, maxX: sr, minY: t * h, maxY: t * h + h, minZ: -sr, maxZ: sr });
      sr *= 0.72;
    }
    // spire crown (decor)
    const crown = this.prism(rootGroup, GEO.cone, spireBase * 0.5, 3.4, 0, spireTiers * 2.2 + 1.7, 0, matTrimA, [], 'decor');

    // Spiral staircase around the spire
    const spiralSteps = 14 + Math.floor(rng() * 8);
    structural.push(spiralSteps);
    for (let i = 0; i < spiralSteps; i++) {
      const a = (i / spiralSteps) * Math.PI * 2.6;
      const r = spireBase + 2.6;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      const h = 0.5 * (i + 1);
      const step = this.box(rootGroup, 3, h, 3, x, h / 2, z, matAccent, colliders, 'support', -a);
      void step;
      supports.push({ minX: x - 1.5, maxX: x + 1.5, minY: 0, maxY: h, minZ: z - 1.5, maxZ: z + 1.5 });
    }

    // Scatter rock clusters (keep spawn lane clear)
    const rocks = 5 + Math.floor(rng() * 4);
    structural.push(rocks);
    let placed = 0, guard = 0;
    while (placed < rocks && guard++ < 60) {
      const x = (rng() * 2 - 1) * 22;
      const z = (rng() * 2 - 1) * 22;
      if (this.inSpawnLane(x, z) || Math.hypot(x, z) < spireBase + 5) continue;
      this.prism(rootGroup, GEO.rock[placed % GEO.rock.length], 1.6 + rng() * 1.6, 3 + rng() * 3.5,
        x, 1.5 + rng(), z, matRock, colliders, 'blocker', rng() * Math.PI);
      placed++;
    }

    // pads
    this.jumpPad(rootGroup, -14, 0.1, -14, 26, true, pads, colliders);
    this.jumpPad(rootGroup, 14, 0.1, 14, 26, true, pads, colliders);
    this.jumpPad(rootGroup, 0, 0.1, -20, 22, false, pads, colliders);
    void crown;

    return this.finalizeArena({
      archetype: 'HELIX_RING', rootGroup, colliders, blockers, supports,
      pads, bounds, pal, hasGroundPlane: true, killY: -10,
      playerSpawn: new THREE.Vector3(0, 1.2, 22),
      structural, halfW: 28, halfD: 28, rng,
    });
  }

  /* ------------------------------ MAGMA SPINE ------------------------------ */

  private buildMagmaSpine(seed: number): ArenaData {
    const rng = makeRng(seed);
    const pal = PALETTES.MAGMA_SPINE;
    const structural: number[] = [];
    const { rootGroup, colliders, blockers, supports, bounds, materials } = this.makeArena({
      archetype: 'MAGMA_SPINE', palette: pal, hasGroundPlane: true, killY: -10,
      halfW: 28, halfD: 28, wallHeight: WALL_HEIGHT, seed, rng, structural,
    });
    const [matBase, matAccent, matGround, matRock, matTrimA, matTrimB] = materials as THREE.MeshStandardMaterial[];
    const pads: JumpPad[] = [];

    const floor = new THREE.Mesh(GEO.box, matGround);
    floor.scale.set(56, 1, 56);
    floor.position.y = -0.5;
    rootGroup.add(floor);
    supports.push({ minX: -28, maxX: 28, minY: -1, maxY: 0, minZ: -28, maxZ: 28 });

    this.box(rootGroup, 58, WALL_HEIGHT, 2, 0, WALL_HEIGHT / 2, -29, matBase, colliders, 'blocker');
    this.box(rootGroup, 58, WALL_HEIGHT, 2, 0, WALL_HEIGHT / 2, 29, matBase, colliders, 'blocker');
    this.box(rootGroup, 2, WALL_HEIGHT, 58, -29, WALL_HEIGHT / 2, 0, matBase, colliders, 'blocker');
    this.box(rootGroup, 2, WALL_HEIGHT, 58, 29, WALL_HEIGHT / 2, 0, matBase, colliders, 'blocker');

    // lava channel glow strips (decor)
    for (const x of [-6, 6]) {
      const strip = new THREE.Mesh(GEO.box, matTrimA);
      strip.scale.set(1.4, 0.06, 56);
      strip.position.set(x, 0.03, 0);
      rootGroup.add(strip);
    }

    // central spine of staggered rock ridges
    const spines = 5 + Math.floor(rng() * 4);
    structural.push(spines);
    for (let i = 0; i < spines; i++) {
      const z = -20 + (40 / Math.max(1, spines - 1)) * i + (rng() - 0.5) * 3;
      const r = 2 + rng() * 2.4;
      const h = 3.5 + rng() * 4.5;
      const x = (rng() - 0.5) * 6;
      this.prism(rootGroup, GEO.rock[i % GEO.rock.length], r, h, x, h / 2, z, matRock, colliders, 'blocker', rng() * Math.PI);
      structural.push(Math.round(r * 10), Math.round(h * 10));
    }

    // safe side plates (elevated hex platforms) with stairs
    const plates = 3 + Math.floor(rng() * 3);
    structural.push(plates);
    for (let i = 0; i < plates; i++) {
      const side = rng() > 0.5 ? 1 : -1;
      const x = side * (14 + rng() * 8);
      const z = -18 + rng() * 36;
      if (this.inSpawnLane(x, z)) continue;
      const h = 2 + rng() * 1.6;
      this.prism(rootGroup, GEO.hex, 3.6, h, x, h / 2, z, matBase, colliders, 'support');
      this.trimRing(rootGroup, 3.8, h, x, z, matTrimB);
      supports.push({ minX: x - 3.6, maxX: x + 3.6, minY: 0, maxY: h, minZ: z - 3.6, maxZ: z + 3.6 });
    }

    // ember geysers (decor cones) + pads
    for (let i = 0; i < 6; i++) {
      const geyser = new THREE.Mesh(GEO.cone, new THREE.MeshBasicMaterial({
        color: 0xff6622, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false,
      }));
      geyser.scale.set(0.9, 2.6 + rng() * 2, 0.9);
      geyser.position.set((rng() * 2 - 1) * 24, 1.3, (rng() * 2 - 1) * 24);
      rootGroup.add(geyser);
    }
    this.jumpPad(rootGroup, -18, 0.1, -18, 25, true, pads, colliders);
    this.jumpPad(rootGroup, 18, 0.1, 18, 25, true, pads, colliders);

    return this.finalizeArena({
      archetype: 'MAGMA_SPINE', rootGroup, colliders, blockers, supports,
      pads, bounds, pal, hasGroundPlane: true, killY: -10,
      playerSpawn: new THREE.Vector3(0, 1.2, 22),
      structural, halfW: 28, halfD: 28, rng,
    });
  }

  /* ------------------------------ GLASS LABYRINTH ------------------------------ */

  private buildGlassLabyrinth(seed: number): ArenaData {
    const rng = makeRng(seed);
    const pal = PALETTES.GLASS_LABYRINTH;
    const structural: number[] = [];
    const { rootGroup, colliders, blockers, supports, bounds, materials } = this.makeArena({
      archetype: 'GLASS_LABYRINTH', palette: pal, hasGroundPlane: true, killY: -10,
      halfW: 28, halfD: 28, wallHeight: WALL_HEIGHT, seed, rng, structural,
    });
    const [matBase, matAccent, matGround, matRock, matTrimA, matTrimB] = materials as THREE.MeshStandardMaterial[];
    const pads: JumpPad[] = [];

    const floor = new THREE.Mesh(GEO.box, matGround);
    floor.scale.set(56, 1, 56);
    floor.position.y = -0.5;
    rootGroup.add(floor);
    supports.push({ minX: -28, maxX: 28, minY: -1, maxY: 0, minZ: -28, maxZ: 28 });

    this.box(rootGroup, 58, WALL_HEIGHT, 2, 0, WALL_HEIGHT / 2, -29, matBase, colliders, 'blocker');
    this.box(rootGroup, 58, WALL_HEIGHT, 2, 0, WALL_HEIGHT / 2, 29, matBase, colliders, 'blocker');
    this.box(rootGroup, 2, WALL_HEIGHT, 58, -29, WALL_HEIGHT / 2, 0, matBase, colliders, 'blocker');
    this.box(rootGroup, 2, WALL_HEIGHT, 58, 29, WALL_HEIGHT / 2, 0, matBase, colliders, 'blocker');

    // DFS maze carve on an 8x8 cell grid (cell 7m, wall thickness 0.8m)
    const N = 8, CELL = 6.5, off = -(N * CELL) / 2;
    const H: boolean[][] = Array.from({ length: N + 1 }, () => Array(N + 1).fill(true)); // horizontal walls
    const V: boolean[][] = Array.from({ length: N + 1 }, () => Array(N + 1).fill(true)); // vertical walls
    const visited: boolean[][] = Array.from({ length: N }, () => Array(N).fill(false));
    const stack: Array<[number, number]> = [[0, 0]];
    visited[0][0] = true;
    while (stack.length) {
      const [cx, cz] = stack[stack.length - 1];
      const neighbors: Array<[number, number, 'H' | 'V', number, number]> = [];
      if (cx > 0 && !visited[cx - 1][cz]) neighbors.push([cx - 1, cz, 'V', cx, cz]);
      if (cx < N - 1 && !visited[cx + 1][cz]) neighbors.push([cx + 1, cz, 'V', cx + 1, cz]);
      if (cz > 0 && !visited[cx][cz - 1]) neighbors.push([cx, cz - 1, 'H', cx, cz]);
      if (cz < N - 1 && !visited[cx][cz + 1]) neighbors.push([cx, cz + 1, 'H', cx, cz + 1]);
      if (!neighbors.length) { stack.pop(); continue; }
      const pick = neighbors[Math.floor(rng() * neighbors.length)];
      const [nx, nz, side, wx, wz] = pick;
      if (side === 'H') H[wx][wz] = false; else V[wx][wz] = false;
      visited[nx][nz] = true;
      stack.push([nx, nz]);
    }
    // knock extra walls for combat flow
    const knock = 10 + Math.floor(rng() * 8);
    structural.push(knock);
    for (let i = 0; i < knock; i++) {
      if (rng() > 0.5) H[Math.floor(rng() * (N + 1))][Math.floor(rng() * (N + 1))] = false;
      else V[Math.floor(rng() * (N + 1))][Math.floor(rng() * (N + 1))] = false;
    }

    const glassMat = new THREE.MeshStandardMaterial({
      color: pal.accent, emissive: new THREE.Color(pal.trimA), emissiveIntensity: 0.55,
      roughness: 0.15, metalness: 0.4, transparent: true, opacity: 0.72,
    });
    const wallH = 3.4;
    let wallCount = 0;
    const lane = (x: number, z: number, w: number, d: number) =>
      !(x + w / 2 < -6 || x - w / 2 > 6 || z + d / 2 < 12 || z - d / 2 > 24);

    for (let i = 0; i <= N; i++) {
      for (let j = 0; j < N; j++) {
        if (!H[i][j]) continue;
        const x = off + j * CELL + CELL / 2;
        const z = off + i * CELL;
        if (lane(x, z, CELL + 0.8, 0.8)) continue;
        const m = new THREE.Mesh(GEO.box, glassMat);
        m.scale.set(CELL + 0.8, wallH, 0.8);
        m.position.set(x, wallH / 2, z);
        rootGroup.add(m);
        colliders.push({ minX: x - (CELL + 0.8) / 2, maxX: x + (CELL + 0.8) / 2, minY: 0, maxY: wallH, minZ: z - 0.4, maxZ: z + 0.4 });
        wallCount++;
      }
    }
    for (let i = 0; i < N; i++) {
      for (let j = 0; j <= N; j++) {
        if (!V[i][j]) continue;
        const x = off + j * CELL;
        const z = off + i * CELL + CELL / 2;
        if (lane(x, z, 0.8, CELL + 0.8)) continue;
        const m = new THREE.Mesh(GEO.box, glassMat);
        m.scale.set(0.8, wallH, CELL + 0.8);
        m.position.set(x, wallH / 2, z);
        rootGroup.add(m);
        colliders.push({ minX: x - 0.4, maxX: x + 0.4, minY: 0, maxY: wallH, minZ: z - (CELL + 0.8) / 2, maxZ: z + (CELL + 0.8) / 2 });
        wallCount++;
      }
    }
    structural.push(wallCount);

    // glowing floor circuit decor
    for (let i = 0; i < 8; i++) {
      const circuit = new THREE.Mesh(GEO.box, i % 2 ? matTrimA : matTrimB);
      circuit.scale.set(CELL * 0.7, 0.04, 0.25);
      circuit.position.set(off + Math.floor(rng() * N) * CELL + CELL / 2, 0.02, off + Math.floor(rng() * N) * CELL + CELL / 2);
      circuit.rotation.y = rng() > 0.5 ? Math.PI / 2 : 0;
      rootGroup.add(circuit);
    }

    this.jumpPad(rootGroup, -21, 0.1, -21, 24, false, pads, colliders);
    this.jumpPad(rootGroup, 21, 0.1, 21, 24, false, pads, colliders);
    this.jumpPad(rootGroup, 0, 0.1, 0, 27, true, pads, colliders);

    return this.finalizeArena({
      archetype: 'GLASS_LABYRINTH', rootGroup, colliders, blockers, supports,
      pads, bounds, pal, hasGroundPlane: true, killY: -10,
      playerSpawn: new THREE.Vector3(0, 1.2, 22),
      structural, halfW: 28, halfD: 28, rng,
    });
  }

  /* ------------------------------ finalize ------------------------------ */

  /** Spawn-lane protector: keep the (0, z 12..24) corridor solid-free so the
   *  player spawn zone and combat lane are always clean (test-relied-upon). */
  private inSpawnLane(x: number, z: number): boolean {
    return x > -6.5 && x < 6.5 && z > 11 && z < 25;
  }

  private finalizeArena(args: {
    archetype: ArenaBiome;
    rootGroup: THREE.Group;
    colliders: BoundingBox[];
    blockers: BoundingBox[];
    supports: BoundingBox[];
    pads: JumpPad[];
    bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
    pal: Palette;
    hasGroundPlane: boolean;
    killY: number;
    playerSpawn: THREE.Vector3;
    structural: number[];
    halfW: number;
    halfD: number;
    rng: () => number;
  }): ArenaData {
    const { rootGroup, colliders, blockers, supports, pads, pal } = args;

    // Blockers = colliders tall enough to obstruct navigation (walls, pillars,
    // spires). Supports already include every walkable top. Colliders that are
    // neither tall (blocker) nor a low walkable top (support) still block
    // bodies (e.g. island flanks) but don't poison the navmesh.
    if (blockers.length === 0) {
      for (const c of colliders) {
        if (c.maxY - c.minY > 2.6 && c.maxY > 1.2) blockers.push(c);
      }
    }

    // Walkable node sampling on supports, clear of blockers
    const walkableNodes: THREE.Vector3[] = [];
    const surfaceHeightAt = (x: number, z: number, maxSearch = 8): number => {
      let best = -Infinity;
      for (const s of supports) {
        if (x >= s.minX && x <= s.maxX && z >= s.minZ && z <= s.maxZ) {
          if (s.maxY <= maxSearch && s.maxY > best) best = s.maxY;
        }
      }
      return best === -Infinity ? 0 : best;
    };
    for (let x = args.bounds.minX; x <= args.bounds.maxX; x += 3) {
      for (let z = args.bounds.minZ; z <= args.bounds.maxZ; z += 3) {
        const y = surfaceHeightAt(x, z, 6);
        if (y === 0 && !args.hasGroundPlane) continue; // void - no node
        let blocked = false;
        for (const b of blockers) {
          if (x > b.minX - 1 && x < b.maxX + 1 && z > b.minZ - 1 && z < b.maxZ + 1) { blocked = true; break; }
        }
        if (!blocked) walkableNodes.push(new THREE.Vector3(x, y, z));
      }
    }

    const signature = `${args.archetype}:${args.structural.map((n) => n.toFixed(0)).join(',')}|${args.rng().toFixed(6)}`;

    return {
      archetype: args.archetype,
      rootGroup,
      colliders,
      blockers,
      supports,
      walkableNodes,
      jumpPads: pads,
      playerSpawn: args.playerSpawn,
      bounds: args.bounds,
      hasGroundPlane: args.hasGroundPlane,
      killY: args.killY,
      skyColor: pal.sky,
      fogColor: pal.fog,
      fogDensity: pal.fogDensity,
      signature,
      surfaceHeightAt,
    };
  }
}
