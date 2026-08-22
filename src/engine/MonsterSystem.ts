/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ULTRAKINETIC Monster System 2.0 - Genome-Driven Articulated Monsters
 *
 * Every spawn is configured from a GenomeForge genome: an articulated
 * procedural rig (hips -> torso -> head/jaw/horns, shoulders -> elbows ->
 * claws, hips -> knees -> feet, wings, tail) with per-genome proportions and
 * palette, animated 100% procedurally (zero keyframes, zero allocations).
 *
 * Chassis behaviors (steered by the AI brain in v2.1):
 *  - RUSHER  : serpentine zigzag approach + one-hit melee lunge
 *  - MARKSMAN: strafing orbit, range-keeping, predictive-aim projectile bursts
 *  - BRUTE   : area slam when close, arcing mortar at range, enrage under 30% HP
 *  - FLYER   : true 3D flight - orbits the player at altitude, fireball bursts
 *  - SAPPER  : creeper-style - sneaks in, ARMS with a swell + hiss, detonates
 *  - QUEEN   : keeps distance and births LARVA (baby) monsters
 *
 * v1 bugfix pins kept: exactly ONE melee damage application per swing,
 * collision-swept knockback, cached materials mutated in place, timed
 * white-flash restore, pooled reset hiding.
 */

import * as THREE from 'three';
import { Poolable } from './ObjectPool';
import { MonsterType, MonsterState, BoundingBox } from './Types';
import { NavMeshGrid } from './NavMesh';
import { AudioEngine } from './AudioEngine';
import { MonsterGenome, GenomeForge } from './GenomeForge';

/** Shared unit geometries (created once per session, scaled per mesh). */
const RIG_GEO = {
  torso: new THREE.CylinderGeometry(0.28, 0.44, 1, 7),
  skull: new THREE.BoxGeometry(1, 1, 1),
  jaw: new THREE.BoxGeometry(1, 1, 1),
  eye: new THREE.BoxGeometry(1, 1, 1),
  horn: new THREE.ConeGeometry(1, 1, 5),
  crown: new THREE.TorusGeometry(1, 0.14, 6, 10),
  pauldron: new THREE.SphereGeometry(1, 8, 6),
  arm: new THREE.CylinderGeometry(0.09, 0.12, 1, 6),
  forearm: new THREE.CylinderGeometry(0.07, 0.09, 1, 6),
  claw: new THREE.ConeGeometry(0.06, 0.24, 4),
  cannon: new THREE.CylinderGeometry(0.09, 0.13, 1, 8),
  thigh: new THREE.CylinderGeometry(0.13, 0.1, 1, 6),
  shin: new THREE.CylinderGeometry(0.09, 0.12, 1, 6),
  foot: new THREE.BoxGeometry(1, 1, 1),
  wing: new THREE.BoxGeometry(1, 1, 1),
  core: new THREE.SphereGeometry(0.09, 8, 6),
  tail: new THREE.CylinderGeometry(0.11, 0.15, 1, 6),
};

/** Shared threat-table key identifying damage dealt by the player. */
export const PLAYER_THREAT_KEY = { key: 'PLAYER' };

export class MonsterEntity implements Poolable {
  public isActive = false;
  public group: THREE.Group;
  public type: MonsterType = MonsterType.SWARMER;
  public state: MonsterState = MonsterState.IDLE;
  public genome: MonsterGenome | null = null;

  // Combat stats (mirrored from genome for fast access + tests)
  public health = 100;
  public maxHealth = 100;
  public speed = 8.5;
  public attackRange = 3.0;
  public attackDamage = 20;
  public attackCooldown = 1.5;
  public attackTimer = 0;
  public isInvulnerable = false;
  public isFlying = false;
  public headshotY = 1.6;
  public hitRadius = 1.15;
  public hitCenterY = 1.0;

  // Threat model (used by the AI brain / angels to retarget monsters)
  public threatTable: Map<object, number> = new Map();
  public currentTargetPos: THREE.Vector3 | null = null; // external target (angel), null = player

  // Transform & Physics
  public position: THREE.Vector3 = new THREE.Vector3();
  public velocity: THREE.Vector3 = new THREE.Vector3();
  public targetPos: THREE.Vector3 = new THREE.Vector3();
  public currentPath: THREE.Vector3[] = [];
  public pathIndex = 0;
  public pathUpdateTimer = 0;

  // ---- Articulated rig nodes ----
  private rigRoot: THREE.Group;
  private hips: THREE.Group;
  private torso: THREE.Mesh;
  private core: THREE.Mesh;
  private headGroup: THREE.Group;
  private jaw: THREE.Mesh;
  private horns: THREE.Mesh[] = [];
  private crown: THREE.Mesh;
  private eyes: THREE.Mesh[] = [];
  private shoulderL: THREE.Group;
  private shoulderR: THREE.Group;
  private elbowL: THREE.Group;
  private elbowR: THREE.Group;
  private clawL: THREE.Mesh;
  private clawR: THREE.Mesh;
  private cannonR: THREE.Mesh;
  private thighL: THREE.Group;
  private thighR: THREE.Group;
  private kneeL: THREE.Group;
  private kneeR: THREE.Group;
  private wingL: THREE.Group;
  private wingR: THREE.Group;
  private tailSegs: THREE.Group[] = [];

  // Cached materials (mutated in place forever - zero allocation)
  private bodyMaterial: THREE.MeshStandardMaterial;
  private glowMaterial: THREE.MeshBasicMaterial;
  private baseBodyColor: THREE.Color = new THREE.Color(0x441122);
  private baseGlowColor: THREE.Color = new THREE.Color(0xff0044);
  private flashTimer = 0;

  // Behavior state
  private flinchTimer = 0;
  private attackWindupTimer = 0;
  private attackHasHit = false; // ONE damage application per swing (v1 pin)
  private animTimer = 0;
  private zigzagPhase = Math.random() * Math.PI * 2;
  private orbitDir: 1 | -1 = Math.random() > 0.5 ? 1 : -1;
  private orbitAngle = Math.random() * Math.PI * 2;
  private hoverBobPhase = Math.random() * Math.PI * 2;
  private burstShotsLeft = 0;
  private burstShotTimer = 0;
  private babyTimer = 0;
  private babiesBorn = 0;
  public babyIndexSeed = (Math.random() * 1000) | 0;
  private armed = false;
  private fuseTimer = 0;
  private enraged = false;
  private dodgeTimer = 0;
  private dodgeDir = new THREE.Vector3();
  private feintTimer = 0;
  private telepathySaidArm = false;
  private telepathySaidEnrage = false;
  private navMeshRef: NavMeshGrid | null = null;

  // Callbacks (wired by GameDirector)
  public onFireProjectile:
    | ((pos: THREE.Vector3, dir: THREE.Vector3, speed: number, dmg: number, scale?: number, color?: number) => void)
    | null = null;
  public onMonsterHitPlayer: ((dmg: number) => void) | null = null;
  public onMonsterDied: ((monster: MonsterEntity, killerPos: THREE.Vector3) => void) | null = null;
  public onSlamHit: ((pos: THREE.Vector3, radius: number, dmg: number) => void) | null = null;
  public onExplode: ((monster: MonsterEntity, pos: THREE.Vector3, radius: number, dmg: number) => void) | null = null;
  public onSpawnBaby: ((mother: MonsterEntity) => void) | null = null;
  public onTelepathy: ((message: string, monster: MonsterEntity) => void) | null = null;

  // Scratch vectors (zero per-frame allocation)
  private static readonly _dir = new THREE.Vector3();
  private static readonly _sep = new THREE.Vector3();
  private static readonly _steer = new THREE.Vector3();
  private static readonly _tmp = new THREE.Vector3();
  private static readonly _tmp2 = new THREE.Vector3();
  private static readonly ZERO_VEL = new THREE.Vector3();

  constructor() {
    this.group = new THREE.Group();
    this.rigRoot = new THREE.Group();
    this.group.add(this.rigRoot);

    this.bodyMaterial = new THREE.MeshStandardMaterial({ color: 0x22222a, roughness: 0.55, metalness: 0.5 });
    this.glowMaterial = new THREE.MeshBasicMaterial({ color: 0xff0044 });

    // ---- hips ----
    this.hips = new THREE.Group();
    this.hips.position.y = 0.95;
    this.rigRoot.add(this.hips);

    this.torso = new THREE.Mesh(RIG_GEO.torso, this.bodyMaterial);
    this.torso.scale.set(1, 0.95, 0.78);
    this.torso.position.y = 0.55;
    this.hips.add(this.torso);

    this.core = new THREE.Mesh(RIG_GEO.core, this.glowMaterial);
    this.core.position.set(0, 0.62, 0.3);
    this.hips.add(this.core);

    // ---- head ----
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 1.18, 0.06);
    this.hips.add(this.headGroup);

    const skull = new THREE.Mesh(RIG_GEO.skull, this.bodyMaterial);
    skull.scale.set(0.34, 0.3, 0.42);
    this.headGroup.add(skull);

    this.jaw = new THREE.Mesh(RIG_GEO.jaw, this.bodyMaterial);
    this.jaw.scale.set(0.28, 0.08, 0.38);
    this.jaw.position.set(0, -0.18, 0.04);
    this.headGroup.add(this.jaw);

    for (let i = 0; i < 3; i++) {
      const eye = new THREE.Mesh(RIG_GEO.eye, this.glowMaterial);
      eye.scale.set(0.055, 0.028, 0.02);
      eye.position.set((i - 1) * 0.09, 0.03, 0.215);
      this.headGroup.add(eye);
      this.eyes.push(eye);
    }

    for (let i = 0; i < 3; i++) {
      const horn = new THREE.Mesh(RIG_GEO.horn, this.bodyMaterial);
      horn.scale.set(0.045, 0.3 + i * 0.06, 0.045);
      horn.position.set(-0.12 + i * 0.12, 0.2, i === 1 ? -0.1 : 0.02);
      horn.rotation.z = (i - 1) * 0.45;
      this.headGroup.add(horn);
      this.horns.push(horn);
    }

    this.crown = new THREE.Mesh(RIG_GEO.crown, this.glowMaterial);
    this.crown.scale.setScalar(0.14);
    this.crown.rotation.x = Math.PI / 2;
    this.crown.position.y = 0.3;
    this.headGroup.add(this.crown);

    // ---- arms ----
    const makeArm = (side: 1 | -1) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.42, 0.88, 0);
      this.hips.add(shoulder);

      const pauldron = new THREE.Mesh(RIG_GEO.pauldron, this.bodyMaterial);
      pauldron.scale.setScalar(0.2);
      shoulder.add(pauldron);

      const upper = new THREE.Mesh(RIG_GEO.arm, this.bodyMaterial);
      upper.scale.set(1, 0.5, 1);
      upper.position.y = -0.25;
      shoulder.add(upper);

      const elbow = new THREE.Group();
      elbow.position.y = -0.5;
      shoulder.add(elbow);

      const fore = new THREE.Mesh(RIG_GEO.forearm, this.bodyMaterial);
      fore.scale.set(1, 0.5, 1);
      fore.position.y = -0.25;
      elbow.add(fore);

      const claw = new THREE.Mesh(RIG_GEO.claw, this.glowMaterial);
      claw.position.y = -0.55;
      claw.rotation.x = Math.PI;
      elbow.add(claw);

      return { shoulder, elbow, claw };
    };
    const armL = makeArm(-1);
    const armR = makeArm(1);
    this.shoulderL = armL.shoulder;
    this.shoulderR = armR.shoulder;
    this.elbowL = armL.elbow;
    this.elbowR = armR.elbow;
    this.clawL = armL.claw;
    this.clawR = armR.claw;

    this.cannonR = new THREE.Mesh(RIG_GEO.cannon, this.glowMaterial);
    this.cannonR.scale.set(1, 0.6, 1);
    this.cannonR.position.set(0, -0.5, 0.12);
    this.cannonR.rotation.x = Math.PI / 2;
    this.elbowR.add(this.cannonR);

    // ---- legs ----
    const makeLeg = (side: 1 | -1) => {
      const thigh = new THREE.Group();
      thigh.position.set(side * 0.17, 0, 0);
      this.hips.add(thigh);

      const thighMesh = new THREE.Mesh(RIG_GEO.thigh, this.bodyMaterial);
      thighMesh.scale.set(1, 0.48, 1);
      thighMesh.position.y = -0.24;
      thigh.add(thighMesh);

      const knee = new THREE.Group();
      knee.position.y = -0.48;
      thigh.add(knee);

      const shin = new THREE.Mesh(RIG_GEO.shin, this.bodyMaterial);
      shin.scale.set(1, 0.46, 1);
      shin.position.y = -0.23;
      knee.add(shin);

      const foot = new THREE.Mesh(RIG_GEO.foot, this.bodyMaterial);
      foot.scale.set(0.15, 0.07, 0.24);
      foot.position.set(0, -0.46, 0.05);
      knee.add(foot);

      return { thigh, knee };
    };
    const legL = makeLeg(-1);
    const legR = makeLeg(1);
    this.thighL = legL.thigh;
    this.thighR = legR.thigh;
    this.kneeL = legL.knee;
    this.kneeR = legR.knee;

    // ---- wings ----
    const makeWing = (side: 1 | -1) => {
      const wing = new THREE.Group();
      wing.position.set(side * 0.22, 0.85, -0.18);
      this.hips.add(wing);

      const membrane = new THREE.Mesh(RIG_GEO.wing, new THREE.MeshBasicMaterial({
        color: 0xff4400, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false,
      }));
      membrane.scale.set(1.5, 0.04, 0.62);
      membrane.position.x = side * 0.78;
      wing.add(membrane);

      const spar = new THREE.Mesh(RIG_GEO.forearm, this.bodyMaterial);
      spar.scale.set(1, 1.5, 1);
      spar.rotation.z = side * Math.PI / 2;
      spar.position.x = side * 0.75;
      wing.add(spar);

      return wing;
    };
    this.wingL = makeWing(-1);
    this.wingR = makeWing(1);

    // ---- tail chain ----
    let parent: THREE.Object3D = this.hips;
    for (let i = 0; i < 3; i++) {
      const seg = new THREE.Group();
      seg.position.set(0, i === 0 ? 0.3 : 0, i === 0 ? -0.3 : -0.42);
      const mesh = new THREE.Mesh(RIG_GEO.tail, this.bodyMaterial);
      mesh.rotation.x = Math.PI / 2;
      mesh.scale.setScalar(1 - i * 0.22);
      mesh.position.z = -0.21;
      seg.add(mesh);
      parent.add(seg);
      this.tailSegs.push(seg);
      parent = seg;
    }

    this.group.visible = false;
  }

  /* ------------------------------ lifecycle ------------------------------ */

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
    this.armed = false;
    this.fuseTimer = 0;
    this.enraged = false;
    this.burstShotsLeft = 0;
    this.babyTimer = 0;
    this.babiesBorn = 0;
    this.dodgeTimer = 0;
    this.feintTimer = 0;
    this.telepathySaidArm = false;
    this.telepathySaidEnrage = false;
    this.threatTable.clear();
    this.currentTargetPos = null;
    this.group.visible = false;
    this.group.scale.set(1, 1, 1);
    this.rigRoot.rotation.set(0, 0, 0);
    this.restoreVisualColors();
  }

  /** Legacy spawn entry: forges a genome for the requested chassis. */
  public spawn(pos: THREE.Vector3, type: MonsterType, waveNumber = 1) {
    const genome = GenomeForge.forge(GenomeForge.chassisFor(type), waveNumber, (Math.random() * 1e6) | 0);
    this.spawnGenome(pos, genome, waveNumber);
  }

  public spawnGenome(pos: THREE.Vector3, genome: MonsterGenome, waveNumber = 1) {
    this.genome = genome;
    this.type = genome.monsterType;
    this.isFlying = genome.isFlying;

    const surfaceY = genome.isFlying ? pos.y + 5.5 : pos.y;
    this.position.set(pos.x, surfaceY + 0.02, pos.z);
    this.group.position.copy(this.position);
    this.group.visible = true;
    this.state = MonsterState.CHASE;
    this.attackHasHit = false;

    this.health = genome.maxHealth;
    this.maxHealth = genome.maxHealth;
    this.speed = genome.speed;
    this.attackRange = genome.attackRange;
    this.attackDamage = genome.attackDamage;
    this.attackCooldown = genome.attackCooldown;
    this.headshotY = genome.headshotY;
    this.hitRadius = genome.hitRadius;
    this.hitCenterY = genome.hitCenterY;

    this.applyGenomeVisuals(genome);

    // Entry scale-in animation
    this.group.scale.set(0.1, 0.1, 0.1);
    void waveNumber;
  }

  /** Configures the articulated rig from the genome (visibility/scale/color). */
  private applyGenomeVisuals(g: MonsterGenome) {
    this.baseBodyColor.setHex(g.bodyColor);
    this.baseGlowColor.setHex(g.glowColor);
    this.bodyMaterial.color.copy(this.baseBodyColor);
    this.bodyMaterial.roughness = g.chassis === 'BRUTE' ? 0.4 : 0.6;
    this.glowMaterial.color.copy(this.baseGlowColor);

    // overall proportions
    this.rigRoot.scale.set(g.scale * g.bulk, g.scale * (1 / (g.bulk * 0.85)), g.scale * g.bulk);

    // parts by genome
    for (let i = 0; i < this.horns.length; i++) this.horns[i].visible = i < g.hornCount;
    this.crown.visible = g.crown;
    this.core.visible = true;
    for (let i = 0; i < this.eyes.length; i++) this.eyes[i].visible = i < g.eyeCount;

    // claws vs arm-cannon by chassis
    const gunnerArm = g.chassis === 'MARKSMAN' || g.chassis === 'QUEEN';
    this.clawR.visible = !gunnerArm;
    this.cannonR.visible = gunnerArm;
    this.clawL.visible = g.chassis !== 'SAPPER';

    // wings & tail
    this.wingL.visible = g.wings;
    this.wingR.visible = g.wings;
    for (const seg of this.tailSegs) seg.visible = g.tail;

    // limb proportions
    const legStretch = g.legLength;
    this.thighL.scale.setScalar(legStretch);
    this.thighR.scale.setScalar(legStretch);
    const armStretch = g.armLength;
    this.shoulderL.scale.setScalar(armStretch);
    this.shoulderR.scale.setScalar(armStretch);

    // wing tint follows glow family
    const wingMat = (this.wingL.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial;
    wingMat.color.setHex(g.chassis === 'FLYER' ? 0xff5500 : g.glowColor);
    wingMat.opacity = g.chassis === 'FLYER' ? 0.6 : 0.4;
  }

  private flashWhite() {
    this.flashTimer = 0.09;
    this.bodyMaterial.color.setHex(0xffffff);
    this.glowMaterial.color.setHex(0xffffff);
  }

  private restoreVisualColors() {
    this.bodyMaterial.color.copy(this.baseBodyColor);
    this.glowMaterial.color.copy(this.baseGlowColor);
  }

  private sayTelepathy(msg: string) {
    if (this.onTelepathy) this.onTelepathy(msg, this);
  }

  /* ------------------------------ main update ------------------------------ */

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    navMesh: NavMeshGrid,
    colliders: BoundingBox[],
    allMonsters: readonly MonsterEntity[],
    playerVel: THREE.Vector3 = MonsterEntity.ZERO_VEL
  ) {
    if (!this.isActive || !this.group.visible) return;
    this.navMeshRef = navMesh;
    this.animTimer += dt;

    // timed white-flash decay (restores colors for every hit)
    if (this.flashTimer > 0) {
      this.flashTimer -= dt;
      if (this.flashTimer <= 0) this.restoreVisualColors();
    }

    // entry scale-in
    if (this.group.scale.x < 1.0) {
      const s = Math.min(1.0, this.group.scale.x + dt * 4);
      this.group.scale.set(s, s, s);
    }

    // FLINCH: collision-swept knockback
    if (this.state === MonsterState.FLINCH) {
      this.flinchTimer -= dt;
      if (!this.isFlying) {
        this.moveWithCollision(this.velocity.x * dt, this.velocity.z * dt, colliders);
      } else {
        this.position.addScaledVector(this.velocity, dt * 0.6);
      }
      this.velocity.multiplyScalar(Math.max(0, 1 - dt * 10));
      if (this.flinchTimer <= 0) this.state = MonsterState.CHASE;
      this.animate(dt, 0);
      return;
    }

    if (this.state === MonsterState.DIE) return;

    // Resolve current target (angel retargeting via threat table)
    const targetPos = this.currentTargetPos ?? playerPos;

    this.attackTimer += dt;
    const distToTarget = this.position.distanceTo(targetPos);

    // face target (or path node)
    const lookTarget =
      this.currentPath.length > 0 && this.pathIndex < this.currentPath.length && !this.isFlying
        ? this.currentPath[this.pathIndex]
        : targetPos;
    const angle = Math.atan2(lookTarget.x - this.position.x, lookTarget.z - this.position.z);
    this.group.rotation.y = THREE.MathUtils.lerp(this.group.rotation.y, angle, dt * 10);

    switch (this.state) {
      case MonsterState.IDLE:
        if (distToTarget < 45) this.state = MonsterState.CHASE;
        this.animate(dt, 0);
        break;

      case MonsterState.CHASE:
        this.updateChase(dt, targetPos, playerVel, navMesh, colliders, allMonsters, distToTarget);
        break;

      case MonsterState.ATTACK:
        this.attackWindupTimer += dt;
        this.updateAttack(dt, targetPos, playerVel);
        break;
    }

    // per-chassis passive behaviors (queen brooding)
    if (this.genome?.birthsBabies && this.state === MonsterState.CHASE) {
      this.updateQueenBreeding(dt, allMonsters);
    }

    // SAPPER armed fuse runs regardless of state
    if (this.armed) {
      this.updateSapperFuse(dt, targetPos);
    }
  }

  /* ------------------------------ chase steering ------------------------------ */

  private updateChase(
    dt: number,
    targetPos: THREE.Vector3,
    playerVel: THREE.Vector3,
    navMesh: NavMeshGrid,
    colliders: BoundingBox[],
    allMonsters: readonly MonsterEntity[],
    distToTarget: number
  ) {
    const g = this.genome!;
    const steer = MonsterEntity._steer.set(0, 0, 0);

    if (this.isFlying) {
      // ---- FLYER: 3D orbit around the target at altitude ----
      this.orbitAngle += dt * 0.55 * this.orbitDir;
      this.hoverBobPhase += dt * 1.7;
      const R = 11;
      const orbitY = targetPos.y + 5.2 + Math.sin(this.hoverBobPhase) * 0.9;
      MonsterEntity._tmp.set(
        targetPos.x + Math.cos(this.orbitAngle) * R,
        orbitY,
        targetPos.z + Math.sin(this.orbitAngle) * R
      );
      // dodge impulse overrides orbit briefly
      if (this.dodgeTimer > 0) {
        this.dodgeTimer -= dt;
        MonsterEntity._tmp.addScaledVector(this.dodgeDir, 6);
      }
      MonsterEntity._tmp2.subVectors(MonsterEntity._tmp, this.position);
      const moveStep = Math.min(1, dt * 1.9);
      this.position.addScaledVector(MonsterEntity._tmp2, moveStep);
      // stay inside arena bounds
      this.position.x = THREE.MathUtils.clamp(this.position.x, -44, 44);
      this.position.z = THREE.MathUtils.clamp(this.position.z, -44, 44);
      this.group.position.copy(this.position);
      this.animate(dt, 1.2);

      // engage: fireball burst
      if (distToTarget <= this.attackRange && this.attackTimer >= this.attackCooldown) {
        if (navMesh.hasLineOfSight(this.position, targetPos, 0.4)) {
          this.state = MonsterState.ATTACK;
          this.attackWindupTimer = 0;
          this.attackHasHit = false;
          this.burstShotsLeft = 0;
          this.sayTelepathy(`${this.genome?.designation ?? 'WYVERN'} LOCKING STRIKE VECTOR`);
        }
      }
      return;
    }

    // ---- GROUND chassis ----
    // navmesh path refresh
    this.pathUpdateTimer += dt;
    if (this.pathUpdateTimer > 0.35 || this.currentPath.length === 0) {
      this.pathUpdateTimer = 0;
      this.currentPath = navMesh.findPath(this.position, targetPos);
      this.pathIndex = 0;
    }

    let nextNode = targetPos;
    if (this.currentPath.length > 0 && this.pathIndex < this.currentPath.length) {
      nextNode = this.currentPath[this.pathIndex];
      if (this.position.distanceTo(nextNode) < 1.2 && this.pathIndex < this.currentPath.length - 1) {
        this.pathIndex++;
        nextNode = this.currentPath[this.pathIndex];
      }
    }

    const moveDir = MonsterEntity._dir.subVectors(nextNode, this.position).setY(0);
    if (moveDir.lengthSq() > 0.01) moveDir.normalize();

    const toTargetFlat = MonsterEntity._tmp.subVectors(targetPos, this.position).setY(0);
    const flatDist = toTargetFlat.length();
    if (flatDist > 0.001) toTargetFlat.divideScalar(flatDist);
    const side = MonsterEntity._tmp2.set(-toTargetFlat.z, 0, toTargetFlat.x); // perpendicular

    switch (g.chassis) {
      case 'MARKSMAN':
      case 'QUEEN': {
        // range-keeping + strafing orbit
        const minR = g.chassis === 'QUEEN' ? 11 : this.attackRange * 0.55;
        const maxR = g.chassis === 'QUEEN' ? 16 : this.attackRange * 0.95;
        if (flatDist > maxR) steer.copy(toTargetFlat);
        else if (flatDist < minR) steer.copy(toTargetFlat).multiplyScalar(-1);
        else if (g.alleleStrafer) steer.copy(side).multiplyScalar(this.orbitDir * 0.85);
        break;
      }
      case 'SAPPER': {
        // direct low approach
        steer.copy(toTargetFlat);
        // crouched scuttle: slightly serpentine
        if (g.alleleZigzag) steer.addScaledVector(side, Math.sin(this.animTimer * 4 + this.zigzagPhase) * 0.25);
        break;
      }
      default: {
        // RUSHER / BRUTE / BABY-style approach
        steer.copy(moveDir.lengthSq() > 0.01 ? moveDir : toTargetFlat);
        if (g.alleleZigzag) {
          steer.addScaledVector(side, Math.sin(this.animTimer * 3.1 + this.zigzagPhase) * 0.55);
        }
        if (g.alleleFeinter) {
          this.feintTimer -= dt;
          if (this.feintTimer < -2.4) this.feintTimer = 0.35;
          if (this.feintTimer > 0) steer.multiplyScalar(-0.8); // brief retreat feint
        }
        break;
      }
    }

    // flocking separation (never stack)
    const separation = MonsterEntity._sep.set(0, 0, 0);
    for (const other of allMonsters) {
      if (other !== this && other.isActive && other.group.visible) {
        const d = this.position.distanceTo(other.position);
        if (d < 2.0 && d > 0.001) {
          const push = MonsterEntity._tmp2.subVectors(this.position, other.position).normalize();
          separation.addScaledVector(push, (2.0 - d) * 2.0);
        }
      }
    }

    const finalDir = steer.add(separation);
    if (finalDir.lengthSq() > 0.0001) {
      finalDir.normalize().multiplyScalar(this.speed * dt);
      this.moveWithCollision(finalDir.x, finalDir.z, colliders);
    }

    const moveAmount = Math.min(1, Math.hypot(finalDir.x, finalDir.z) / (this.speed * dt + 0.0001));
    this.animate(dt, moveAmount);

    // ---- attack transitions ----
    if (this.armed) return; // sapper fuse handles the rest

    if (g.chassis === 'SAPPER') {
      // ARM the sapper when close enough to dash the gap during the fuse
      const armRadius = Math.max(3.4, this.attackRange);
      if (flatDist < armRadius && this.attackTimer >= 0.4) {
        this.armed = true;
        this.fuseTimer = 0.85;
        this.speed *= 1.6; // panic sprint while armed
        AudioEngine.playSapperArm();
        if (!this.telepathySaidArm) {
          this.telepathySaidArm = true;
          this.sayTelepathy(`${g.designation} ARMED - DETONATION IMMINENT`);
        }
      }
      return;
    }

    if (g.chassis === 'BRUTE') {
      // enrage under 30% (once)
      if (!this.enraged && this.health > 0 && this.health < this.maxHealth * 0.3) {
        this.enraged = true;
        this.speed *= 1.4;
        this.glowMaterial.color.setHex(0xff2200);
        AudioEngine.playMonsterAttack();
        if (!this.telepathySaidEnrage) {
          this.telepathySaidEnrage = true;
          this.sayTelepathy(`${g.designation} ENRAGED - PAIN RESPONSE`);
        }
      }
      // slam when adjacent
      if (flatDist < 4.6 && this.attackTimer >= this.attackCooldown) {
        this.state = MonsterState.ATTACK;
        this.attackWindupTimer = 0;
        this.attackHasHit = false;
        this.burstShotsLeft = -1; // slam marker
        return;
      }
    }

    if (distToTarget <= this.attackRange && this.attackTimer >= this.attackCooldown) {
      if (navMesh.hasLineOfSight(this.position, targetPos, 0.5)) {
        this.state = MonsterState.ATTACK;
        this.attackWindupTimer = 0;
        this.attackHasHit = false;
        this.burstShotsLeft = 0;
      }
    }
  }

  /* ------------------------------ attacks ------------------------------ */

  private updateAttack(dt: number, targetPos: THREE.Vector3, playerVel: THREE.Vector3) {
    const g = this.genome!;
    const fireOrigin = MonsterEntity._tmp.copy(this.position);

    switch (g.chassis) {
      case 'RUSHER': {
        // Melee lunge & slash - EXACTLY ONE damage application (v1 pin)
        const windup = 0.35;
        if (this.attackWindupTimer < windup) {
          this.shoulderL.rotation.x = -Math.PI * 0.7;
          this.shoulderR.rotation.x = -Math.PI * 0.7;
          this.jaw.rotation.x = 0.7;
        } else {
          const lungeDir = MonsterEntity._dir.subVectors(targetPos, this.position).normalize();
          this.position.addScaledVector(lungeDir, dt * 18);
          this.group.position.copy(this.position);

          if (!this.attackHasHit && this.position.distanceTo(targetPos) < 2.2) {
            this.attackHasHit = true;
            if (this.onMonsterHitPlayer) this.onMonsterHitPlayer(this.attackDamage);
            AudioEngine.playMonsterAttack();
          }
          if (this.attackWindupTimer > windup + 0.3) {
            this.state = MonsterState.CHASE;
            this.attackTimer = 0;
            this.attackHasHit = false;
          }
        }
        break;
      }

      case 'BRUTE': {
        if (this.burstShotsLeft === -1) {
          // SLAM: windup 0.7, then AOE shockwave
          if (this.attackWindupTimer < 0.7) {
            this.shoulderL.rotation.x = -Math.PI * 0.9;
            this.shoulderR.rotation.x = -Math.PI * 0.9;
          } else {
            this.shoulderL.rotation.x = 0.9;
            this.shoulderR.rotation.x = 0.9;
            if (this.onSlamHit) this.onSlamHit(this.position.clone(), 5.4, this.attackDamage);
            AudioEngine.playMonsterExplode();
            this.state = MonsterState.CHASE;
            this.attackTimer = 0;
          }
        } else {
          // arcing mortar shot
          if (this.attackWindupTimer >= 0.6) {
            fireOrigin.y += 2.0;
            const dir = MonsterEntity._dir.subVectors(targetPos, fireOrigin).normalize();
            dir.y += 0.38;
            dir.normalize();
            if (this.onFireProjectile) {
              this.onFireProjectile(fireOrigin.clone(), dir, 20, this.attackDamage, 1.7, this.genome!.glowColor);
            }
            AudioEngine.playMonsterAttack();
            this.state = MonsterState.CHASE;
            this.attackTimer = 0;
          } else {
            this.shoulderR.rotation.x = -Math.PI * 0.6;
          }
        }
        break;
      }

      case 'MARKSMAN':
      case 'QUEEN': {
        // 2-round predictive burst
        if (this.attackWindupTimer < 0.5) {
          this.shoulderR.rotation.x = -Math.PI * 0.55;
        } else {
          if (this.burstShotsLeft === 0) this.burstShotsLeft = 2;
          this.burstShotTimer -= dt;
          if (this.burstShotsLeft > 0 && this.burstShotTimer <= 0) {
            this.burstShotTimer = 0.18;
            this.burstShotsLeft--;
            fireOrigin.y += 1.5;
            const lead = g.allelePredictor ? 0.95 : 0.45;
            const dist = fireOrigin.distanceTo(targetPos);
            MonsterEntity._dir.copy(targetPos)
              .addScaledVector(playerVel, (dist / 30) * lead)
              .sub(fireOrigin)
              .normalize();
            if (this.onFireProjectile) {
              this.onFireProjectile(fireOrigin.clone(), MonsterEntity._dir.clone(), 30, this.attackDamage, 1.2, this.genome!.glowColor);
            }
            AudioEngine.playMonsterAttack();
          }
          if (this.burstShotsLeft <= 0 && this.burstShotTimer <= -0.1) {
            this.state = MonsterState.CHASE;
            this.attackTimer = 0;
          }
        }
        break;
      }

      case 'FLYER': {
        // 3-fireball flame burst with lead prediction
        if (this.attackWindupTimer < 0.55) {
          this.shoulderL.rotation.x = -0.6;
          this.shoulderR.rotation.x = -0.6;
          this.jaw.rotation.x = 0.9;
        } else {
          if (this.burstShotsLeft === 0) this.burstShotsLeft = 3;
          this.burstShotTimer -= dt;
          if (this.burstShotsLeft > 0 && this.burstShotTimer <= 0) {
            this.burstShotTimer = 0.14;
            this.burstShotsLeft--;
            fireOrigin.y -= 0.2;
            const lead = g.allelePredictor ? 0.9 : 0.4;
            const dist = fireOrigin.distanceTo(targetPos);
            MonsterEntity._dir.copy(targetPos)
              .addScaledVector(playerVel, (dist / 26) * lead)
              .sub(fireOrigin)
              .normalize();
            if (this.onFireProjectile) {
              this.onFireProjectile(fireOrigin.clone(), MonsterEntity._dir.clone(), 26, this.attackDamage, 2.4, 0xff6600);
            }
            AudioEngine.playMonsterAttack();
          }
          if (this.burstShotsLeft <= 0 && this.burstShotTimer <= -0.1) {
            this.state = MonsterState.CHASE;
            this.attackTimer = 0;
          }
        }
        break;
      }

      case 'SAPPER':
        // handled by fuse; attack state unused
        this.state = MonsterState.CHASE;
        break;
    }
  }

  /* ------------------------------ sapper fuse ------------------------------ */

  private updateSapperFuse(dt: number, targetPos: THREE.Vector3) {
    this.fuseTimer -= dt;
    // swelling pulse
    const pulse = 1 + Math.sin(this.animTimer * 25) * 0.12 * (1 - Math.max(0, this.fuseTimer));
    this.rigRoot.scale.multiplyScalar(1); // base scale kept; pulse via glow
    this.glowMaterial.color.setHex(Math.sin(this.animTimer * 30) > 0 ? 0xffffff : this.baseGlowColor.getHex());

    // keep sprinting at the target
    if (!this.isFlying) {
      const dir = MonsterEntity._dir.subVectors(targetPos, this.position).setY(0);
      if (dir.lengthSq() > 0.001) {
        dir.normalize().multiplyScalar(this.speed * dt);
        this.moveWithCollision(dir.x, dir.z, []);
      }
    }

    if (this.fuseTimer <= 0) {
      // DETONATE
      if (this.onExplode) {
        this.onExplode(this, this.position.clone(), 5.6, this.attackDamage);
      }
      this.health = 0;
      this.state = MonsterState.DIE;
      this.group.visible = false;
      this.restoreVisualColors();
      AudioEngine.playMonsterExplode();
      return;
    }
    void pulse;
  }

  /* ------------------------------ queen breeding ------------------------------ */

  private updateQueenBreeding(dt: number, allMonsters: readonly MonsterEntity[]) {
    this.babyTimer -= dt;
    if (this.babyTimer <= 0 && this.babiesBorn < 4) {
      const aliveBabies = allMonsters.filter((m) => m.isActive && m.genome?.chassis === 'RUSHER' && m.genome?.scale < 0.6).length;
      if (aliveBabies < 6) {
        this.babyTimer = 8;
        this.babiesBorn += 2;
        this.sayTelepathy(`${this.genome!.designation} RELEASES BROOD`);
        if (this.onSpawnBaby) this.onSpawnBaby(this);
      } else {
        this.babyTimer = 3;
      }
    }
  }

  /* ------------------------------ movement ------------------------------ */

  /** Axis-separated movement with static AABB collision + void-edge guard. */
  private moveWithCollision(dx: number, dz: number, colliders: BoundingBox[]) {
    const radius = 0.7;
    let nx = this.position.x + dx;

    const blockedAt = (x: number, z: number) => {
      for (const col of colliders) {
        if (col.maxY - col.minY > 2.6 && col.maxY > this.position.y + 1.2) {
          if (
            x + radius > col.minX && x - radius < col.maxX &&
            z + radius > col.minZ && z - radius < col.maxZ
          ) {
            return true;
          }
        }
      }
      return false;
    };

    const supported = (x: number, z: number) => {
      // On island arenas the navmesh marks void tiles unwalkable; never step out.
      if (!this.navMeshRef || !this.navMeshRef.hasSupportData()) return true;
      return this.navMeshRef.isWalkable(x, z);
    };

    if (!blockedAt(nx, this.position.z) && supported(nx, this.position.z)) {
      this.position.x = nx;
    }
    let nz = this.position.z + dz;
    if (!blockedAt(this.position.x, nz) && supported(this.position.x, nz)) {
      this.position.z = nz;
    }
    this.group.position.copy(this.position);
  }

  /* ------------------------------ procedural animation ------------------------------ */

  private animate(dt: number, moveAmount: number) {
    const g = this.genome;
    if (!g) return;
    const c = this.animTimer * (6 + this.speed * 0.55) * Math.max(0.35, moveAmount);

    if (g.wings) {
      const flap = Math.sin(this.animTimer * 9) * 0.55;
      this.wingL.rotation.z = 0.45 + flap;
      this.wingR.rotation.z = -0.45 - flap;
      // banking into the orbit direction
      this.rigRoot.rotation.z = THREE.MathUtils.lerp(this.rigRoot.rotation.z, -this.orbitDir * 0.25, dt * 3);
      this.rigRoot.rotation.x = 0.18;
    } else {
      // walk cycle
      const swing = 0.62 * Math.max(0.3, moveAmount);
      this.thighL.rotation.x = Math.sin(c) * swing;
      this.thighR.rotation.x = -Math.sin(c) * swing;
      this.kneeL.rotation.x = Math.max(0, -Math.sin(c - 0.6)) * 0.9;
      this.kneeR.rotation.x = Math.max(0, Math.sin(c - 0.6)) * 0.9;
      this.hips.position.y = 0.95 + Math.abs(Math.sin(c)) * 0.06;

      // arms counter-swing (unless attacking - attack poses own the shoulders)
      if (this.state !== MonsterState.ATTACK) {
        this.shoulderL.rotation.x = -Math.sin(c) * 0.45;
        this.shoulderR.rotation.x = Math.sin(c) * 0.45;
      }
      this.rigRoot.rotation.z = 0;
      this.rigRoot.rotation.x = g.chassis === 'SAPPER' ? 0.35 : 0.08; // sapper lope
    }

    // idle/attack jaw
    if (this.state !== MonsterState.ATTACK) {
      this.jaw.rotation.x = 0.12 + Math.sin(this.animTimer * 2.2) * 0.08;
    }

    // tail sway
    if (g.tail) {
      for (let i = 0; i < this.tailSegs.length; i++) {
        this.tailSegs[i].rotation.y = Math.sin(this.animTimer * 2.4 - i * 0.7) * 0.28;
      }
    }

    // core heartbeat glow
    this.core.scale.setScalar(0.9 + Math.sin(this.animTimer * 5) * 0.15);
  }

  /* ------------------------------ damage & threat ------------------------------ */

  /** Register threat from an external source (player 'PLAYER_KEY' or an angel). */
  public registerThreat(source: object, amount: number) {
    this.threatTable.set(source, (this.threatTable.get(source) ?? 0) + amount);
  }

  public takeDamage(
    amount: number,
    hitDir: THREE.Vector3,
    isHeadshot: boolean,
    killerPos: THREE.Vector3
  ): boolean {
    if (!this.isActive || this.state === MonsterState.DIE) return false;

    this.health -= amount;
    this.flashWhite();
    this.registerThreat(PLAYER_THREAT_KEY, amount);

    // flyer dodge reaction
    if (this.isFlying && this.dodgeTimer <= 0 && this.health > 0 && Math.random() < 0.5) {
      this.dodgeTimer = 0.45;
      this.dodgeDir.set(Math.random() - 0.5, Math.random() * 0.4, Math.random() - 0.5).normalize();
      this.orbitDir = this.orbitDir === 1 ? -1 : 1;
    }

    // flinch on heavy hits while alive
    if (amount >= 35 && this.health > 0 && !this.isFlying) {
      this.state = MonsterState.FLINCH;
      this.flinchTimer = 0.25;
      this.velocity.copy(hitDir).setY(0).normalize().multiplyScalar(12);
    }

    if (this.health <= 0) {
      this.state = MonsterState.DIE;
      this.group.visible = false;
      this.restoreVisualColors();
      AudioEngine.playMonsterExplode();
      if (this.onMonsterDied) this.onMonsterDied(this, killerPos);
      return true;
    }
    void isHeadshot;
    return false;
  }
}
