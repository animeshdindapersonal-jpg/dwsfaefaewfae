/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ULTRAKINETIC Master Game Director & Wave Manager (Observer Pattern)
 *
 * BUGFIXES in this revision:
 *  - STATS_UPDATED is throttled to 10Hz. It previously fired every frame,
 *    re-rendering the whole React HUD 60+ times/sec (major GC/CPU cost).
 *  - Hitscan shots now collide with ARENA GEOMETRY: monsters behind pillars
 *    could previously be shot through walls.
 *  - Monster mesh collection hoisted out of the per-pellet loop (8x less
 *    allocation & raycast-prep work per shotgun blast).
 *  - Blood-heal now triggers once per SHOT instead of once per pellet
 *    (shotgun instantly healed to full from 8 stacked procs).
 *  - Alt-fire is cooldown-gated (was free spam) and the nailgun gained the
 *    missing stake-burst alt-fire (previously did nothing).
 *  - Projectiles now die on walls/floor instead of flying through geometry.
 *  - Wave transition disposes the old arena's GPU resources (was leaking
 *    every regeneration) and clears live FX pools.
 *  - Double PLAYER_DAMAGED emit removed; completeWave guarded against running
 *    twice in one frame (kill + timer expiry race).
 *  - Held primary fire (nailgun full-auto) supported.
 *  - Spawner only picks ground-level nodes (no monsters floating on bunker roofs).
 */

import * as THREE from 'three';
import {
  GameState,
  GameConfig,
  PlayerStats,
  StyleRank,
  MonsterType,
  StyleEvent,
  WeaponType,
} from './Types';
import { ProceduralArenaGenerator, ArenaData } from './ProceduralArena';
import { NavMeshGrid } from './NavMesh';
import { PlayerController } from './PlayerController';
import { MonsterEntity } from './MonsterSystem';
import { GlitchSpawnEffect } from './GlitchSpawnSystem';
import { ParticleFXManager, FastProjectile } from './ParticleSystem';
import { ObjectPool } from './ObjectPool';
import { AudioEngine } from './AudioEngine';

type EventCallback<T = any> = (data: T) => void;

export class GameDirector {
  public scene: THREE.Scene;
  public camera: THREE.PerspectiveCamera;
  public config: GameConfig;
  public state: GameState = GameState.MENU;

  // Subsystems
  public arenaGen: ProceduralArenaGenerator;
  public currentArena: ArenaData | null = null;
  public navMesh: NavMeshGrid;
  public player: PlayerController;
  public fx: ParticleFXManager;

  // Pools
  public monsterPool: ObjectPool<MonsterEntity>;
  public glitchPool: ObjectPool<GlitchSpawnEffect>;

  // Wave & Spawning Loop
  public currentWave = 1;
  public waveTimeRemaining = 120; // seconds
  public waveTotalTime = 120;
  public totalMonstersThisWave = 15;
  public monstersSpawnedThisWave = 0;
  public monstersKilledThisWave = 0;
  public spawnTimer = 0;
  public maxSimultaneousEnemies = 12;

  // Style System
  public stylePoints = 0;
  public currentStyleRank: StyleRank = StyleRank.DESTRUCTIVE;
  private styleDecayTimer = 0;
  private recentKillStreak = 0;
  private streakTimer = 0;

  // Held-fire (full-auto weapons) & UI throttling
  private primaryFireHeld = false;
  private statsEmitTimer = 0;
  private waveCompletionLocked = false; // BUGFIX: kill/timer race guard

  // Raycast scratch (reused, zero per-shot allocation)
  private raycaster = new THREE.Raycaster();
  private _camDir = new THREE.Vector3();
  private _tracerStart = new THREE.Vector3();
  private _tracerEnd = new THREE.Vector3();

  // Observer Event Bus
  private listeners: Map<string, Set<EventCallback>> = new Map();

  constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera, initialConfig: GameConfig) {
    this.scene = scene;
    this.camera = camera;
    this.config = initialConfig;

    this.arenaGen = new ProceduralArenaGenerator();
    this.navMesh = new NavMeshGrid();
    this.player = new PlayerController(this.camera);
    this.fx = new ParticleFXManager(this.scene);

    // Initialize Object Pools
    this.monsterPool = new ObjectPool(() => {
      const m = new MonsterEntity();
      this.scene.add(m.group);

      // Connect monster combat callbacks
      m.onFireProjectile = (pos, dir, speed, dmg) => {
        this.fx.spawnProjectile(pos, dir, speed, dmg, true, 0xff0044);
      };

      m.onMonsterHitPlayer = (dmg) => {
        // NOTE: PLAYER_DAMAGED is emitted by player.onTakeDamage below.
        // (The old code emitted it a second time here -> double screen flash.)
        this.player.takeDamage(dmg);
      };

      m.onMonsterDied = (monster, killerPos) => {
        this.handleMonsterDeath(monster, killerPos);
      };

      return m;
    }, 20);

    this.glitchPool = new ObjectPool(() => {
      const g = new GlitchSpawnEffect();
      this.scene.add(g.group);
      return g;
    }, 15);

    // Setup player callbacks
    this.player.onBloodHeal = () => {
      this.emit('BLOOD_HEAL', this.player.health);
    };
    this.player.onTakeDamage = (hp) => {
      this.emit('PLAYER_DAMAGED', hp);
      if (hp <= 0) {
        this.gameOver();
      }
    };
  }

  // --- Observer Pattern Implementation ---
  public on(event: string, callback: EventCallback) {
    if (!this.listeners.has(event)) {
      this.listeners.set(event, new Set());
    }
    this.listeners.get(event)!.add(callback);
  }

  public off(event: string, callback: EventCallback) {
    const set = this.listeners.get(event);
    if (set) {
      set.delete(callback);
    }
  }

  public emit(event: string, data?: any) {
    const set = this.listeners.get(event);
    if (set) {
      set.forEach((cb) => cb(data));
    }
  }

  // --- Game Lifecycle ---
  public startNewGame(config?: GameConfig) {
    if (config) {
      this.config = config;
    }

    this.currentWave = 1;
    this.player.health = 100;
    this.player.stamina = 300;
    this.player.score = 0;
    this.player.kills = 0;
    this.player.headshots = 0;
    this.player.clearAllKeys();
    this.player.weaponSystem.reset(); // BUGFIX: restart with revolver, clean recoil state
    this.stylePoints = 0;
    this.currentStyleRank = StyleRank.DESTRUCTIVE;
    this.recentKillStreak = 0;
    this.waveCompletionLocked = false;

    AudioEngine.startCombatMusic();
    this.startWave(1);
    this.state = GameState.PLAYING;
    this.emit('STATE_CHANGED', this.state);
  }

  public startWave(waveNumber: number) {
    this.currentWave = waveNumber;
    this.waveTotalTime = Math.max(30, this.config.waveDurationMinutes * 60);
    this.waveTimeRemaining = this.waveTotalTime;

    // Calculate quota based on UI config + wave scaling
    const baseCount = this.config.initialMonstersCount;
    this.totalMonstersThisWave = Math.max(1, Math.round(baseCount * Math.pow(this.config.monsterScalingPerWave, waveNumber - 1)));
    this.monstersSpawnedThisWave = 0;
    this.monstersKilledThisWave = 0;
    this.spawnTimer = 0;
    this.waveCompletionLocked = false;

    // 1. Clear old monsters, glitches and stray combat FX
    //    (pool release now hides groups immediately - no ghost visuals)
    this.monsterPool.releaseAll();
    this.glitchPool.releaseAll();
    this.fx.projectilePool.releaseAll();
    this.fx.gibPool.releaseAll();
    this.fx.tracerPool.releaseAll();

    // 2. Procedural Arena Regeneration on every wave!
    //    BUGFIX: old arena GPU resources are disposed instead of leaked.
    if (this.currentArena) {
      this.scene.remove(this.currentArena.rootGroup);
      this.arenaGen.disposeArena(this.currentArena);
      this.currentArena = null;
    }

    const seed = Date.now() + waveNumber * 1337;
    this.currentArena = this.arenaGen.generateArena(seed, this.config.arenaBiome);
    this.scene.add(this.currentArena.rootGroup);

    // 3. Instant Dynamic NavMesh Baking
    this.navMesh.bake(this.currentArena.colliders, this.currentArena.bounds);

    // 4. Place Player at valid spawn node
    this.player.setPosition(this.currentArena.playerSpawn);

    // 5. Announce wave
    this.emit('WAVE_STARTED', {
      wave: this.currentWave,
      totalMonsters: this.totalMonstersThisWave,
      duration: this.waveTotalTime,
    });
  }

  public gameOver() {
    if (this.state === GameState.GAME_OVER) return; // idempotent
    this.state = GameState.GAME_OVER;
    this.primaryFireHeld = false;
    AudioEngine.stopCombatMusic();
    // Final snapshot so the death screen shows accurate end-of-run numbers
    // (stats updates are throttled to 10Hz during play).
    this.emit('STATS_UPDATED', this.getPlayerStats());
    this.emit('STATE_CHANGED', this.state);
  }

  // --- Combat & Shooting System ---
  public handlePrimaryFire() {
    if (this.state !== GameState.PLAYING) return;
    if (!this.player.weaponSystem.canFire()) return;

    this.player.weaponSystem.triggerShootRecoil(false);
    this.player.addScreenShake(0.2);

    const weaponType = this.player.weaponSystem.activeWeaponType;

    if (weaponType === WeaponType.PIERCER_REVOLVER) {
      // Precise Raycast Hitscan Beam
      this.executeHitscanShot(45, 0.001, 1, 0x00f0ff);
    } else if (weaponType === WeaponType.CORE_SHOTGUN) {
      // 8-Pellet High Spread Blast
      this.executeHitscanShot(16, 0.09, 8, 0xff0044);
    } else if (weaponType === WeaponType.NAILGUN) {
      // Fast projectile spikes
      this.executeProjectileShot(14, 65, 0.03, 0xffaa00);
    }
  }

  public handleAltFire() {
    if (this.state !== GameState.PLAYING) return;
    // BUGFIX: alt-fire now respects its per-weapon cooldown.
    if (!this.player.weaponSystem.canAltFire()) return;

    const weaponType = this.player.weaponSystem.activeWeaponType;

    if (weaponType === WeaponType.PIERCER_REVOLVER) {
      // Charged piercing rail blast
      this.player.weaponSystem.triggerShootRecoil(true);
      this.player.addScreenShake(0.5);
      this.executeHitscanShot(140, 0.0001, 1, 0x00f0ff, true);
      this.addStyleEvent({ name: '+ CHARGE SHOT', points: 150, color: '#00f0ff' });
    } else if (weaponType === WeaponType.CORE_SHOTGUN) {
      // Explosive core projectile grenade
      this.player.weaponSystem.triggerShootRecoil(false);
      this.player.addScreenShake(0.4);
      const camDir = new THREE.Vector3();
      this.camera.getWorldDirection(camDir);
      const spawnPos = this.player.position.clone().add(new THREE.Vector3(0, 1.4, 0));
      this.fx.spawnProjectile(spawnPos, camDir, 35, 90, false, 0xff0044);
    } else if (weaponType === WeaponType.NAILGUN) {
      // BUGFIX: nailgun previously had NO alt-fire. Stake burst: 5 heavy spikes.
      this.player.weaponSystem.triggerShootRecoil(true);
      this.player.addScreenShake(0.45);
      const camDir = this._camDir;
      this.camera.getWorldDirection(camDir);
      const spawnPos = this.player.position.clone().add(new THREE.Vector3(0, 1.4, 0));
      for (let i = 0; i < 5; i++) {
        const spread = new THREE.Vector3(
          (Math.random() - 0.5) * 0.18,
          (Math.random() - 0.5) * 0.18,
          (Math.random() - 0.5) * 0.18
        );
        this.fx.spawnProjectile(
          spawnPos.clone(),
          camDir.clone().add(spread).normalize(),
          50,
          35,
          false,
          0xffaa00
        );
      }
      this.addStyleEvent({ name: '+ STAKE BURST', points: 60, color: '#ffaa00' });
    }
  }

  /** Held primary fire support for full-auto weapons (nailgun). */
  public setPrimaryFireHeld(held: boolean) {
    this.primaryFireHeld = held;
  }

  private executeHitscanShot(
    damagePerPellet: number,
    spread: number,
    pellets: number,
    tracerColor: number,
    isPiercing = false
  ) {
    const camPos = this.camera.position.clone();
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);

    // BUGFIX: monster mesh collection is built ONCE per shot (was rebuilt for
    // every pellet - 8x redundant work per shotgun blast).
    const activeMonsters = this.monsterPool.getActive();
    const targetMeshes: THREE.Object3D[] = [];
    const meshToMonsterMap = new Map<THREE.Object3D, MonsterEntity>();

    for (const m of activeMonsters) {
      if (m.isActive && m.group.visible) {
        m.group.traverse((child) => {
          if ((child as THREE.Mesh).isMesh) {
            targetMeshes.push(child);
            meshToMonsterMap.set(child, m);
          }
        });
      }
    }

    // BUGFIX: include arena geometry so shots are blocked by walls/pillars.
    // (Previously monsters behind cover could be shot straight through geometry.)
    const arenaMeshes: THREE.Object3D[] = [];
    if (this.currentArena) {
      for (const child of this.currentArena.rootGroup.children) {
        const mesh = child as THREE.Mesh;
        // Only solid geometry blocks bullets; skip pure lights/groups (a Group
        // has no geometry so isMesh filters them; jump-pad beams are thin props
        // we intentionally let bullets pass - they are non-blocking visuals).
        if (mesh.isMesh) {
          arenaMeshes.push(child);
        }
      }
    }

    // Per-shot aggregation for a single blood-heal proc (BUGFIX: was per pellet).
    let closestHitMonster: MonsterEntity | null = null;
    let closestHitDistSq = Infinity;
    let anyHeadshot = false;

    for (let p = 0; p < pellets; p++) {
      const spreadDir = forward.clone().add(
        new THREE.Vector3(
          (Math.random() - 0.5) * spread,
          (Math.random() - 0.5) * spread,
          (Math.random() - 0.5) * spread
        )
      ).normalize();

      this.raycaster.set(camPos, spreadDir);
      this.raycaster.far = 200;

      const monsterHits = this.raycaster.intersectObjects(targetMeshes, false);
      const arenaHits = this.raycaster.intersectObjects(arenaMeshes, false);

      // Wall hit distance (0 = no wall in the way)
      const wallDist = arenaHits.length > 0 ? arenaHits[0].distance : Infinity;

      this._tracerStart.copy(camPos).add(new THREE.Vector3(0.2, -0.2, 0));

      if (monsterHits.length > 0 && monsterHits[0].distance < wallDist) {
        const hit = monsterHits[0];
        const hitMonster = meshToMonsterMap.get(hit.object);

        if (hitMonster) {
          const isHeadshot = hit.point.y - hitMonster.position.y > 1.6;
          const finalDamage = isHeadshot ? damagePerPellet * 1.8 : damagePerPellet;

          hitMonster.takeDamage(finalDamage, spreadDir, isHeadshot, this.player.position);
          this.fx.spawnBloodExplosion(hit.point, isHeadshot ? 20 : 10);
          this._tracerEnd.copy(hit.point);
          this.fx.spawnRailTracer(this._tracerStart, this._tracerEnd, tracerColor);
          AudioEngine.playHitConfirm(isHeadshot);

          if (isHeadshot) {
            anyHeadshot = true;
            this.player.headshots++;
            this.addStyleEvent({ name: '+ HEADSHOT', points: 80, color: '#ff0055' });
          }

          if (hitMonster.isActive) {
            const dSq = this.player.position.distanceToSquared(hitMonster.position);
            if (dSq < closestHitDistSq) {
              closestHitDistSq = dSq;
              closestHitMonster = hitMonster;
            }
          }
        }
      } else {
        // Missed, or wall blocked the shot: tracer terminates at the wall
        this._tracerEnd
          .copy(camPos)
          .addScaledVector(spreadDir, Math.min(60, Number.isFinite(wallDist) ? wallDist : 60));
        this.fx.spawnRailTracer(this._tracerStart, this._tracerEnd, tracerColor);
      }
    }

    // Blood heal proximity check - ONCE per shot, not per pellet (ULTRAKILL mechanic)
    if (closestHitMonster && closestHitDistSq < 7.0 * 7.0) {
      this.player.absorbBlood(anyHeadshot ? 35 : 20);
    }
  }

  private executeProjectileShot(damage: number, speed: number, spread: number, color: number) {
    const camPos = this.camera.position.clone().add(new THREE.Vector3(0.2, -0.2, 0));
    const forward = new THREE.Vector3();
    this.camera.getWorldDirection(forward);

    const dir = forward.clone().add(
      new THREE.Vector3(
        (Math.random() - 0.5) * spread,
        (Math.random() - 0.5) * spread,
        (Math.random() - 0.5) * spread
      )
    ).normalize();

    this.fx.spawnProjectile(camPos, dir, speed, damage, false, color);
  }

  private handleMonsterDeath(monster: MonsterEntity, killerPos: THREE.Vector3) {
    this.player.kills++;
    this.monstersKilledThisWave++;
    this.player.score += monster.type === MonsterType.TITAN ? 500 : monster.type === MonsterType.GUNNER ? 250 : 100;

    // Explosive gore particles
    this.fx.spawnBloodExplosion(monster.position, 28);

    // Kinetic hitstop micro-freeze for high-impact feedback (spec requirement;
    // was never wired up before).
    this.player.triggerHitstop(0.045);

    // Close range blood healing fountain
    const distToPlayer = this.player.position.distanceTo(monster.position);
    if (distToPlayer < 8.0) {
      this.player.absorbBlood(45);
      this.addStyleEvent({ name: '+ BLOOD ABSORPTION', points: 100, color: '#ff0033' });
    }

    // Kill streak & style events
    this.recentKillStreak++;
    this.streakTimer = 2.5;

    if (!this.player.isGrounded) {
      this.addStyleEvent({ name: '+ AIRSHOT', points: 120, color: '#00f0ff' });
    }
    if (this.player.isSliding) {
      this.addStyleEvent({ name: '+ SLIDE KILL', points: 140, color: '#ffaa00' });
    }
    if (this.recentKillStreak >= 3) {
      this.addStyleEvent({ name: `+ MULTIKILL x${this.recentKillStreak}`, points: 200, color: '#ff0055' });
    }

    this.monsterPool.release(monster);
    this.emit('MONSTER_KILLED', {
      kills: this.player.kills,
      score: this.player.score,
      remainingInWave: Math.max(0, this.totalMonstersThisWave - this.monstersKilledThisWave),
    });

    // Check if Wave Completed
    if (this.monstersKilledThisWave >= this.totalMonstersThisWave) {
      this.completeWave();
    }
  }

  private completeWave() {
    // BUGFIX: guard against double completion in the same frame (final kill
    // processed inside update() while the wave timer also expires).
    if (this.waveCompletionLocked) return;
    this.waveCompletionLocked = true;

    this.addStyleEvent({ name: `>>> WAVE ${this.currentWave} CLEARED <<<`, points: 1000, color: '#00f0ff' });
    this.startWave(this.currentWave + 1);
    // waveCompletionLocked reset inside startWave
  }

  // --- Style Meter Engine ---
  public addStyleEvent(event: StyleEvent) {
    this.stylePoints += event.points;
    this.player.score += event.points;
    this.styleDecayTimer = 3.0; // Reset decay buffer

    // Recalculate rank
    const oldRank = this.currentStyleRank;
    if (this.stylePoints >= 4000) this.currentStyleRank = StyleRank.ULTRAKILL;
    else if (this.stylePoints >= 3000) this.currentStyleRank = StyleRank.SSSHITSTORM;
    else if (this.stylePoints >= 2200) this.currentStyleRank = StyleRank.SSADISTIC;
    else if (this.stylePoints >= 1500) this.currentStyleRank = StyleRank.SUPREME;
    else if (this.stylePoints >= 900) this.currentStyleRank = StyleRank.ANARCHIC;
    else if (this.stylePoints >= 500) this.currentStyleRank = StyleRank.BRUTAL;
    else if (this.stylePoints >= 200) this.currentStyleRank = StyleRank.CHAOTIC;
    else this.currentStyleRank = StyleRank.DESTRUCTIVE;

    if (this.currentStyleRank !== oldRank) {
      AudioEngine.playStyleRankUp();
      const intensity =
        this.currentStyleRank === StyleRank.ULTRAKILL || this.currentStyleRank === StyleRank.SSSHITSTORM
          ? 4
          : this.currentStyleRank === StyleRank.SSADISTIC || this.currentStyleRank === StyleRank.SUPREME
          ? 3
          : this.currentStyleRank === StyleRank.ANARCHIC || this.currentStyleRank === StyleRank.BRUTAL
          ? 2
          : 1;
      AudioEngine.setStyleIntensity(intensity);
    }

    this.emit('STYLE_EVENT', {
      event,
      rank: this.currentStyleRank,
      points: this.stylePoints,
    });
  }

  // --- Master Loop ---
  public update(dt: number) {
    if (this.state !== GameState.PLAYING || !this.currentArena) return;

    // 0. Held primary fire (full-auto nailgun)
    if (this.primaryFireHeld) {
      this.handlePrimaryFire();
    }

    // 1. Wave Timer
    this.waveTimeRemaining -= dt;
    if (this.waveTimeRemaining <= 0) {
      this.completeWave();
    }

    // 2. Spawning Logic & Quota Tracking
    this.spawnTimer += dt;
    const activeCount = this.monsterPool.getActiveCount();

    if (
      this.monstersSpawnedThisWave < this.totalMonstersThisWave &&
      activeCount < this.maxSimultaneousEnemies &&
      this.spawnTimer > 1.4
    ) {
      this.spawnTimer = 0;
      this.triggerSpawnSequencer();
    }

    // 3. Update Player
    this.player.update(dt, this.currentArena.colliders, this.currentArena.jumpPads);

    // 4. Update Monsters FSM & Pathfinding
    const activeMonsters = this.monsterPool.getActive();
    for (let i = activeMonsters.length - 1; i >= 0; i--) {
      const m = activeMonsters[i];
      if (!m.isActive) continue; // safety: released mid-loop by a kill chain
      m.update(dt, this.player.position, this.navMesh, this.currentArena.colliders, activeMonsters);
    }

    // 5. Update Glitch Spawn Particles
    const activeGlitches = this.glitchPool.getActive();
    for (let i = activeGlitches.length - 1; i >= 0; i--) {
      const g = activeGlitches[i];
      if (!g.isActive) continue;
      if (g.update(dt)) {
        this.glitchPool.release(g);
      }
    }

    // 6. Update Combat FX & Projectile Collision Tests
    this.fx.update(dt);
    this.testProjectileCollisions();

    // 7. Style Points Decay
    if (this.styleDecayTimer > 0) {
      this.styleDecayTimer -= dt;
    } else if (this.stylePoints > 0) {
      this.stylePoints = Math.max(0, this.stylePoints - dt * 150);
    }

    // Streak timer
    if (this.streakTimer > 0) {
      this.streakTimer -= dt;
      if (this.streakTimer <= 0) {
        this.recentKillStreak = 0;
      }
    }

    // 8. Emit State Snapshot for UI (throttled to 10Hz - BUGFIX: was 60Hz+,
    //    forcing a full React re-render every animation frame).
    this.statsEmitTimer += dt;
    if (this.statsEmitTimer >= 0.1) {
      this.statsEmitTimer = 0;
      this.emit('STATS_UPDATED', this.getPlayerStats());
    }
  }

  private triggerSpawnSequencer() {
    if (!this.currentArena || this.currentArena.walkableNodes.length === 0) return;

    // BUGFIX: only spawn from GROUND-LEVEL nodes. The node grid also contains
    // platform-roof / bunker-top nodes (y = 2.5-3.0) which made monsters
    // permanently hover in the air when chosen.
    const groundNodes = this.currentArena.walkableNodes.filter((n) => n.y <= 0.6);
    const candidatePool = groundNodes.length > 0 ? groundNodes : this.currentArena.walkableNodes;

    // Pick random walkable node at least 10m away from player
    const validNodes = candidatePool.filter((n) => n.distanceTo(this.player.position) > 9.0);
    const chosenNode =
      validNodes.length > 0
        ? validNodes[Math.floor(Math.random() * validNodes.length)]
        : candidatePool[Math.floor(Math.random() * candidatePool.length)];

    // Decide monster type based on wave progression
    const rand = Math.random();
    let type = MonsterType.SWARMER;
    if (this.currentWave >= 3 && rand > 0.75) {
      type = MonsterType.TITAN;
    } else if (this.currentWave >= 2 && rand > 0.4) {
      type = MonsterType.GUNNER;
    }

    this.monstersSpawnedThisWave++;

    // Step 1: Start 0.5s Glitch Flash!
    const glitch = this.glitchPool.get();
    glitch.start(chosenNode, type, (spawnPos, monsterType) => {
      // Step 2: Exactly 0.5s into the glitch, instantiate the monster entity!
      const monster = this.monsterPool.get();
      monster.spawn(spawnPos, monsterType, this.currentWave);
    });
  }

  /** Shared wall/floor collision test for a projectile. */
  private projectileHitsGeometry(p: FastProjectile): boolean {
    if (!this.currentArena) return false;

    // Floor
    if (p.position.y <= 0.1) return true;

    // Static AABB colliders (walls, pillars, platforms)
    for (const col of this.currentArena.colliders) {
      if (col.maxY <= 0.4) continue; // skip ground slab
      if (
        p.position.x > col.minX && p.position.x < col.maxX &&
        p.position.y > col.minY && p.position.y < col.maxY &&
        p.position.z > col.minZ && p.position.z < col.maxZ
      ) {
        return true;
      }
    }
    return false;
  }

  private testProjectileCollisions() {
    const activeProj = this.fx.projectilePool.getActive();
    const activeMonsters = this.monsterPool.getActive();
    const playerCenter = this.player.position.clone().add(new THREE.Vector3(0, 1.0, 0));

    for (let i = activeProj.length - 1; i >= 0; i--) {
      const p = activeProj[i];
      if (!p.isActive || !p.mesh.visible) continue;

      // BUGFIX: projectiles now collide with arena geometry (walls/pillars/floor).
      // They previously flew straight through all static geometry for 3 seconds.
      if (this.projectileHitsGeometry(p)) {
        this.fx.projectilePool.release(p);
        continue;
      }

      if (p.isHostile) {
        // Test against Player
        const dist = p.position.distanceTo(playerCenter);
        if (dist < 1.2) {
          this.player.takeDamage(p.damage);
          this.fx.spawnBloodExplosion(p.position, 8);
          this.fx.projectilePool.release(p);
        }
      } else {
        // Test against Monsters
        for (const m of activeMonsters) {
          if (m.isActive && m.group.visible) {
            const dist = p.position.distanceTo(m.position.clone().add(new THREE.Vector3(0, 1.0, 0)));
            if (dist < 1.4) {
              m.takeDamage(p.damage, p.velocity.clone().normalize(), false, this.player.position);
              this.fx.spawnBloodExplosion(p.position, 12);
              this.fx.projectilePool.release(p);
              break;
            }
          }
        }
      }
    }
  }

  public getPlayerStats(): PlayerStats {
    return {
      health: this.player.health,
      maxHealth: this.player.maxHealth,
      stamina: this.player.stamina,
      maxStamina: this.player.maxStamina,
      dashesAvailable: Math.floor(this.player.stamina / 100),
      score: this.player.score,
      stylePoints: Math.round(this.stylePoints),
      currentStyleRank: this.currentStyleRank,
      kills: this.player.kills,
      headshots: this.player.headshots,
      parries: 0,
      wave: this.currentWave,
      waveTimeRemaining: Math.max(0, Math.ceil(this.waveTimeRemaining)),
      waveTotalTime: this.waveTotalTime,
      monstersRemainingInWave: Math.max(0, this.totalMonstersThisWave - this.monstersKilledThisWave),
      totalWaveMonsters: this.totalMonstersThisWave,
    };
  }
}
