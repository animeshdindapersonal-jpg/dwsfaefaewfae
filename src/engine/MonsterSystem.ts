/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * AI Monster System with Finite State Machine (FSM), NavMesh Pathfinding & Strict Object Pooling
 *
 * BUGFIXES in this revision:
 *  - Melee attacks now connect exactly ONCE per swing (previously dealt damage every
 *    frame during the strike window -> players died instantly to a single Swarmer).
 *  - Materials are cached per-entity and mutated in place. The old code allocated a new
 *    MeshBasicMaterial on every hit (GC spikes / GPU leak) and never restored materials
 *    on non-flinch hits (monsters stayed permanently white).
 *  - restoreMaterials() used wrong scale factors for GUNNER (1.0/1.0 instead of 1.1/1.3);
 *    visual reconfiguration is now data-driven from a single VISUAL_SPECS table.
 *  - Flinch knockback is now collision-swept so monsters can never be pushed through walls.
 *  - Monsters always spawn clamped to ground level (no more floating spawns from
 *    elevated walkable nodes such as bunker roofs).
 */

import * as THREE from 'three';
import { Poolable } from './ObjectPool';
import { MonsterType, MonsterState, BoundingBox } from './Types';
import { NavMeshGrid } from './NavMesh';
import { AudioEngine } from './AudioEngine';

export interface EnemyProjectile extends Poolable {
  mesh: THREE.Mesh;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  damage: number;
  radius: number;
  life: number;
  isHostile: boolean;
}

/** Per-type visual & stat configuration (single source of truth, zero duplication). */
interface MonsterSpec {
  bodyColor: number;
  glowColor: number;
  scaleXZ: number;
  scaleY: number;
  baseHealth: number;
  speed: number;
  attackRange: number;
  attackDamage: number;
  attackCooldown: number;
}

const MONSTER_SPECS: Record<MonsterType, MonsterSpec> = {
  [MonsterType.SWARMER]: {
    bodyColor: 0x441122, glowColor: 0xff0044,
    scaleXZ: 1.0, scaleY: 1.0,
    baseHealth: 50, speed: 10.5, attackRange: 2.8,
    attackDamage: 25, attackCooldown: 1.0,
  },
  [MonsterType.GUNNER]: {
    bodyColor: 0x112233, glowColor: 0x00f0ff,
    scaleXZ: 1.1, scaleY: 1.3,
    baseHealth: 80, speed: 7.0, attackRange: 18.0,
    attackDamage: 20, attackCooldown: 2.2,
  },
  [MonsterType.TITAN]: {
    bodyColor: 0x332211, glowColor: 0xffaa00,
    scaleXZ: 1.8, scaleY: 1.8,
    baseHealth: 220, speed: 4.8, attackRange: 22.0,
    attackDamage: 40, attackCooldown: 3.2,
  },
};

export class MonsterEntity implements Poolable {
  public isActive = false;
  public group: THREE.Group;
  public type: MonsterType = MonsterType.SWARMER;
  public state: MonsterState = MonsterState.IDLE;

  // Combat stats
  public health = 100;
  public maxHealth = 100;
  public speed = 8.5;
  public attackRange = 3.0;
  public attackDamage = 20;
  public attackCooldown = 1.5;
  public attackTimer = 0;
  public isInvulnerable = false;

  // Transform & Physics
  public position: THREE.Vector3 = new THREE.Vector3();
  public velocity: THREE.Vector3 = new THREE.Vector3();
  public targetPos: THREE.Vector3 = new THREE.Vector3();
  public currentPath: THREE.Vector3[] = [];
  public pathIndex = 0;
  public pathUpdateTimer = 0;

  // Animation & Visual nodes
  private meshBody: THREE.Mesh;
  private meshHead: THREE.Mesh;
  private leftArm: THREE.Mesh;
  private rightArm: THREE.Mesh;
  private eyeLight: THREE.PointLight;

  // Cached, reusable materials (created ONCE per pooled entity - never reallocated)
  private bodyMaterial: THREE.MeshStandardMaterial;
  private glowMaterial: THREE.MeshBasicMaterial;
  private baseBodyColor: THREE.Color = new THREE.Color(0x441122);
  private baseGlowColor: THREE.Color = new THREE.Color(0xff0044);
  private flashTimer = 0;

  private flinchTimer = 0;
  private attackWindupTimer = 0;
  private attackHasHit = false; // BUGFIX: guarantees one damage application per attack
  private animTimer = 0;

  // Callback to fire projectiles
  public onFireProjectile: ((pos: THREE.Vector3, dir: THREE.Vector3, speed: number, dmg: number) => void) | null = null;
  public onMonsterHitPlayer: ((dmg: number) => void) | null = null;
  public onMonsterDied: ((monster: MonsterEntity, killerPos: THREE.Vector3) => void) | null = null;

  // Scratch vectors reused every frame (zero per-frame allocation)
  private static readonly _tmpDir = new THREE.Vector3();
  private static readonly _tmpSep = new THREE.Vector3();

  constructor() {
    this.group = new THREE.Group();

    // BUGFIX: two shared materials per entity, mutated in place forever.
    this.bodyMaterial = new THREE.MeshStandardMaterial({ color: 0x22222a, roughness: 0.5, metalness: 0.6 });
    this.glowMaterial = new THREE.MeshBasicMaterial({ color: 0xff0044 });

    this.meshBody = new THREE.Mesh(new THREE.BoxGeometry(1.0, 1.4, 0.8), this.bodyMaterial);
    this.meshBody.position.y = 1.0;
    this.group.add(this.meshBody);

    this.meshHead = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.6, 0.6), this.glowMaterial);
    this.meshHead.position.y = 1.9;
    this.group.add(this.meshHead);

    const armGeo = new THREE.BoxGeometry(0.3, 1.0, 0.3);
    this.leftArm = new THREE.Mesh(armGeo, this.bodyMaterial);
    this.leftArm.position.set(-0.7, 1.0, 0);
    this.group.add(this.leftArm);

    this.rightArm = new THREE.Mesh(armGeo, this.bodyMaterial);
    this.rightArm.position.set(0.7, 1.0, 0);
    this.group.add(this.rightArm);

    this.eyeLight = new THREE.PointLight(0xff0044, 2, 6);
    this.eyeLight.position.set(0, 1.9, 0.4);
    this.group.add(this.eyeLight);

    this.group.visible = false;
  }

  public reset() {
    this.state = MonsterState.IDLE;
    this.health = 100;
    this.maxHealth = 100;
    this.velocity.set(0, 0, 0);
    this.currentPath = [];
    this.pathIndex = 0;
    this.pathUpdateTimer = 0;
    this.attackTimer = 0;
    this.attackWindupTimer = 0;
    this.attackHasHit = false;
    this.flinchTimer = 0;
    this.flashTimer = 0;
    this.group.visible = false;
    this.group.scale.set(1, 1, 1);
    this.restoreVisualColors();
  }

  public spawn(pos: THREE.Vector3, type: MonsterType, waveNumber = 1) {
    this.type = type;
    // BUGFIX: clamp to ground level so monsters spawned from elevated walkable
    // nodes (bunker roofs / platforms) never hover in mid-air.
    this.position.set(pos.x, 0.02, pos.z);
    this.group.position.copy(this.position);
    this.group.visible = true;
    this.state = MonsterState.CHASE;
    this.attackHasHit = false;

    // Scale attributes based on type and wave
    const spec = MONSTER_SPECS[type];
    const waveMultiplier = 1 + (waveNumber - 1) * 0.15;

    this.health = Math.max(1, Math.round(spec.baseHealth * waveMultiplier));
    this.maxHealth = this.health;
    this.speed = spec.speed;
    this.attackRange = spec.attackRange;
    this.attackDamage = spec.attackDamage;
    this.attackCooldown = spec.attackCooldown;
    this.applyVisualSpec(spec);

    // Spawn pop animation
    this.group.scale.set(0.1, 0.1, 0.1);
  }

  /** Applies type visuals by MUTATING cached materials/meshes (zero allocation). */
  private applyVisualSpec(spec: MonsterSpec) {
    this.baseBodyColor.setHex(spec.bodyColor);
    this.baseGlowColor.setHex(spec.glowColor);
    this.bodyMaterial.color.copy(this.baseBodyColor);
    this.glowMaterial.color.copy(this.baseGlowColor);
    this.eyeLight.color.copy(this.baseGlowColor);

    this.meshBody.scale.set(spec.scaleXZ, spec.scaleY, spec.scaleXZ);
    this.meshHead.scale.set(spec.scaleXZ, spec.scaleXZ, spec.scaleXZ);
    this.leftArm.scale.set(spec.scaleXZ, spec.scaleY, spec.scaleXZ);
    this.rightArm.scale.set(spec.scaleXZ, spec.scaleY, spec.scaleXZ);
  }

  private flashWhite() {
    this.flashTimer = 0.09;
    this.bodyMaterial.color.setHex(0xffffff);
    this.glowMaterial.color.setHex(0xffffff);
  }

  /** Restores the cached materials to this monster's configured type colors. */
  private restoreVisualColors() {
    this.bodyMaterial.color.copy(this.baseBodyColor);
    this.glowMaterial.color.copy(this.baseGlowColor);
  }

  // --- Finite State Machine & Update Loop ---
  public update(
    dt: number,
    playerPos: THREE.Vector3,
    navMesh: NavMeshGrid,
    colliders: BoundingBox[],
    allMonsters: readonly MonsterEntity[]
  ) {
    if (!this.isActive || !this.group.visible) return;

    this.animTimer += dt;

    // BUGFIX: timed white flash decays back to base colors for EVERY hit,
    // including non-flinch hits (previously monsters stayed white forever).
    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) {
        this.restoreVisualColors();
      }
    }

    // Entry scaling animation
    if (this.group.scale.x < 1.0) {
      const s = Math.min(1.0, this.group.scale.x + dt * 4);
      this.group.scale.set(s, s, s);
    }

    // State 1: FLINCH
    if (this.state === MonsterState.FLINCH) {
      this.flinchTimer -= dt;
      // BUGFIX: collision-swept knockback so monsters can never be shoved through walls.
      this.moveWithCollision(this.velocity.x * dt, this.velocity.z * dt, colliders);
      this.velocity.multiplyScalar(Math.max(0, 1 - dt * 10)); // framerate-independent friction

      if (this.flinchTimer <= 0) {
        this.state = MonsterState.CHASE;
      }
      return;
    }

    // State 2: DIE (pool release happens through onMonsterDied in takeDamage)
    if (this.state === MonsterState.DIE) {
      return;
    }

    this.attackTimer += dt;
    const distToPlayer = this.position.distanceTo(playerPos);

    // Look at player / navigation target
    const lookTarget = this.currentPath.length > 0 && this.pathIndex < this.currentPath.length
      ? this.currentPath[this.pathIndex]
      : playerPos;

    const angle = Math.atan2(lookTarget.x - this.position.x, lookTarget.z - this.position.z);
    this.group.rotation.y = THREE.MathUtils.lerp(this.group.rotation.y, angle, dt * 10);

    // FSM State transitions & actions
    switch (this.state) {
      case MonsterState.IDLE:
        if (distToPlayer < 40) {
          this.state = MonsterState.CHASE;
        }
        break;

      case MonsterState.CHASE: {
        // Update NavMesh path every 0.3s or when reaching node
        this.pathUpdateTimer += dt;
        if (this.pathUpdateTimer > 0.35 || this.currentPath.length === 0) {
          this.pathUpdateTimer = 0;
          this.currentPath = navMesh.findPath(this.position, playerPos);
          this.pathIndex = 0;
        }

        // Move along NavMesh path nodes
        this.moveAlongPath(dt, playerPos, colliders, allMonsters);

        // Procedural walk animation (arms swinging, bobbing)
        this.leftArm.rotation.x = Math.sin(this.animTimer * 10) * 0.6;
        this.rightArm.rotation.x = -Math.sin(this.animTimer * 10) * 0.6;
        this.meshBody.position.y = 1.0 + Math.abs(Math.sin(this.animTimer * 10)) * 0.15;

        // Check attack range and line-of-sight
        if (distToPlayer <= this.attackRange && this.attackTimer >= this.attackCooldown) {
          if (navMesh.hasLineOfSight(this.position, playerPos, 0.5)) {
            this.state = MonsterState.ATTACK;
            this.attackWindupTimer = 0;
            this.attackHasHit = false; // BUGFIX: fresh flag per attack cycle
          }
        }
        break;
      }

      case MonsterState.ATTACK:
        this.attackWindupTimer += dt;
        this.executeAttack(dt, playerPos);
        break;
    }
  }

  /** Axis-separated movement with static AABB collision (shared by chase/flinch paths). */
  private moveWithCollision(dx: number, dz: number, colliders: BoundingBox[]) {
    const radius = 0.7;
    let nx = this.position.x + dx;

    for (const col of colliders) {
      if (col.maxY <= 0.4) continue; // ignore ground-level colliders
      if (
        nx + radius > col.minX && nx - radius < col.maxX &&
        this.position.z + radius > col.minZ && this.position.z - radius < col.maxZ
      ) {
        nx = this.position.x; // blocked on X, slide along Z instead
        break;
      }
    }
    this.position.x = nx;

    let nz = this.position.z + dz;
    for (const col of colliders) {
      if (col.maxY <= 0.4) continue;
      if (
        this.position.x + radius > col.minX && this.position.x - radius < col.maxX &&
        nz + radius > col.minZ && nz - radius < col.maxZ
      ) {
        nz = this.position.z;
        break;
      }
    }
    this.position.z = nz;

    this.group.position.copy(this.position);
  }

  private moveAlongPath(
    dt: number,
    playerPos: THREE.Vector3,
    colliders: BoundingBox[],
    allMonsters: readonly MonsterEntity[]
  ) {
    let nextNode = playerPos;
    if (this.currentPath.length > 0 && this.pathIndex < this.currentPath.length) {
      nextNode = this.currentPath[this.pathIndex];
      if (this.position.distanceTo(nextNode) < 1.2 && this.pathIndex < this.currentPath.length - 1) {
        this.pathIndex++;
        nextNode = this.currentPath[this.pathIndex];
      }
    }

    const moveDir = MonsterEntity._tmpDir.subVectors(nextNode, this.position).setY(0);
    if (moveDir.lengthSq() > 0.01) {
      moveDir.normalize();
    }

    // Flocking / Monster Separation force to prevent stacking
    const separation = MonsterEntity._tmpSep.set(0, 0, 0);
    for (const other of allMonsters) {
      if (other !== this && other.isActive && other.group.visible) {
        const d = this.position.distanceTo(other.position);
        if (d < 2.0 && d > 0.001) {
          const push = new THREE.Vector3().subVectors(this.position, other.position).normalize();
          separation.addScaledVector(push, (2.0 - d) * 2.0);
        }
      }
    }

    // Combine desired movement with separation
    const finalDir = moveDir.clone().add(separation);
    if (finalDir.lengthSq() > 0.0001) {
      finalDir.normalize().multiplyScalar(this.speed * dt);
      this.moveWithCollision(finalDir.x, finalDir.z, colliders);
    }
  }

  private executeAttack(dt: number, playerPos: THREE.Vector3) {
    if (this.type === MonsterType.SWARMER) {
      // Melee Lunge & Slash
      const windup = 0.35;
      if (this.attackWindupTimer < windup) {
        // Windup telegraph: raise arms
        this.leftArm.rotation.x = -Math.PI * 0.6;
        this.rightArm.rotation.x = -Math.PI * 0.6;
      } else {
        // Strike!
        const lungeDir = new THREE.Vector3().subVectors(playerPos, this.position).normalize();
        this.position.addScaledVector(lungeDir, dt * 18);
        this.group.position.copy(this.position);

        // BUGFIX: damage is applied EXACTLY ONCE per swing. The old code called
        // onMonsterHitPlayer every frame of the strike window (~18 frames),
        // dealing up to 450 damage and killing the player instantly.
        if (!this.attackHasHit && this.position.distanceTo(playerPos) < 2.2) {
          this.attackHasHit = true;
          if (this.onMonsterHitPlayer) {
            this.onMonsterHitPlayer(this.attackDamage);
          }
          AudioEngine.playMonsterAttack();
        }

        // Return to chase
        if (this.attackWindupTimer > windup + 0.3) {
          this.state = MonsterState.CHASE;
          this.attackTimer = 0;
          this.attackHasHit = false;
        }
      }
    } else if (this.type === MonsterType.GUNNER) {
      // Ranged Plasma Burst
      const windup = 0.5;
      if (this.attackWindupTimer < windup) {
        // Charge energy in arm
        this.rightArm.rotation.x = -Math.PI * 0.5;
      } else {
        // Fire projectile
        const fireOrigin = this.position.clone().add(new THREE.Vector3(0.5, 1.4, 0));
        const fireDir = new THREE.Vector3().subVectors(playerPos, fireOrigin).normalize();

        if (this.onFireProjectile) {
          this.onFireProjectile(fireOrigin, fireDir, 22, this.attackDamage);
          AudioEngine.playMonsterAttack();
        }

        this.state = MonsterState.CHASE;
        this.attackTimer = 0;
      }
    } else {
      // TITAN: Shockwave / Heavy dual projectile
      const windup = 0.7;
      if (this.attackWindupTimer < windup) {
        this.leftArm.rotation.x = -Math.PI * 0.8;
        this.rightArm.rotation.x = -Math.PI * 0.8;
      } else {
        const fireOrigin = this.position.clone().add(new THREE.Vector3(0, 2.0, 0));
        const fireDir = new THREE.Vector3().subVectors(playerPos, fireOrigin).normalize();

        if (this.onFireProjectile) {
          this.onFireProjectile(fireOrigin, fireDir, 26, this.attackDamage);
          AudioEngine.playMonsterAttack();
        }

        this.state = MonsterState.CHASE;
        this.attackTimer = 0;
      }
    }
  }

  // --- Damage, Flinch & Death ---
  public takeDamage(
    amount: number,
    hitDir: THREE.Vector3,
    isHeadshot: boolean,
    killerPos: THREE.Vector3
  ): boolean {
    if (!this.isActive || this.state === MonsterState.DIE) return false;

    this.health -= amount;

    // Visual flash white (timed, restores automatically - see update())
    this.flashWhite();

    // Trigger Flinch on heavy damage (>30 damage) while still alive
    if (amount >= 35 && this.health > 0) {
      this.state = MonsterState.FLINCH;
      this.flinchTimer = 0.25;
      this.velocity.copy(hitDir).setY(0).normalize().multiplyScalar(12);
    }

    if (this.health <= 0) {
      this.state = MonsterState.DIE;
      this.group.visible = false;
      this.restoreVisualColors(); // BUGFIX: leave the pool entry in a clean state
      AudioEngine.playMonsterExplode();

      if (this.onMonsterDied) {
        this.onMonsterDied(this, killerPos);
      }
      return true; // Monster killed
    }

    return false;
  }
}
