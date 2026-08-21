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
}

export enum MonsterType {
  SWARMER = 'SWARMER', // Fast melee husk
  GUNNER = 'GUNNER',   // Tactical ranged shooter
  TITAN = 'TITAN',     // Heavy brute tank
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
  arenaBiome: 'BRUTALIST' | 'CYBER_VOID' | 'BLOOD_FORGE' | 'NEON_MATRIX';
}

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
}

export interface BoundingBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}
