/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Procedural Brutalist Arena Generator with Instant Static Collider Baking
 */

import * as THREE from 'three';
import { BoundingBox } from './Types';

export interface JumpPad {
  position: THREE.Vector3;
  mesh: THREE.Mesh;
  power: number;
}

export interface ArenaData {
  rootGroup: THREE.Group;
  colliders: BoundingBox[];
  walkableNodes: THREE.Vector3[];
  jumpPads: JumpPad[];
  playerSpawn: THREE.Vector3;
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
}

export class ProceduralArenaGenerator {
  private floorTexture: THREE.CanvasTexture;
  private wallTexture: THREE.CanvasTexture;
  private trimTexture: THREE.CanvasTexture;
  private hazardTexture: THREE.CanvasTexture;

  constructor() {
    this.floorTexture = this.generateFloorTexture();
    this.wallTexture = this.generateWallTexture();
    this.trimTexture = this.generateTrimTexture();
    this.hazardTexture = this.generateHazardTexture();
  }

  private generateFloorTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;

    // Dark brutalist concrete/metal tiles with neon seam lines
    ctx.fillStyle = '#111116';
    ctx.fillRect(0, 0, 512, 512);

    ctx.fillStyle = '#1a1a24';
    ctx.fillRect(8, 8, 240, 240);
    ctx.fillRect(264, 8, 240, 240);
    ctx.fillRect(8, 264, 240, 240);
    ctx.fillRect(264, 264, 240, 240);

    // Grunge noise & bevel
    ctx.strokeStyle = '#2d2d3f';
    ctx.lineWidth = 4;
    ctx.strokeRect(8, 8, 240, 240);
    ctx.strokeRect(264, 8, 240, 240);
    ctx.strokeRect(8, 264, 240, 240);
    ctx.strokeRect(264, 264, 240, 240);

    // Neon grid crosshair accents
    ctx.fillStyle = '#ff0055';
    ctx.fillRect(252, 252, 8, 8);
    ctx.fillRect(0, 0, 8, 8);
    ctx.fillRect(504, 0, 8, 8);
    ctx.fillRect(0, 504, 8, 8);
    ctx.fillRect(504, 504, 8, 8);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(8, 8);
    return tex;
  }

  private generateWallTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#0b0b10';
    ctx.fillRect(0, 0, 512, 512);

    // Brutalist vertical panel slits
    ctx.fillStyle = '#151520';
    for (let x = 0; x < 512; x += 64) {
      ctx.fillRect(x + 4, 16, 56, 480);
      ctx.fillStyle = '#ff003c22';
      ctx.fillRect(x + 28, 32, 8, 448);
      ctx.fillStyle = '#151520';
    }

    ctx.strokeStyle = '#222233';
    ctx.lineWidth = 2;
    ctx.strokeRect(0, 0, 512, 512);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }

  private generateTrimTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#050508';
    ctx.fillRect(0, 0, 256, 256);

    // Glowing cyan line
    ctx.fillStyle = '#00f0ff';
    ctx.fillRect(0, 120, 256, 16);

    const tex = new THREE.CanvasTexture(canvas);
    return tex;
  }

  private generateHazardTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;

    // Caution yellow/black chevrons
    ctx.fillStyle = '#111';
    ctx.fillRect(0, 0, 256, 256);

    ctx.fillStyle = '#ffbb00';
    for (let i = -256; i < 512; i += 40) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 20, 0);
      ctx.lineTo(i + 20 + 256, 256);
      ctx.lineTo(i + 256, 256);
      ctx.closePath();
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }

  public generateArena(seed: number, biome = 'BRUTALIST'): ArenaData {
    const rootGroup = new THREE.Group();
    const colliders: BoundingBox[] = [];
    const walkableNodes: THREE.Vector3[] = [];
    const jumpPads: JumpPad[] = [];

    // Pseudo-random deterministic generator based on seed
    let s = seed;
    const rand = () => {
      s = (s * 9301 + 49297) % 233280;
      return s / 233280;
    };

    const arenaWidth = 56;
    const arenaDepth = 56;
    const halfW = arenaWidth / 2;
    const halfD = arenaDepth / 2;
    const wallHeight = 12;

    // Materials
    const floorMat = new THREE.MeshStandardMaterial({
      map: this.floorTexture,
      roughness: 0.7,
      metalness: 0.3,
    });

    const wallMat = new THREE.MeshStandardMaterial({
      map: this.wallTexture,
      roughness: 0.6,
      metalness: 0.4,
    });

    const pillarMat = new THREE.MeshStandardMaterial({
      color: 0x1f1f2e,
      roughness: 0.4,
      metalness: 0.7,
    });

    const neonRedMat = new THREE.MeshBasicMaterial({ color: 0xff0044 });
    const neonCyanMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff });
    const neonYellowMat = new THREE.MeshBasicMaterial({ color: 0xffaa00 });

    // 1. Main Floor
    const floorGeo = new THREE.PlaneGeometry(arenaWidth, arenaDepth);
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = 0;
    floorMesh.receiveShadow = true;
    rootGroup.add(floorMesh);

    // Floor Collider
    colliders.push({
      minX: -halfW,
      maxX: halfW,
      minY: -2,
      maxY: 0,
      minZ: -halfD,
      maxZ: halfD,
    });

    // 2. Perimeter Walls with Glowing Trims
    const wallThickness = 2;
    const wallGeoX = new THREE.BoxGeometry(arenaWidth, wallHeight, wallThickness);
    const wallGeoZ = new THREE.BoxGeometry(wallThickness, wallHeight, arenaDepth);

    // North Wall (-Z)
    const wallN = new THREE.Mesh(wallGeoX, wallMat);
    wallN.position.set(0, wallHeight / 2, -halfD - wallThickness / 2);
    rootGroup.add(wallN);
    colliders.push(this.meshToAABB(wallN, arenaWidth, wallHeight, wallThickness));

    // South Wall (+Z)
    const wallS = new THREE.Mesh(wallGeoX, wallMat);
    wallS.position.set(0, wallHeight / 2, halfD + wallThickness / 2);
    rootGroup.add(wallS);
    colliders.push(this.meshToAABB(wallS, arenaWidth, wallHeight, wallThickness));

    // West Wall (-X)
    const wallW = new THREE.Mesh(wallGeoZ, wallMat);
    wallW.position.set(-halfW - wallThickness / 2, wallHeight / 2, 0);
    rootGroup.add(wallW);
    colliders.push(this.meshToAABB(wallW, wallThickness, wallHeight, arenaDepth));

    // East Wall (+X)
    const wallE = new THREE.Mesh(wallGeoZ, wallMat);
    wallE.position.set(halfW + wallThickness / 2, wallHeight / 2, 0);
    rootGroup.add(wallE);
    colliders.push(this.meshToAABB(wallE, wallThickness, wallHeight, arenaDepth));

    // Glowing perimeter neon strip
    const stripGeoX = new THREE.BoxGeometry(arenaWidth, 0.2, 0.2);
    const stripN = new THREE.Mesh(stripGeoX, neonCyanMat);
    stripN.position.set(0, 0.1, -halfD + 0.1);
    rootGroup.add(stripN);

    const stripS = new THREE.Mesh(stripGeoX, neonCyanMat);
    stripS.position.set(0, 0.1, halfD - 0.1);
    rootGroup.add(stripS);

    // 3. Procedural Platforms, Ramps, Pillars & Covers
    const layoutType = Math.floor(rand() * 4); // 4 core arena archetypes
    const gridSize = 4;
    const cols = Math.floor(arenaWidth / gridSize);
    const rows = Math.floor(arenaDepth / gridSize);

    // Internal grid occupancy
    const occupied = new Set<string>();
    const markOccupied = (gx: number, gz: number, spanX = 1, spanZ = 1) => {
      for (let dx = 0; dx < spanX; dx++) {
        for (let dz = 0; dz < spanZ; dz++) {
          occupied.add(`${gx + dx},${gz + dz}`);
        }
      }
    };

    // Center arena landmark based on archetype
    if (layoutType === 0) {
      // Central High Platform with 4 corner pillars
      const centerPlatGeo = new THREE.BoxGeometry(16, 2.5, 16);
      const centerPlat = new THREE.Mesh(centerPlatGeo, pillarMat);
      centerPlat.position.set(0, 1.25, 0);
      rootGroup.add(centerPlat);
      colliders.push(this.meshToAABB(centerPlat, 16, 2.5, 16));

      // Neon trim around central platform
      const platTrimGeo = new THREE.BoxGeometry(16.2, 0.2, 16.2);
      const platTrim = new THREE.Mesh(platTrimGeo, neonRedMat);
      platTrim.position.set(0, 2.5, 0);
      rootGroup.add(platTrim);

      markOccupied(Math.floor(cols / 2) - 2, Math.floor(rows / 2) - 2, 4, 4);

      // Walkable nodes on top of platform
      for (let x = -6; x <= 6; x += 3) {
        for (let z = -6; z <= 6; z += 3) {
          walkableNodes.push(new THREE.Vector3(x, 2.5, z));
        }
      }
    } else if (layoutType === 1) {
      // Cross-shape arena with Elevated catwalks
      const catwalkMat = new THREE.MeshStandardMaterial({ color: 0x181822, metalness: 0.8, roughness: 0.3 });
      
      const beamXGeo = new THREE.BoxGeometry(32, 2.0, 6);
      const beamX = new THREE.Mesh(beamXGeo, catwalkMat);
      beamX.position.set(0, 1.0, 0);
      rootGroup.add(beamX);
      colliders.push(this.meshToAABB(beamX, 32, 2.0, 6));

      const beamZGeo = new THREE.BoxGeometry(6, 2.0, 32);
      const beamZ = new THREE.Mesh(beamZGeo, catwalkMat);
      beamZ.position.set(0, 1.0, 0);
      rootGroup.add(beamZ);
      colliders.push(this.meshToAABB(beamZ, 6, 2.0, 32));

      // Neon cross marker
      const marker = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.1, 6.2), neonYellowMat);
      marker.position.set(0, 2.05, 0);
      rootGroup.add(marker);

      markOccupied(Math.floor(cols / 2) - 4, Math.floor(rows / 2) - 1, 8, 2);
      markOccupied(Math.floor(cols / 2) - 1, Math.floor(rows / 2) - 4, 2, 8);
    } else if (layoutType === 2) {
      // 4 Heavy Octagonal / Square Defensive Bunkers
      const cornerOffsets = [
        [-14, -14],
        [14, -14],
        [-14, 14],
        [14, 14],
      ];

      cornerOffsets.forEach(([cx, cz]) => {
        const bunkerGeo = new THREE.BoxGeometry(8, 3.0, 8);
        const bunker = new THREE.Mesh(bunkerGeo, pillarMat);
        bunker.position.set(cx, 1.5, cz);
        rootGroup.add(bunker);
        colliders.push(this.meshToAABB(bunker, 8, 3.0, 8));

        const trim = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.2, 8.2), neonCyanMat);
        trim.position.set(cx, 3.05, cz);
        rootGroup.add(trim);

        // Walkable top
        walkableNodes.push(new THREE.Vector3(cx, 3.0, cz));
      });
    } else {
      // Ring Arena with central pit and orbital monoliths
      const monolithCount = 6;
      for (let i = 0; i < monolithCount; i++) {
        const angle = (i / monolithCount) * Math.PI * 2;
        const dist = 15;
        const mx = Math.cos(angle) * dist;
        const mz = Math.sin(angle) * dist;

        const monoGeo = new THREE.BoxGeometry(4, 7, 4);
        const mono = new THREE.Mesh(monoGeo, pillarMat);
        mono.position.set(mx, 3.5, mz);
        mono.rotation.y = angle;
        rootGroup.add(mono);
        colliders.push(this.meshToAABB(mono, 4, 7, 4));

        const monoTrim = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.3, 4.2), neonRedMat);
        monoTrim.position.set(mx, 7, mz);
        monoTrim.rotation.y = angle;
        rootGroup.add(monoTrim);
      }
    }

    // 4. Scatter Procedural Pillars, Barriers & Jump Pads
    const numPillars = 8 + Math.floor(rand() * 6);

    // BUGFIX: precompute keep-clear zones. The player spawns at (0, halfD - 8)
    // and jump pads sit at the four corners - randomly scattered pillars could
    // previously spawn directly on top of them, trapping the player inside
    // geometry at wave start or burying a jump pad under a pillar.
    const playerSpawn = new THREE.Vector3(0, 1.2, halfD - 8);
    const jumpPadLocations = [
      new THREE.Vector3(-18, 0.1, -18),
      new THREE.Vector3(18, 0.1, -18),
      new THREE.Vector3(-18, 0.1, 18),
      new THREE.Vector3(18, 0.1, 18),
    ];
    const isNearProtectedZone = (px: number, pz: number): boolean => {
      if (Math.hypot(px - playerSpawn.x, pz - playerSpawn.z) < 5.5) return true;
      for (const loc of jumpPadLocations) {
        if (Math.hypot(px - loc.x, pz - loc.z) < 4.0) return true;
      }
      return false;
    };

    for (let i = 0; i < numPillars; i++) {
      const px = Math.floor((rand() * 2 - 1) * (halfW - 8));
      const pz = Math.floor((rand() * 2 - 1) * (halfD - 8));

      // Don't place right on center or on any protected spawn/pad zone
      if ((Math.abs(px) < 5 && Math.abs(pz) < 5) || isNearProtectedZone(px, pz)) continue;

      const pHeight = 3 + rand() * 4;
      const pWidth = 2 + rand() * 2;
      const pDepth = 2 + rand() * 2;

      const pGeo = new THREE.BoxGeometry(pWidth, pHeight, pDepth);
      const pMesh = new THREE.Mesh(pGeo, pillarMat);
      pMesh.position.set(px, pHeight / 2, pz);
      rootGroup.add(pMesh);
      colliders.push(this.meshToAABB(pMesh, pWidth, pHeight, pDepth));

      // Neon top ring
      const topGeo = new THREE.BoxGeometry(pWidth + 0.1, 0.2, pDepth + 0.1);
      const topMesh = new THREE.Mesh(topGeo, rand() > 0.5 ? neonRedMat : neonCyanMat);
      topMesh.position.set(px, pHeight, pz);
      rootGroup.add(topMesh);
    }

    // 5. Jump Pads (Boost mechanics for high-flying ULTRAKILL air combat!)
    jumpPadLocations.forEach((loc) => {
      const padGroup = new THREE.Group();
      padGroup.position.copy(loc);

      const baseMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(2, 2.2, 0.2, 16),
        new THREE.MeshStandardMaterial({ map: this.hazardTexture, metalness: 0.8 })
      );
      padGroup.add(baseMesh);

      const glowMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(1.6, 1.6, 0.25, 16),
        new THREE.MeshBasicMaterial({ color: 0x00f0ff, transparent: true, opacity: 0.85 })
      );
      glowMesh.position.y = 0.05;
      padGroup.add(glowMesh);

      // Light beam column
      const beamGeo = new THREE.CylinderGeometry(1.2, 1.2, 4, 16, 1, true);
      const beamMat = new THREE.MeshBasicMaterial({
        color: 0x00f0ff,
        transparent: true,
        opacity: 0.2,
        side: THREE.DoubleSide,
      });
      const beamMesh = new THREE.Mesh(beamGeo, beamMat);
      beamMesh.position.y = 2;
      padGroup.add(beamMesh);

      rootGroup.add(padGroup);
      jumpPads.push({
        position: loc.clone().setY(0.2),
        mesh: glowMesh,
        power: 24, // High launch velocity!
      });
    });

    // 6. Build Grid of Walkable Floor Nodes for AI & Spawners
    for (let x = -halfW + 4; x <= halfW - 4; x += 3.5) {
      for (let z = -halfD + 4; z <= halfD - 4; z += 3.5) {
        // Test if this node collides with any static obstacle
        const nodePos = new THREE.Vector3(x, 0.5, z);
        let blocked = false;
        for (const col of colliders) {
          if (
            x >= col.minX - 1.0 &&
            x <= col.maxX + 1.0 &&
            z >= col.minZ - 1.0 &&
            z <= col.maxZ + 1.0 &&
            col.maxY > 0.5
          ) {
            blocked = true;
            break;
          }
        }
        if (!blocked) {
          walkableNodes.push(nodePos);
        }
      }
    }

    // Default Player Spawn (open space near edge) - hoisted above pillar scatter
    // (see playerSpawn definition in section 4) so keep-clear zones can reference it.

    // 7. Ambient & Cyberpunk Point Lights
    const ambientLight = new THREE.AmbientLight(0x222238, 1.2);
    rootGroup.add(ambientLight);

    const dirLight = new THREE.DirectionalLight(0xffffff, 0.6);
    dirLight.position.set(20, 40, 20);
    rootGroup.add(dirLight);

    // 4 Corner atmospheric colored lights
    const cornerColors = [0xff0044, 0x00f0ff, 0x9900ff, 0xffaa00];
    const lightPositions = [
      [-halfW + 6, 5, -halfD + 6],
      [halfW - 6, 5, -halfD + 6],
      [-halfW + 6, 5, halfD - 6],
      [halfW - 6, 5, halfD - 6],
    ];

    lightPositions.forEach(([lx, ly, lz], idx) => {
      const pl = new THREE.PointLight(cornerColors[idx], 2.5, 30, 2);
      pl.position.set(lx, ly, lz);
      rootGroup.add(pl);
    });

    return {
      rootGroup,
      colliders,
      walkableNodes,
      jumpPads,
      playerSpawn,
      bounds: { minX: -halfW + 2, maxX: halfW - 2, minZ: -halfD + 2, maxZ: halfD - 2 },
    };
  }

  private meshToAABB(mesh: THREE.Mesh, width: number, height: number, depth: number): BoundingBox {
    const p = mesh.position;
    return {
      minX: p.x - width / 2,
      maxX: p.x + width / 2,
      minY: p.y - height / 2,
      maxY: p.y + height / 2,
      minZ: p.z - depth / 2,
      maxZ: p.z + depth / 2,
    };
  }

  /**
   * BUGFIX: full GPU cleanup when a wave's arena is torn down. The old code only
   * removed the root group from the scene - every regenerated arena leaked its
   * geometries and materials to the GPU forever (a new arena is built each wave).
   * Textures are intentionally NOT disposed here: they are cached per-generator
   * and reused by all arenas.
   */
  public disposeArena(arena: ArenaData): void {
    arena.rootGroup.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh) {
        if (Array.isArray(mesh.material)) {
          mesh.material.forEach((mat) => mat.dispose());
        } else if (mesh.material) {
          mesh.material.dispose();
        }
        if (mesh.geometry) {
          mesh.geometry.dispose();
        }
      }
    });
    arena.rootGroup.clear();
    arena.colliders.length = 0;
    arena.walkableNodes.length = 0;
    arena.jumpPads.length = 0;
  }
}
