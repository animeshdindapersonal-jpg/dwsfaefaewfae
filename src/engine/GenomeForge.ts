/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ULTRAKINETIC GenomeForge - Procedural Monster Species Generator
 *
 * Every spawn is a seeded assembly: chassis role bounds + jittered stats +
 * a randomized body plan (proportions, horns, tails, wings, palettes) and
 * behavior alleles. Nothing is precrafted - no two monsters look or fight
 * exactly alike, while every chassis still reads clearly in combat.
 */

import { MonsterType } from './Types';

export type Chassis = 'RUSHER' | 'MARKSMAN' | 'BRUTE' | 'FLYER' | 'SAPPER' | 'QUEEN';

export interface MonsterGenome {
  chassis: Chassis;
  monsterType: MonsterType; // legacy enum mapping (pools, tests, HUD)
  seed: number;
  designation: string; // generated species code, e.g. "HX-4 VULT"

  // Combat stats (jittered inside chassis bounds)
  maxHealth: number;
  speed: number;
  attackDamage: number;
  attackRange: number;
  attackCooldown: number;

  // Hit model
  headshotY: number; // headshot threshold above feet
  hitRadius: number; // projectile hit sphere radius
  hitCenterY: number; // hit sphere center above feet

  // Behavior flags
  isFlying: boolean;
  explodes: boolean; // creeper-style sapper
  birthsBabies: boolean; // queen

  // Body plan
  scale: number; // overall
  bulk: number; // torso thickness multiplier
  legLength: number;
  armLength: number;
  hornCount: number; // 0..3
  crown: boolean;
  tail: boolean;
  wings: boolean;
  jaw: boolean;
  eyeCount: number; // 1..3

  // Palette
  bodyColor: number;
  glowColor: number;

  // Behavior alleles
  alleleZigzag: boolean; // serpentine approach
  alleleStrafer: boolean; // orbits while firing
  allelePredictor: boolean; // full lead prediction on shots
  alleleFeinter: boolean; // brief retreat feints while approaching
}

function mulberry32(seed: number) {
  let s = seed >>> 0;
  return () => {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T,>(rng: () => number, arr: readonly T[]): T => arr[Math.floor(rng() * arr.length)];

const SYL_A = ['VOR', 'KHA', 'ZUL', 'MOR', 'GRIM', 'HEL', 'VEX', 'THAL', 'NYX', 'SOL', 'DRE', 'UR'];
const SYL_B = ['TUL', 'REX', 'KAR', 'VOS', 'MIR', 'GAN', 'THOS', 'LUX', 'NIR', 'DRAK', 'SYTH', 'PHOR'];

interface ChassisBounds {
  type: MonsterType;
  hp: [number, number];
  speed: [number, number];
  dmg: [number, number];
  range: [number, number];
  cooldown: [number, number];
  scale: [number, number];
  flying: boolean;
  explodes: boolean;
  queen: boolean;
  glow: number[];
}

const CHASSIS: Record<Chassis, ChassisBounds> = {
  RUSHER: {
    type: MonsterType.SWARMER, hp: [42, 62], speed: [9.5, 12.0], dmg: [20, 28],
    range: [2.6, 3.0], cooldown: [0.9, 1.2], scale: [0.9, 1.1],
    flying: false, explodes: false, queen: false, glow: [0xff0044, 0xff2266, 0xff4400],
  },
  MARKSMAN: {
    type: MonsterType.GUNNER, hp: [70, 95], speed: [6.4, 7.8], dmg: [16, 24],
    range: [15, 20], cooldown: [2.0, 2.6], scale: [1.0, 1.25],
    flying: false, explodes: false, queen: false, glow: [0x00f0ff, 0x00ccff, 0x66ffee],
  },
  BRUTE: {
    type: MonsterType.TITAN, hp: [200, 260], speed: [4.2, 5.4], dmg: [34, 46],
    range: [18, 24], cooldown: [2.9, 3.6], scale: [1.6, 1.95],
    flying: false, explodes: false, queen: false, glow: [0xffaa00, 0xff8800, 0xffcc33],
  },
  FLYER: {
    type: MonsterType.WYVERN, hp: [55, 85], speed: [10.0, 12.5], dmg: [12, 18],
    range: [16, 24], cooldown: [2.2, 3.0], scale: [1.15, 1.45],
    flying: true, explodes: false, queen: false, glow: [0xff6600, 0xff3300, 0xffaa00],
  },
  SAPPER: {
    type: MonsterType.SAPPER, hp: [26, 40], speed: [8.0, 10.5], dmg: [38, 55],
    range: [4.0, 5.0], cooldown: [1, 1], scale: [0.8, 1.0],
    flying: false, explodes: true, queen: false, glow: [0x99ff00, 0x66ff00, 0xccff00],
  },
  QUEEN: {
    type: MonsterType.QUEEN, hp: [160, 220], speed: [5.0, 6.0], dmg: [10, 14],
    range: [12, 16], cooldown: [3.5, 4.5], scale: [1.5, 1.8],
    flying: false, explodes: false, queen: true, glow: [0xcc66ff, 0xaa44ff, 0xff66dd],
  },
};

const BODY_TINTS = [0x1a1420, 0x20181c, 0x141a22, 0x1c1414, 0x161e18, 0x20121a];

export class GenomeForge {
  /** Forge a fresh genome for a chassis at a given wave & spawn index. */
  public static forge(chassis: Chassis, wave: number, spawnIndex: number, forceSeed?: number): MonsterGenome {
    const seed =
      forceSeed !== undefined
        ? forceSeed >>> 0
        : (Date.now() % 2147483647) ^ (spawnIndex * 2654435761) ^ (wave * 40503);
    const rng = mulberry32(seed);
    const b = CHASSIS[chassis];

    const lerp = (lo: number, hi: number) => lo + rng() * (hi - lo);
    const waveMul = 1 + (wave - 1) * 0.15;

    const scale = lerp(b.scale[0], b.scale[1]);
    const designation = `${pick(rng, SYL_A)}-${Math.floor(rng() * 90 + 10)} ${pick(rng, SYL_B)}`;

    return {
      chassis,
      monsterType: b.type,
      seed,
      designation,

      maxHealth: Math.max(1, Math.round(lerp(b.hp[0], b.hp[1]) * waveMul)),
      speed: lerp(b.speed[0], b.speed[1]),
      attackDamage: Math.round(lerp(b.dmg[0], b.dmg[1])),
      attackRange: lerp(b.range[0], b.range[1]),
      attackCooldown: lerp(b.cooldown[0], b.cooldown[1]),

      headshotY: chassis === 'BRUTE' ? 2.55 * scale : chassis === 'FLYER' ? 0.55 : 1.55 * scale,
      hitRadius: chassis === 'BRUTE' ? 1.6 : chassis === 'FLYER' ? 1.5 : 1.15,
      hitCenterY: chassis === 'FLYER' ? 0 : 1.0 * scale,

      isFlying: b.flying,
      explodes: b.explodes,
      birthsBabies: b.queen,

      scale,
      bulk: lerp(0.85, 1.25),
      legLength: lerp(0.9, 1.15),
      armLength: lerp(0.9, 1.2),
      hornCount: Math.floor(rng() * 4), // 0..3
      crown: rng() > 0.6,
      tail: chassis === 'BRUTE' || chassis === 'FLYER' || chassis === 'QUEEN' || rng() > 0.5,
      wings: b.flying,
      jaw: true,
      eyeCount: 1 + Math.floor(rng() * 3),

      bodyColor: pick(rng, BODY_TINTS),
      glowColor: pick(rng, b.glow),

      alleleZigzag: chassis === 'RUSHER' ? rng() > 0.25 : rng() > 0.6,
      alleleStrafer: chassis === 'MARKSMAN' ? rng() > 0.2 : rng() > 0.7,
      allelePredictor: rng() > 0.35,
      alleleFeinter: rng() > 0.55,
    };
  }

  /** Babies: tiny erratic rushers inheriting the mother's palette alleles. */
  public static forgeBaby(mother: MonsterGenome, wave: number, index: number): MonsterGenome {
    const base = GenomeForge.forge('RUSHER', Math.max(1, wave), index);
    base.maxHealth = Math.max(8, Math.round(10 + wave * 2));
    base.speed = 12.5 + (index % 3);
    base.attackDamage = 6 + Math.floor(wave * 0.8);
    base.attackRange = 2.2;
    base.scale = 0.42;
    base.bodyColor = mother.bodyColor;
    base.glowColor = mother.glowColor;
    base.alleleZigzag = true;
    base.designation = `${mother.designation}-LARVA`;
    return base;
  }

  public static chassisFor(type: MonsterType): Chassis {
    switch (type) {
      case MonsterType.GUNNER: return 'MARKSMAN';
      case MonsterType.TITAN: return 'BRUTE';
      case MonsterType.WYVERN: return 'FLYER';
      case MonsterType.SAPPER: return 'SAPPER';
      case MonsterType.QUEEN: return 'QUEEN';
      default: return 'RUSHER';
    }
  }
}
