/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ULTRAKINETIC Core Type Definitions & Interfaces
 */

export enum GameState {
  MENU = 'MENU',
  STARTING_TRANSITION = 'STARTING_TRANSITION',
  PLAYING = 'PLAYING',
  PAUSED = 'PAUSED',
  WAVE_TRANSITION = 'WAVE_TRANSITION',
  GAME_OVER = 'GAME_OVER',
}

export enum WeaponType {
  PIERCER_REVOLVER = 'PIERCER_REVOLVER',
  CORE_SHOTGUN = 'CORE_SHOTGUN',
  NAILGUN = 'NAILGUN',
  PULSE_RPG = 'PULSE_RPG',       // crate weapon: rocket with splash
  PLASMA_GRENADE = 'PLASMA_GRENADE', // crate weapon: arcing AoE throw
  C4_CHARGE = 'C4_CHARGE',       // crate weapon: sticky remote charge (F)
}

export enum MonsterType {
  SWARMER = 'SWARMER', // Melee rusher chassis (zigzag + lunge)
  GUNNER = 'GUNNER',   // Marksman chassis (strafes, predictive aim)
  TITAN = 'TITAN',     // Brute chassis (slam AOE + enrage)
  WYVERN = 'WYVERN',   // Flying chassis (orbits at altitude, fireball bursts)
  SAPPER = 'SAPPER',   // Creeper chassis (sneaks, arms, detonates)
  QUEEN = 'QUEEN',     // Brood chassis (births baby monsters)
  BABY = 'BABY',       // Larval rusher (tiny, fast, erratic)
}

export enum MonsterState {
  IDLE = 'IDLE',
  CHASE = 'CHASE',
  ATTACK = 'ATTACK',
  FLINCH = 'FLINCH',
  DIE = 'DIE',
}

export enum StyleRank {
  DESTRUCTIVE = 'DESTRUCTIVE', // D
  CHAOTIC = 'CHAOTIC',         // C
  BRUTAL = 'BRUTAL',           // B
  ANARCHIC = 'ANARCHIC',       // A
  SUPREME = 'SUPREME',         // S
  SSADISTIC = 'SSADISTIC',     // SS
  SSSHITSTORM = 'SSSHITSTORM', // SSS
  ULTRAKILL = 'ULTRAKILL',     // ULTRA
}

export interface GameConfig {
  waveDurationMinutes: number; // Configurable from UI (e.g., 1.0 - 10.0)
  initialMonstersCount: number; // Configurable from UI (e.g., 5 - 60)
  monsterScalingPerWave: number; // Multiplier per new wave
  difficulty: 'CASUAL' | 'STANDARD' | 'VIOLENT';
  arenaBiome: ArenaBiome;
}

/**
 * Environment classes produced by the generative map grammar.
 * AUTO = the system picks (with novelty guarantees) a fresh class every wave.
 */
export type ArenaBiome =
  | 'AUTO'
  | 'FLOATING_ISLES' // bright, open sky, no walls - fall off into the void
  | 'TITAN_YARD' // enclosed industrial ziggurat arena
  | 'HELIX_RING' // circular arena, spiral steps around a central spire
  | 'MAGMA_SPINE' // ridgeline arena with lava glow
  | 'GLASS_LABYRINTH'; // emissive maze arena

export interface AudioSettings {
  masterVolume: number;
  sfxVolume: number;
  musicVolume: number;
  pitchShiftEnabled: boolean;
}

export interface VideoSettings {
  fov: number;
  chromaticAberration: boolean;
  scanlines: boolean;
  renderScale: number; // 0.5 to 1.0 (for retro pixelation or high performance)
  particleDensity: 'LOW' | 'MEDIUM' | 'HIGH';
  bloomIntensity: number;
}

export interface InputSettings {
  mouseSensitivity: number;
  invertY: boolean;
}

export interface WeaponData {
  type: WeaponType;
  name: string;
  damage: number;
  fireRate: number; // shots per second
  range: number;
  spread: number;
  pelletCount: number;
  ammoCost: number;
  isAutomatic: boolean;
  isHitscan: boolean;
  projectileSpeed?: number;
  altFireCooldown: number;
  description: string;
}

export interface DamageEvent {
  amount: number;
  position: { x: number; y: number; z: number };
  isCritical: boolean;
  isHeadshot: boolean;
  source: string;
}

export interface StyleEvent {
  name: string;
  points: number;
  color: string;
  /** Creation timestamp (performance.now()) used to expire HUD feed entries. */
  ts?: number;
}

export interface PlayerStats {
  health: number;
  maxHealth: number;
  stamina: number;
  maxStamina: number;
  dashesAvailable: number;
  score: number;
  stylePoints: number;
  currentStyleRank: StyleRank;
  kills: number;
  headshots: number;
  parries: number;
  wave: number;
  waveTimeRemaining: number;
  waveTotalTime: number;
  monstersRemainingInWave: number;
  totalWaveMonsters: number;
  // v2 systems surfaced to the HUD
  ammoRpg: number;
  ammoGrenade: number;
  ammoC4: number;
  angelCharges: number;
  absorbShield: number;
  brainDoctrine: string;
  brainLink: string;
}

export interface BoundingBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}
