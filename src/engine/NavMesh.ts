/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Dynamic NavMesh / Spatial Grid A* Pathfinding Engine
 */

import * as THREE from 'three';
import { BoundingBox } from './Types';

interface GridNode {
  x: number;
  z: number;
  pos: THREE.Vector3;
  walkable: boolean;
  gCost: number;
  hCost: number;
  fCost: number;
  parent: GridNode | null;
}

export interface BakeOptions {
  /** Tall obstacles that block navigation (defaults to all colliders). */
  blockers?: BoundingBox[];
  /** Walkable tops; when provided, a node is walkable only if one supports it. */
  supports?: BoundingBox[];
}

export class NavMeshGrid {
  private grid: Map<string, GridNode> = new Map();
  private nodeSpacing = 2.0; // 2m grid resolution for crisp pathing
  private bounds = { minX: -26, maxX: 26, minZ: -26, maxZ: 26 };
  private colliders: BoundingBox[] = [];
  private supports: BoundingBox[] | null = null;

  public bake(
    colliders: BoundingBox[],
    bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
    opts?: BakeOptions
  ) {
    this.grid.clear();
    this.colliders = opts?.blockers ?? colliders;
    this.supports = opts?.supports ?? null;
    this.bounds = bounds;

    for (let x = bounds.minX; x <= bounds.maxX; x += this.nodeSpacing) {
      for (let z = bounds.minZ; z <= bounds.maxZ; z += this.nodeSpacing) {
        const walkable =
          !this.isPointBlocked(x, z, 0.8) &&
          (this.supports === null || this.isPointSupported(x, z, 0.6));
        const key = this.getKey(x, z);
        this.grid.set(key, {
          x,
          z,
          pos: new THREE.Vector3(x, 0.5, z),
          walkable,
          gCost: 0,
          hCost: 0,
          fCost: 0,
          parent: null,
        });
      }
    }
  }

  /** True if any support top covers the point (islands / platforms). */
  public isPointSupported(x: number, z: number, radius = 0.6): boolean {
    if (!this.supports) return true;
    for (const s of this.supports) {
      if (
        x + radius >= s.minX &&
        x - radius <= s.maxX &&
        z + radius >= s.minZ &&
        z - radius <= s.maxZ
      ) {
        return true;
      }
    }
    return false;
  }

  /** True when this bake carries support data (island-style arenas). */
  public hasSupportData(): boolean {
    return this.supports !== null;
  }

  /** Grid lookup used by ground monsters to avoid stepping into the void. */
  public isWalkable(x: number, z: number): boolean {
    const snapX = Math.round(x / this.nodeSpacing) * this.nodeSpacing;
    const snapZ = Math.round(z / this.nodeSpacing) * this.nodeSpacing;
    const node = this.grid.get(this.getKey(snapX, snapZ));
    return node ? node.walkable : false;
  }

  public isPointBlocked(x: number, z: number, radius = 0.8): boolean {
    for (const col of this.colliders) {
      // Check collision with obstacles higher than ground
      if (col.maxY > 0.4) {
        if (
          x + radius >= col.minX &&
          x - radius <= col.maxX &&
          z + radius >= col.minZ &&
          z - radius <= col.maxZ
        ) {
          return true;
        }
      }
    }
    return false;
  }

  // Fast Line-Of-Sight raycast test between two points on the 2D plane
  public hasLineOfSight(start: THREE.Vector3, end: THREE.Vector3, margin = 0.6): boolean {
    const dist = start.distanceTo(end);
    if (dist < 0.1) return true;

    const steps = Math.ceil(dist / 1.0);
    const dir = new THREE.Vector3().subVectors(end, start).divideScalar(steps);
    const curr = start.clone();

    for (let i = 1; i < steps; i++) {
      curr.add(dir);
      if (this.isPointBlocked(curr.x, curr.z, margin)) {
        return false;
      }
    }
    return true;
  }

  // A* Pathfinding from Start to Target
  public findPath(start: THREE.Vector3, target: THREE.Vector3): THREE.Vector3[] {
    // If there is direct line of sight, return straight line target for instant 60 FPS response
    if (this.hasLineOfSight(start, target, 0.7)) {
      return [target.clone()];
    }

    const startNode = this.getClosestNode(start.x, start.z);
    const targetNode = this.getClosestNode(target.x, target.z);

    if (!startNode || !targetNode || !targetNode.walkable) {
      return [target.clone()];
    }

    // Reset nodes for fresh search
    this.grid.forEach((n) => {
      n.gCost = 0;
      n.hCost = 0;
      n.fCost = 0;
      n.parent = null;
    });

    const openSet: GridNode[] = [startNode];
    const closedSet = new Set<string>();

    let iterations = 0;
    // BUGFIX: raised from 200. The baked grid holds ~676 nodes; the old cap
    // frequently aborted A* before reaching the target, falling back to a
    // straight line that walked monsters directly into walls (stuck monsters).
    const maxIterations = 2500; // still sub-millisecond on the coarse 2m grid

    while (openSet.length > 0 && iterations < maxIterations) {
      iterations++;

      // Find node with lowest fCost
      let lowestIndex = 0;
      for (let i = 1; i < openSet.length; i++) {
        if (openSet[i].fCost < openSet[lowestIndex].fCost) {
          lowestIndex = i;
        }
      }

      const current = openSet.splice(lowestIndex, 1)[0];
      const currentKey = this.getKey(current.x, current.z);

      if (current === targetNode || this.distSq(current.x, current.z, target.x, target.z) < 4.0) {
        // Reconstruct path
        const path: THREE.Vector3[] = [];
        let curr: GridNode | null = current;
        while (curr) {
          path.unshift(curr.pos.clone());
          curr = curr.parent;
        }

        // Simplify path with string pulling / line-of-sight shortcutting
        return this.smoothPath(start, path, target);
      }

      closedSet.add(currentKey);

      // Explore neighbors
      const neighbors = this.getNeighbors(current);
      for (const neighbor of neighbors) {
        const nKey = this.getKey(neighbor.x, neighbor.z);
        if (closedSet.has(nKey) || !neighbor.walkable) continue;

        const moveCost = Math.hypot(neighbor.x - current.x, neighbor.z - current.z);
        const newGCost = current.gCost + moveCost;

        const inOpen = openSet.includes(neighbor);
        if (!inOpen || newGCost < neighbor.gCost) {
          neighbor.gCost = newGCost;
          neighbor.hCost = Math.hypot(neighbor.x - target.x, neighbor.z - target.z);
          neighbor.fCost = neighbor.gCost + neighbor.hCost;
          neighbor.parent = current;

          if (!inOpen) {
            openSet.push(neighbor);
          }
        }
      }
    }

    // Fallback: direct line to target
    return [target.clone()];
  }

  private smoothPath(start: THREE.Vector3, rawPath: THREE.Vector3[], target: THREE.Vector3): THREE.Vector3[] {
    if (rawPath.length <= 1) return [target.clone()];

    const smoothed: THREE.Vector3[] = [];
    let currentPt = start;

    for (let i = rawPath.length - 1; i >= 0; i--) {
      if (this.hasLineOfSight(currentPt, rawPath[i], 0.6)) {
        smoothed.push(rawPath[i]);
        currentPt = rawPath[i];
        break;
      }
    }

    if (smoothed.length === 0) {
      smoothed.push(rawPath[0]);
    }
    smoothed.push(target.clone());
    return smoothed;
  }

  private getNeighbors(node: GridNode): GridNode[] {
    const neighbors: GridNode[] = [];
    const dirs = [
      [this.nodeSpacing, 0],
      [-this.nodeSpacing, 0],
      [0, this.nodeSpacing],
      [0, -this.nodeSpacing],
      [this.nodeSpacing, this.nodeSpacing],
      [-this.nodeSpacing, this.nodeSpacing],
      [this.nodeSpacing, -this.nodeSpacing],
      [-this.nodeSpacing, -this.nodeSpacing],
    ];

    for (const [dx, dz] of dirs) {
      const key = this.getKey(node.x + dx, node.z + dz);
      const n = this.grid.get(key);
      if (n) neighbors.push(n);
    }

    return neighbors;
  }

  private getClosestNode(x: number, z: number): GridNode | null {
    const snapX = Math.round(x / this.nodeSpacing) * this.nodeSpacing;
    const snapZ = Math.round(z / this.nodeSpacing) * this.nodeSpacing;
    const key = this.getKey(snapX, snapZ);
    return this.grid.get(key) || null;
  }

  private getKey(x: number, z: number): string {
    return `${x.toFixed(1)},${z.toFixed(1)}`;
  }

  private distSq(x1: number, z1: number, x2: number, z2: number): number {
    const dx = x1 - x2;
    const dz = z1 - z2;
    return dx * dx + dz * dz;
  }
}
