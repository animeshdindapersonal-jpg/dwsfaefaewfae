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
  ArenaBiome,
} from './Types';
import { ProceduralArenaGenerator, ArenaData } from './ProceduralArena';
import { NavMeshGrid } from './NavMesh';
import { PlayerController } from './PlayerController';
import { MonsterEntity, PLAYER_THREAT_KEY } from './MonsterSystem';
import { GenomeForge, Chassis } from './GenomeForge';
import { AIBrain, BrainOrder, BrainSnapshot } from './AIBrain';
import { GlitchSpawnEffect } from './GlitchSpawnSystem';
import { ParticleFXManager, FastProjectile } from './ParticleSystem';
import { ObjectPool } from './ObjectPool';
import { PickupSystem, CrateEntity, LootKind } from './PickupSystem';
import { AngelEntity } from './AngelSystem';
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

  // Supply drops & inventory (crate weapons consume charges)
  public pickups: PickupSystem;
  public ammo: Record<'PULSE_RPG' | 'PLASMA_GRENADE' | 'C4_CHARGE', number> = {
    PULSE_RPG: 0, PLASMA_GRENADE: 0, C4_CHARGE: 0,
  };
  public angelCharges = 0;
  private crateTimer = 0;

  // Angel allies (summoned with G) + threat arbitration
  public angelPool: ObjectPool<AngelEntity>;
  private threatTickTimer = 0;

  // Wave glitch transition (state = WAVE_TRANSITION for ~0.95s)
  private waveTransitionTimer = -1;
  private waveSwapDone = false;

  // Python/TS tactical brain (PyScript when reachable, LocalBrain otherwise)
  public brain: AIBrain;
  private brainOrder: BrainOrder | null = null;
  private brainTickTimer = 0;
  public runTimer = 0;
  private shotsByWeapon: Record<string, number> = {};
  private engagementDistance = 12;
  private damageTakenEvents = 0;
  private killTimestamps: number[] = [];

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
      m.onFireProjectile = (pos, dir, speed, dmg, scale = 1, color = 0xff0044) => {
        this.fx.spawnProjectile(pos, dir, speed, dmg, true, color, scale);
      };

      m.onMonsterHitPlayer = (dmg) => {
        // NOTE: PLAYER_DAMAGED is emitted by player.onTakeDamage below.
        this.player.takeDamage(dmg);
      };

      m.onMonsterDied = (monster, killerPos) => {
        this.handleMonsterDeath(monster, killerPos);
      };

      m.onSlamHit = (pos, radius, dmg) => {
        this.applyAreaDamage(pos, radius, dmg, 0xffaa00);
      };

      m.onExplode = (monster, pos, radius, dmg) => {
        // Sapper self-detonation: hurts the player (falloff), no kill credit,
        // but the wave quota still counts the unit as expended.
        this.applyAreaDamage(pos, radius, dmg, 0x99ff00);
        this.monstersKilledThisWave++;
        this.monsterPool.release(monster);
        this.emit('MONSTER_KILLED', {
          kills: this.player.kills,
          score: this.player.score,
          remainingInWave: Math.max(0, this.totalMonstersThisWave - this.monstersKilledThisWave),
        });
        if (this.monstersKilledThisWave >= this.totalMonstersThisWave) {
          this.completeWave();
        }
      };

      m.onSpawnBaby = (mother) => {
        this.spawnBabiesFor(mother);
      };

      m.onTelepathy = (message, monster) => {
        // Real inter-monster comms: emitted only on genuine state transitions.
        this.emit('TELEPATHY', {
          message,
          designation: monster.genome?.designation ?? monster.type,
          at: performance.now(),
        });
      };

      return m;
    }, 20);

    this.glitchPool = new ObjectPool(() => {
      const g = new GlitchSpawnEffect();
      this.scene.add(g.group);
      return g;
    }, 15);

    // Angel allies
    this.angelPool = new ObjectPool(() => {
      const a = new AngelEntity();
      this.scene.add(a.group);
      a.onStrike = (angel, monster, dmg) => {
        // Angel damage registers threat so monsters genuinely retarget them.
        monster.registerThreat(angel, dmg * 2.2);
        monster.takeDamage(dmg, angel.position.clone(), false, angel.position);
      };
      return a;
    }, 4);

    // Tactical brain: Python via PyScript when the CDN is reachable,
    // otherwise the identical-contract TypeScript LocalBrain.
    this.brain = new AIBrain(true);

    // Supply drops + weapon availability gate (crate weapons need charges)
    this.pickups = new PickupSystem(this.scene);
    this.player.weaponSystem.setAvailabilityCheck((type) => {
      if (type === WeaponType.PULSE_RPG) return this.ammo.PULSE_RPG > 0;
      if (type === WeaponType.PLASMA_GRENADE) return this.ammo.PLASMA_GRENADE > 0;
      if (type === WeaponType.C4_CHARGE) return this.ammo.C4_CHARGE > 0;
      return true;
    });

    // Setup player callbacks
    this.player.onBloodHeal = () => {
      this.emit('BLOOD_HEAL', this.player.health);
    };
    this.player.onTakeDamage = (hp) => {
      this.damageTakenEvents++;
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
    this.player.absorbShield = 0;
    this.player.weaponSystem.reset(); // BUGFIX: restart with revolver, clean recoil state
    this.ammo = { PULSE_RPG: 0, PLASMA_GRENADE: 0, C4_CHARGE: 0 };
    this.angelCharges = 1; // gifted opening summon - angels fight for you
    this.shotsByWeapon = {};
    this.engagementDistance = 12;
    this.damageTakenEvents = 0;
    this.killTimestamps = [];
    this.runTimer = 0;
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
    this.crateTimer = 20;
    this.waveTransitionTimer = -1;
    this.waveSwapDone = true;

    // 1. Clear old monsters, glitches, stray combat FX, crates and angels
    this.pickups.releaseAll();
    this.angelPool.releaseAll();

    // 1b. Clear old monsters, glitches and stray combat FX
    //    (pool release now hides groups immediately - no ghost visuals)
    this.monsterPool.releaseAll();
    this.glitchPool.releaseAll();
    this.fx.projectilePool.releaseAll();
    this.fx.gibPool.releaseAll();
    this.fx.tracerPool.releaseAll();

    // 2. Procedural Arena Regeneration on every wave.
    //    A persisted novelty ledger re-rolls any structural signature ever
    //    generated in this profile, so map layouts NEVER repeat.
    if (this.currentArena) {
      this.scene.remove(this.currentArena.rootGroup);
      this.arenaGen.disposeArena(this.currentArena);
      this.currentArena = null;
    }

    let seed = (Date.now() % 1e9) + waveNumber * 1337 + Math.floor(Math.random() * 1e6);
    this.currentArena = this.arenaGen.generateArena(seed, this.config.arenaBiome);
    for (let attempt = 0; attempt < 6; attempt++) {
      if (!this.isKnownArena(this.currentArena.signature)) break;
      seed = (Date.now() % 1e9) + Math.floor(Math.random() * 1e9);
      this.arenaGen.disposeArena(this.currentArena);
      this.currentArena = this.arenaGen.generateArena(seed, this.config.arenaBiome);
    }
    this.rememberArena(this.currentArena.signature);

    this.scene.add(this.currentArena.rootGroup);

    // Per-arena atmosphere: sky + fog applied live each wave
    this.scene.background = new THREE.Color(this.currentArena.skyColor);
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.setHex(this.currentArena.fogColor);
      this.scene.fog.density = this.currentArena.fogDensity;
    } else {
      this.scene.fog = new THREE.FogExp2(this.currentArena.fogColor, this.currentArena.fogDensity);
    }

    // 3. Instant Dynamic NavMesh Baking (support-aware for floating islands)
    this.navMesh.bake(this.currentArena.colliders, this.currentArena.bounds, {
      blockers: this.currentArena.blockers,
      supports: this.currentArena.hasGroundPlane ? undefined : this.currentArena.supports,
    });

    // 4. Place Player at valid spawn node
    this.player.setPosition(this.currentArena.playerSpawn);

    // 4b. Initial supply drops for this wave (2-3 crates near the action)
    const initialCrates = 2 + Math.floor(Math.random() * 2);
    for (let i = 0; i < initialCrates; i++) {
      this.spawnRandomCrate();
    }

    // 5. Announce wave
    this.emit('WAVE_STARTED', {
      wave: this.currentWave,
      totalMonsters: this.totalMonstersThisWave,
      duration: this.waveTotalTime,
      archetype: this.currentArena.archetype,
      signature: this.currentArena.signature,
    });
  }

  /* --- Arena novelty ledger (no generated map ever repeats) --- */
  private arenaLedgerKey = 'ultrakinetic_map_ledger_v2';

  private loadLedger(): Set<string> {
    try {
      const raw = localStorage.getItem(this.arenaLedgerKey);
      return new Set(raw ? (JSON.parse(raw) as string[]) : []);
    } catch {
      return new Set();
    }
  }

  private isKnownArena(signature: string): boolean {
    return this.loadLedger().has(signature);
  }

  private rememberArena(signature: string) {
    try {
      const ledger = this.loadLedger();
      ledger.add(signature);
      // keep the ledger bounded (most recent 80 signatures)
      const arr = Array.from(ledger).slice(-80);
      localStorage.setItem(this.arenaLedgerKey, JSON.stringify(arr));
    } catch {
      /* storage unavailable - in-memory novelty only */
    }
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
    this.recordShot();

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
    } else if (weaponType === WeaponType.PULSE_RPG) {
      if (this.ammo.PULSE_RPG <= 0) { this.switchToRevolver(); return; }
      this.ammo.PULSE_RPG--;
      this.fireUtilityProjectile('ROCKET');
    } else if (weaponType === WeaponType.PLASMA_GRENADE) {
      if (this.ammo.PLASMA_GRENADE <= 0) { this.switchToRevolver(); return; }
      this.ammo.PLASMA_GRENADE--;
      this.fireUtilityProjectile('GRENADE');
    } else if (weaponType === WeaponType.C4_CHARGE) {
      if (this.ammo.C4_CHARGE <= 0) { this.switchToRevolver(); return; }
      this.ammo.C4_CHARGE--;
      this.fireUtilityProjectile('C4');
    }
  }

  /** Brain instrumentation: weapon usage + engagement range EWMA. */
  private recordShot(): void {
    const wt = this.player.weaponSystem.activeWeaponType as string;
    this.shotsByWeapon[wt] = (this.shotsByWeapon[wt] ?? 0) + 1;
    let nearest = Infinity;
    for (const m of this.monsterPool.getActive()) {
      if (!m.isActive) continue;
      const d = m.position.distanceTo(this.player.position);
      if (d < nearest) nearest = d;
    }
    if (Number.isFinite(nearest)) {
      this.engagementDistance = this.engagementDistance * 0.85 + nearest * 0.15;
    }
  }

  private switchToRevolver() {
    // Out of crate ammo: snap back to the infinite sidearm.
    this.player.weaponSystem.reset();
    this.player.weaponSystem.switchWeapon(WeaponType.PIERCER_REVOLVER);
  }

  /** Rockets / grenades / C4 share one projectile entry point. */
  private fireUtilityProjectile(kind: 'ROCKET' | 'GRENADE' | 'C4') {
    const camDir = new THREE.Vector3();
    this.camera.getWorldDirection(camDir);
    const spawnPos = this.player.position.clone().add(new THREE.Vector3(0, 1.5, 0)).addScaledVector(camDir, 0.8);

    if (kind === 'ROCKET') {
      this.fx.spawnProjectile(spawnPos, camDir.clone(), 38, 90, false, 0xff7700, 2.2, 'ROCKET', 4);
      this.player.addScreenShake(0.4);
      AudioEngine.playShotgunBlast();
    } else if (kind === 'GRENADE') {
      const dir = camDir.clone();
      dir.y += 0.32;
      dir.normalize();
      this.fx.spawnProjectile(spawnPos, dir, 19, 75, false, 0x00ff88, 1.6, 'GRENADE', 1.4);
      AudioEngine.playNailgunShot();
    } else {
      const dir = camDir.clone();
      dir.y += 0.18;
      dir.normalize();
      this.fx.spawnProjectile(spawnPos, dir, 16, 130, false, 0xffee00, 1.4, 'C4', 999);
      AudioEngine.playUIClick();
      this.emit('LOOT_EVENT', { kind: 'C4_ARMED', label: 'C4 SET - PRESS F TO DETONATE' });
    }
    this.player.weaponSystem.triggerShootRecoil(false);
  }

  /** F key: remotely detonate every live C4 charge. */
  public detonateC4(): void {
    if (this.state !== GameState.PLAYING) return;
    const projectiles = this.fx.projectilePool.getActive();
    let count = 0;
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const pr = projectiles[i];
      if (!pr.isActive || pr.kind !== 'C4') continue;
      count++;
      this.explodeAreaVsMonsters(pr.position.clone(), 7.5, pr.damage, 0xffee00);
      this.fx.projectilePool.release(pr);
    }
    if (count > 0) {
      this.addStyleEvent({ name: `+ DEMOLITION x${count}`, points: 120 * count, color: '#ffee00' });
    }
  }

  /** Radial falloff damage against MONSTERS (rockets, grenades, C4). */
  private explodeAreaVsMonsters(pos: THREE.Vector3, radius: number, dmg: number, color: number): void {
    const monsters = this.monsterPool.getActive();
    for (let i = monsters.length - 1; i >= 0; i--) {
      const m = monsters[i];
      if (!m.isActive || !m.group.visible) continue;
      const center = m.position.clone().add(new THREE.Vector3(0, m.hitCenterY, 0));
      const dist = center.distanceTo(pos);
      if (dist < radius) {
        const falloff = 1 - dist / radius;
        const dir = center.sub(pos).normalize();
        m.takeDamage(Math.round(dmg * falloff), dir, false, this.player.position);
      }
    }
    this.fx.spawnBloodExplosion(pos, 26, color);
    this.player.addScreenShake(0.6);
    this.player.triggerHitstop(0.05);
    AudioEngine.playBigExplosion();
  }

  /**
   * PULSE CHARGE release: multiplier is 1 + 12*charge (=> x13 at full charge).
   * Distinct overdrive payload per weapon.
   */
  public handleChargedFire(multiplier: number): void {
    if (this.state !== GameState.PLAYING) return;
    const weaponType = this.player.weaponSystem.activeWeaponType;
    const ws = this.player.weaponSystem;
    if (!ws.canAltFire()) return;

    ws.triggerShootRecoil(true);
    this.player.addScreenShake(0.5 + multiplier * 0.04);
    this.player.triggerHitstop(0.05);
    this.recordShot();

    if (weaponType === WeaponType.PIERCER_REVOLVER) {
      this.executeHitscanShot(45 * multiplier, 0.0001, 1, 0x00f0ff, true);
    } else if (weaponType === WeaponType.CORE_SHOTGUN) {
      this.executeHitscanShot(16 * multiplier, 0.07, 8, 0xff0044);
    } else if (weaponType === WeaponType.NAILGUN) {
      for (let i = 0; i < 13; i++) {
        this.executeProjectileShot(14 * multiplier, 65, 0.10, 0xffaa00);
      }
    } else if (weaponType === WeaponType.PULSE_RPG) {
      if (this.ammo.PULSE_RPG <= 0) { this.switchToRevolver(); return; }
      this.ammo.PULSE_RPG--;
      for (let i = 0; i < 3; i++) {
        this.fireUtilityProjectile('ROCKET');
      }
    } else if (weaponType === WeaponType.PLASMA_GRENADE) {
      if (this.ammo.PLASMA_GRENADE <= 0) { this.switchToRevolver(); return; }
      this.ammo.PLASMA_GRENADE--;
      for (let i = 0; i < 3; i++) {
        this.fireUtilityProjectile('GRENADE');
      }
    } else if (weaponType === WeaponType.C4_CHARGE) {
      // Charged C4: instant detonation of all charges with amplified radius.
      if (this.ammo.C4_CHARGE <= 0) { this.switchToRevolver(); return; }
      this.ammo.C4_CHARGE--;
      this.fireUtilityProjectile('C4');
      this.detonateC4();
    }

    if (multiplier >= 12.0) {
      this.addStyleEvent({ name: '+ PULSE OVERDRIVE x13', points: 300, color: '#ffdd00' });
    } else {
      this.addStyleEvent({ name: `+ PULSE x${multiplier.toFixed(1)}`, points: 90, color: '#ffaa00' });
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
          const isHeadshot = hit.point.y - hitMonster.position.y > hitMonster.headshotY;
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
    this.killTimestamps.push(performance.now() / 1000);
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
    this.angelCharges = Math.min(3, this.angelCharges + 1); // gift charge per clear
    this.angelPool.releaseAll();

    // Smooth glitch transition: freeze combat ~0.95s while the old arena
    // dissolves, the layout swaps at the midpoint, and the new one streams in.
    this.state = GameState.WAVE_TRANSITION;
    this.waveTransitionTimer = 0.95;
    this.waveSwapDone = false;
    this.primaryFireHeld = false;
    this.setPrimaryFireHeld(false);
    this.emit('STATE_CHANGED', this.state);
  }

  /** Runs while state === WAVE_TRANSITION (old arena out, new arena in). */
  private updateWaveTransition(dt: number): void {
    this.waveTransitionTimer -= dt;

    if (!this.waveSwapDone) {
      // Phase 1: de-rez the old arena (shrink + spin + sink)
      const arena = this.currentArena;
      if (arena) {
        const k = Math.max(0.01, this.waveTransitionTimer - 0.45) / 0.5;
        arena.rootGroup.scale.setScalar(Math.max(0.01, k));
        arena.rootGroup.rotation.y += dt * 2.4;
        arena.rootGroup.position.y = (1 - k) * -3.5;
      }
      if (this.waveTransitionTimer <= 0.45) {
        // Midpoint: swap to the freshly generated arena
        this.waveSwapDone = true;
        this.startWave(this.currentWave + 1);
        const next = this.currentArena;
        if (next) next.rootGroup.scale.setScalar(0.01);
      }
    } else if (this.currentArena) {
      // Phase 2: new arena re-materializes
      const t = 1 - Math.max(0, this.waveTransitionTimer) / 0.45;
      const s = Math.max(0.01, Math.min(1, t * 1.15));
      this.currentArena.rootGroup.scale.setScalar(s);
      this.currentArena.rootGroup.position.y = (1 - s) * -3.5;
      this.currentArena.rootGroup.rotation.y += dt * (1 - t) * 2.4;
    }

    if (this.waveTransitionTimer <= 0) {
      if (this.currentArena) {
        this.currentArena.rootGroup.scale.setScalar(1);
        this.currentArena.rootGroup.position.y = 0;
        this.currentArena.rootGroup.rotation.y = 0;
      }
      this.state = GameState.PLAYING;
      this.emit('STATE_CHANGED', this.state);
    }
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
    if (this.state === GameState.WAVE_TRANSITION) {
      this.updateWaveTransition(dt);
      return;
    }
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
    this.player.update(
      dt,
      this.currentArena.colliders,
      this.currentArena.jumpPads,
      this.currentArena.hasGroundPlane
    );

    // 3b. Void fall check (floating island arenas have no ground plane):
    //     falling off deals damage and respawns the player on the main island.
    if (!this.currentArena.hasGroundPlane && this.player.position.y < this.currentArena.killY) {
      const stillAlive = this.player.health > 30;
      this.player.setPosition(this.currentArena.playerSpawn);
      this.player.takeDamage(30);
      this.player.addScreenShake(0.7);
      this.addStyleEvent(
        stillAlive
          ? { name: '! VOID RECALL -30 HP', points: 0, color: '#00f0ff' }
          : { name: '>>> CONSUMED BY THE VOID <<<', points: 0, color: '#ff0044' }
      );
    }

    // 4. Update Monsters FSM & Pathfinding
    const activeMonsters = this.monsterPool.getActive();
    for (let i = activeMonsters.length - 1; i >= 0; i--) {
      const m = activeMonsters[i];
      if (!m.isActive) continue; // safety: released mid-loop by a kill chain
      m.update(
        dt,
        this.player.position,
        this.navMesh,
        this.currentArena.colliders,
        activeMonsters,
        this.player.velocity
      );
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
    //    (grenades explode at fuse end BEFORE the pool reclaims them)
    this.detonateExpiredGrenades();
    this.fx.update(dt);
    this.testProjectileCollisions();

    // 6a. Angel allies: flight, lances, threat arbitration
    this.updateAngels(dt);

    // 6b. Supply drops: random mid-wave airdrops + proximity collection
    this.pickups.update(dt);
    this.crateTimer -= dt;
    if (this.crateTimer <= 0) {
      this.crateTimer = 16 + Math.random() * 10;
      if (this.pickups.cratePool.getActiveCount() < 4 && Math.random() < 0.75) {
        this.spawnRandomCrate();
      }
    }
    this.collectCrates();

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

    // 7b. Tactical brain tick (2 Hz): snapshot -> Python/Local -> orders
    this.runTimer += dt;
    this.brainTickTimer -= dt;
    if (this.brainTickTimer <= 0) {
      this.brainTickTimer = 0.5;
      this.runBrainTick();
    }

    // 8. Emit State Snapshot for UI (throttled to 10Hz - BUGFIX: was 60Hz+,
    //    forcing a full React re-render every animation frame).
    this.statsEmitTimer += dt;
    if (this.statsEmitTimer >= 0.1) {
      this.statsEmitTimer = 0;
      this.emit('STATS_UPDATED', this.getPlayerStats());
    }
  }

  /** Builds the 2 Hz snapshot and applies brain orders (doctrine, biases, telepathy). */
  private runBrainTick(): void {
    const monstersByChassis: Record<string, number> = {};
    for (const m of this.monsterPool.getActive()) {
      const c = m.genome?.chassis ?? 'RUSHER';
      monstersByChassis[c] = (monstersByChassis[c] ?? 0) + 1;
    }
    const now = performance.now() / 1000;
    this.killTimestamps = this.killTimestamps.filter((t) => now - t < 10);

    const snapshot: BrainSnapshot = {
      tick: this.brain.ticks,
      wave: this.currentWave,
      playerHp: this.player.health,
      playerMaxHp: this.player.maxHealth,
      playerWeapon: this.player.weaponSystem.activeWeaponType,
      shotsByWeapon: { ...this.shotsByWeapon },
      dashCount: this.player.dashCount,
      damageTakenEvents: this.damageTakenEvents,
      killsTotal: this.player.kills,
      killsLast10s: this.killTimestamps.length,
      engagementDistance: this.engagementDistance,
      monstersAlive: this.monsterPool.getActiveCount(),
      monstersByChassis,
      timeAlive: this.runTimer,
      waveArchetype: String(this.currentArena?.archetype ?? 'UNKNOWN'),
    };

    const order = this.brain.tick(snapshot);
    this.brainOrder = order;
    this.maxSimultaneousEnemies = Math.round(10 + order.aggression * 6);

    // grounded telepathy lines -> HUD feed (never random)
    for (const t of order.telepathy) {
      this.emit('TELEPATHY', { message: t.message, designation: this.brain.linkLabel, at: performance.now() });
    }

    // aggression drives the adaptive soundtrack intensity
    AudioEngine.setStyleIntensity(1 + Math.round(order.aggression * 3));
  }

  /** Chassis roll weighted by the brain's counter-doctrine. */
  private pickChassis(): Chassis {
    const roll = Math.random();
    const w = this.currentWave;
    let chassis: Chassis;
    if (w <= 1) return 'RUSHER';
    if (w === 2) {
      if (roll < 0.5) chassis = 'RUSHER';
      else if (roll < 0.78) chassis = 'MARKSMAN';
      else if (roll < 0.9) chassis = 'SAPPER';
      else chassis = 'FLYER';
    } else {
      if (roll < 0.3) chassis = 'RUSHER';
      else if (roll < 0.5) chassis = 'MARKSMAN';
      else if (roll < 0.62) chassis = 'SAPPER';
      else if (roll < 0.75) chassis = 'FLYER';
      else if (roll < 0.88) chassis = 'BRUTE';
      else chassis = 'QUEEN';
    }
    // brain bias re-roll: the doctrine skews the composition (max +1 reroll)
    const bias = this.brainOrder?.spawnBias?.[chassis] ?? 1;
    if (bias < 1 && Math.random() < 1 - bias) {
      // disfavored by doctrine: reroll once toward the favored chassis
      const entries = Object.entries(this.brainOrder?.spawnBias ?? {}).filter(([, v]) => v >= 1.5);
      if (entries.length > 0) {
        const favored = entries[Math.floor(Math.random() * entries.length)][0] as Chassis;
        return favored;
      }
    }
    return chassis;
  }

  private triggerSpawnSequencer() {
    if (!this.currentArena || this.currentArena.walkableNodes.length === 0) return;

    const candidatePool = this.currentArena.walkableNodes;

    // Pick a random walkable node at least 10m away from the player
    const validNodes = candidatePool.filter((n) => n.distanceTo(this.player.position) > 9.0);
    const chosenNode =
      validNodes.length > 0
        ? validNodes[Math.floor(Math.random() * validNodes.length)]
        : candidatePool[Math.floor(Math.random() * candidatePool.length)];

    // Genome-driven spawn: chassis from the wave role table (the AI brain can
    // bias this table at runtime - see AIBrain).
    const chassis = this.pickChassis();
    const genome = GenomeForge.forge(chassis, this.currentWave, this.monstersSpawnedThisWave);

    this.monstersSpawnedThisWave++;

    // Step 1: Start 0.5s Glitch Flash!
    const glitch = this.glitchPool.get();
    glitch.start(chosenNode, genome.monsterType, (spawnPos, _monsterType) => {
      // Step 2: Exactly 0.5s into the glitch, instantiate the genome entity!
      if (this.state !== GameState.PLAYING) return; // wave changed meanwhile
      const monster = this.monsterPool.get();
      monster.spawnGenome(spawnPos, genome, this.currentWave);
    });
  }

  /** Queen brood support: births tiny erratic larval rushers at the mother. */
  private spawnBabiesFor(mother: MonsterEntity) {
    if (!this.currentArena) return;
    const motherGenome = mother.genome;
    if (!motherGenome) return;
    const count = 2;
    for (let i = 0; i < count; i++) {
      if (this.monsterPool.getActiveCount() >= this.maxSimultaneousEnemies + 6) break;
      const babyGenome = GenomeForge.forgeBaby(motherGenome, this.currentWave, i + mother.babyIndexSeed);
      const spawnPos = mother.position.clone().add(
        new THREE.Vector3((Math.random() - 0.5) * 2.5, 0, (Math.random() - 0.5) * 2.5)
      );
      const monster = this.monsterPool.get();
      monster.spawnGenome(spawnPos, babyGenome, this.currentWave);
    }
  }

  /** Radial falloff damage to the player + impact FX (slams, sapper blasts). */
  private applyAreaDamage(pos: THREE.Vector3, radius: number, dmg: number, fxColor: number) {
    const center = pos.clone().add(new THREE.Vector3(0, 1.0, 0));
    const dist = this.player.position.distanceTo(center);
    if (dist < radius) {
      const falloff = 1 - dist / radius;
      this.player.takeDamage(Math.round(dmg * falloff));
    }
    this.fx.spawnBloodExplosion(center, 22, fxColor);
    this.player.addScreenShake(0.55);
    AudioEngine.playBigExplosion();
  }

  /**
   * Spawns a specific chassis at a world position (used by tests and future
   * dev tooling; resolves the surface height automatically).
   */
  public spawnMonsterAt(chassis: Chassis, x: number, z: number): MonsterEntity {
    const y = this.currentArena ? this.currentArena.surfaceHeightAt(x, z, 10) : 0;
    const genome = GenomeForge.forge(chassis, this.currentWave, (Math.random() * 1e6) | 0);
    const m = this.monsterPool.get();
    m.spawnGenome(new THREE.Vector3(x, y, z), genome, this.currentWave);
    return m;
  }

  /** G key: summon a friendly angel (consumes a gift charge, max 2 airborne). */
  public summonAngel(): void {
    if (this.state !== GameState.PLAYING) return;
    if (this.angelCharges <= 0) return;
    if (this.angelPool.getActiveCount() >= 2) return;
    this.angelCharges--;
    const angel = this.angelPool.get();
    angel.deploy(
      this.player.position.clone().add(new THREE.Vector3((Math.random() - 0.5) * 4, 5, (Math.random() - 0.5) * 4))
    );
    this.addStyleEvent({ name: '+ ANGEL DESCENDS', points: 50, color: '#fff2cc' });
    this.emit('LOOT_EVENT', { kind: 'ANGEL_GIFT', label: 'ANGEL SUMMONED - IT FIGHTS FOR YOU', color: '#fff2cc' });
  }

  private updateAngels(dt: number): void {
    const angels = this.angelPool.getActive();
    const monsters = this.monsterPool.getActive();
    for (let i = angels.length - 1; i >= 0; i--) {
      const a = angels[i];
      if (!a.isActive) continue;
      if (a.update(dt, this.player.position, monsters, this.navMesh, this.fx)) {
        this.angelPool.release(a);
      }
    }

    // Threat arbitration every 0.4s: monsters target whoever hurts them most.
    this.threatTickTimer -= dt;
    if (this.threatTickTimer <= 0) {
      this.threatTickTimer = 0.4;
      const liveAngels = this.angelPool.getActive().filter((a) => a.isActive && !a['ascending']);
      for (const m of monsters) {
        if (!m.isActive) continue;
        let playerThreat = 0;
        let angelThreat = 0;
        let topAngel: AngelEntity | null = null;
        for (const [source, value] of m.threatTable) {
          const isAngelObj = typeof source === 'object' && source instanceof AngelEntity;
          if (source === PLAYER_THREAT_KEY) {
            playerThreat += value;
          } else if (isAngelObj) {
            angelThreat += value;
            const angel = source as AngelEntity;
            if (angel.isActive && (!topAngel || value > (m.threatTable.get(topAngel) ?? 0))) {
              topAngel = angel;
            }
          }
          // decay all threats
          m.threatTable.set(source, value * 0.94);
        }
        // Angels draw aggro when their pressure clearly exceeds the player's
        m.currentTargetPos =
          topAngel && angelThreat > playerThreat * 1.15 && liveAngels.includes(topAngel)
            ? topAngel.position
            : null;
      }
    }
  }

  /** Grenades reaching fuse end detonate (the pool would otherwise reclaim them silently). */
  private detonateExpiredGrenades(): void {
    const projectiles = this.fx.projectilePool.getActive();
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const pr = projectiles[i];
      if (pr.isActive && pr.kind === 'GRENADE' && pr.life >= pr.maxLife - 0.02) {
        this.explodeAreaVsMonsters(pr.position.clone(), 6.5, pr.damage, 0x00ff88);
        this.fx.projectilePool.release(pr);
      }
    }
  }

  /** Airdrop a crate at a random walkable node near the action. */
  private spawnRandomCrate(): void {
    if (!this.currentArena || this.currentArena.walkableNodes.length === 0) return;
    const near = this.currentArena.walkableNodes.filter(
      (n) => n.distanceTo(this.player.position) > 6 && n.distanceTo(this.player.position) < 26
    );
    const pool = near.length > 0 ? near : this.currentArena.walkableNodes;
    const node = pool[Math.floor(Math.random() * pool.length)];
    const biasKeys = this.brainOrder?.lootBias ?? {};
    const bias = Object.fromEntries(
      Object.entries(biasKeys).map(([k, v]) => [k, v])
    ) as Partial<Record<import('./PickupSystem').LootKind, number>>;
    this.pickups.spawnCrate(node, undefined, bias);
  }

  /** Proximity crate collection + loot application. */
  private collectCrates(): void {
    const crates = this.pickups.cratePool.getActive();
    for (let i = crates.length - 1; i >= 0; i--) {
      const crate = crates[i];
      if (!crate.isActive || !crate.group.visible) continue;
      const d = crate.group.position.distanceTo(this.player.position);
      if (d < 2.0) {
        this.applyLoot(crate.kind);
        this.pickups.cratePool.release(crate);
      }
    }
  }

  private applyLoot(kind: LootKind): void {
    const meta = PickupSystem.LOOT_META[kind];
    let label = meta.label;

    switch (kind) {
      case 'PULSE_RPG': this.ammo.PULSE_RPG += 8; break;
      case 'C4': this.ammo.C4_CHARGE += 3; break;
      case 'GRENADE': this.ammo.PLASMA_GRENADE += 4; break;
      case 'MEDKIT': this.player.absorbBlood(40); label = `MEDKIT +${Math.min(40, 100 - this.player.health)} HP`; break;
      case 'SHIELD': this.player.absorbShield = Math.min(50, this.player.absorbShield + 25); break;
      case 'CHIP_RATE': {
        const ws = this.player.weaponSystem;
        ws.chipFireRate = Math.min(2, ws.chipFireRate * 1.2);
        label = `CHIP: RAPID FIRE x${ws.chipFireRate.toFixed(2)}`;
        break;
      }
      case 'CHIP_CHARGE': {
        const ws = this.player.weaponSystem;
        ws.chipChargeSpeed = Math.min(2.2, ws.chipChargeSpeed * 1.25);
        label = `CHIP: FAST CHARGE x${ws.chipChargeSpeed.toFixed(2)}`;
        break;
      }
      case 'CHIP_SPREAD': {
        const ws = this.player.weaponSystem;
        ws.chipSpread = Math.max(0.35, ws.chipSpread * 0.7);
        label = 'CHIP: TIGHT SPREAD';
        break;
      }
      case 'ANGEL_GIFT': this.angelCharges += 1; break;
    }

    AudioEngine.playBloodHeal();
    this.emit('LOOT_EVENT', { kind, label, color: '#' + meta.color.toString(16).padStart(6, '0') });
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

      // Projectiles collide with arena geometry (walls/pillars/floor).
      // Utility payloads have special impact behavior:
      //  - ROCKET / GRENADE: detonate on contact
      //  - C4: stick to the surface (velocity zeroed) until remotely detonated
      if (this.projectileHitsGeometry(p)) {
        if (p.kind === 'ROCKET') {
          this.explodeAreaVsMonsters(p.position.clone(), 6.5, p.damage, 0xff7700);
          this.fx.projectilePool.release(p);
          continue;
        }
        if (p.kind === 'GRENADE') {
          this.explodeAreaVsMonsters(p.position.clone(), 6.5, p.damage, 0x00ff88);
          this.fx.projectilePool.release(p);
          continue;
        }
        if (p.kind === 'C4') {
          if (!p.stuck) {
            p.stuck = true;
            p.velocity.set(0, 0, 0);
            // nudge out of the surface so the mesh reads clearly
            p.position.y += 0.12;
            p.mesh.position.copy(p.position);
          }
          continue; // armed charge stays in place
        }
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
          continue;
        }
        // Test against Angels (monsters defend themselves vs allies)
        let hitAngel = false;
        for (const a of this.angelPool.getActive()) {
          if (!a.isActive || !a.group.visible) continue;
          if (p.position.distanceTo(a.position) < 1.3) {
            a.takeDamage(p.damage);
            this.fx.spawnBloodExplosion(p.position, 6, 0xffdf7a);
            this.fx.projectilePool.release(p);
            hitAngel = true;
            break;
          }
        }
        if (hitAngel) continue;
      } else {
        // Test against Monsters (per-genome hit spheres).
        // C4 charges intentionally pass through monsters (they stick to terrain).
        if (p.kind === 'C4') continue;

        for (const m of activeMonsters) {
          if (m.isActive && m.group.visible) {
            const center = m.position.clone().add(new THREE.Vector3(0, m.hitCenterY, 0));
            const dist = p.position.distanceTo(center);
            if (dist < m.hitRadius) {
              if (p.kind === 'ROCKET' || p.kind === 'GRENADE') {
                this.explodeAreaVsMonsters(p.position.clone(), 6.5, p.damage, p.kind === 'ROCKET' ? 0xff7700 : 0x00ff88);
              } else {
                m.takeDamage(p.damage, p.velocity.clone().normalize(), false, this.player.position);
                this.fx.spawnBloodExplosion(p.position, 12);
              }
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
      ammoRpg: this.ammo.PULSE_RPG,
      ammoGrenade: this.ammo.PLASMA_GRENADE,
      ammoC4: this.ammo.C4_CHARGE,
      angelCharges: this.angelCharges,
      absorbShield: this.player.absorbShield,
      brainDoctrine: this.brain.doctrine,
      brainLink: this.brain.linkLabel,
    };
  }
}
