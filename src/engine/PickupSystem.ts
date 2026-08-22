/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ULTRAKINETIC Supply Drop System - airdropped armor crates with
 * system-crafted loot (weapons, medkits, chips, angel gifts).
 *
 * Crates are pooled, glitch-delivered (spawn flash + drop bounce), idle with a
 * rotating beacon, and auto-collect on proximity. Loot rolls are seeded and
 * rarity-weighted; the AI brain may bias the table against the player's
 * observed weapon affinities.
 */

import * as THREE from 'three';
import { Poolable, ObjectPool } from './ObjectPool';
import { AudioEngine } from './AudioEngine';

export type LootKind =
  | 'PULSE_RPG'
  | 'C4'
  | 'GRENADE'
  | 'MEDKIT'
  | 'SHIELD'
  | 'CHIP_RATE'
  | 'CHIP_CHARGE'
  | 'CHIP_SPREAD'
  | 'ANGEL_GIFT';

export interface CrateEntity extends Poolable {
  group: THREE.Group;
  kind: LootKind;
  position: THREE.Vector3;
  update(dt: number): boolean;
  reset(): void;
}

const LOOT_META: Record<LootKind, { label: string; color: number; weight: number }> = {
  PULSE_RPG: { label: 'PULSE RPG', color: 0xff7700, weight: 12 },
  C4: { label: 'SCI-FI C4 x3', color: 0xffee00, weight: 11 },
  GRENADE: { label: 'PLASMA GRENADES x4', color: 0x00ff88, weight: 12 },
  MEDKIT: { label: 'MEDKIT +40', color: 0xff3355, weight: 20 },
  SHIELD: { label: 'OVERSHIELD +25', color: 0x00aaff, weight: 14 },
  CHIP_RATE: { label: 'CHIP: RAPID FIRE', color: 0xff66ff, weight: 7 },
  CHIP_CHARGE: { label: 'CHIP: FAST CHARGE', color: 0xffaa00, weight: 7 },
  CHIP_SPREAD: { label: 'CHIP: TIGHT SPREAD', color: 0x66ffff, weight: 7 },
  ANGEL_GIFT: { label: 'ANGEL SUMMON (G)', color: 0xfff7cc, weight: 10 },
};

export class CrateEntity implements CrateEntity {
  public isActive = false;
  public group: THREE.Group;
  public kind: LootKind = 'MEDKIT';
  public position = new THREE.Vector3();

  private dropY = 0;
  private targetY = 0;
  private landed = false;
  private idleTimer = 0;
  private beacon: THREE.Mesh;
  private light: THREE.PointLight;
  private bodyMat: THREE.MeshStandardMaterial;
  private glowMat: THREE.MeshBasicMaterial;
  private static readonly LIFETIME = 45;

  constructor() {
    this.group = new THREE.Group();

    // hex cargo container
    this.bodyMat = new THREE.MeshStandardMaterial({ color: 0x222831, roughness: 0.5, metalness: 0.6 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 0.7, 0.9, 6), this.bodyMat);
    body.position.y = 0.45;
    this.group.add(body);

    // glowing loot band
    this.glowMat = new THREE.MeshBasicMaterial({ color: 0xff3355 });
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.72, 0.72, 0.18, 6), this.glowMat);
    band.position.y = 0.55;
    this.group.add(band);

    // rotating beacon spike
    this.beacon = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.5, 5), this.glowMat);
    this.beacon.position.y = 1.25;
    this.group.add(this.beacon);

    this.light = new THREE.PointLight(0xff3355, 1.6, 8);
    this.light.position.y = 1.0;
    this.group.add(this.light);

    this.group.visible = false;
  }

  public reset() {
    this.landed = false;
    this.idleTimer = 0;
    this.group.visible = false;
  }

  public deploy(pos: THREE.Vector3, kind: LootKind) {
    this.kind = kind;
    this.position.copy(pos);
    this.targetY = pos.y;
    this.dropY = pos.y + 16;
    this.group.position.set(pos.x, this.dropY, pos.z);
    this.group.visible = true;

    const meta = LOOT_META[kind];
    this.glowMat.color.setHex(meta.color);
    this.light.color.setHex(meta.color);
    AudioEngine.playGlitchSpawnSound();
  }

  public update(dt: number): boolean {
    if (!this.isActive || !this.group.visible) return false;

    this.idleTimer += dt;
    if (this.idleTimer > CrateEntity.LIFETIME) return true; // expire

    // drop + bounce
    if (!this.landed) {
      const y = this.group.position.y - dt * 22;
      if (y <= this.targetY) {
        this.group.position.y = this.targetY;
        this.landed = true;
      } else {
        this.group.position.y = y;
      }
    } else {
      this.group.rotation.y += dt * 1.4;
      this.beacon.rotation.y += dt * 5;
      this.beacon.position.y = 1.25 + Math.sin(this.idleTimer * 3) * 0.12;
      this.light.intensity = 1.3 + Math.sin(this.idleTimer * 6) * 0.5;
    }
    return false;
  }
}

export class PickupSystem {
  public cratePool: ObjectPool<CrateEntity>;
  private rngSeed = 1;

  constructor(scene: THREE.Scene) {
    this.cratePool = new ObjectPool(() => {
      const c = new CrateEntity();
      scene.add(c.group);
      return c;
    }, 8);
  }

  /** Weighted loot roll (bias = optional per-kind weight multipliers from the AI). */
  public rollLoot(bias?: Partial<Record<LootKind, number>>): LootKind {
    const entries = Object.entries(LOOT_META) as Array<[LootKind, { weight: number }]>;
    let total = 0;
    const weights = entries.map(([kind, meta]) => {
      const w = meta.weight * (bias?.[kind] ?? 1);
      total += w;
      return w;
    });
    this.rngSeed = (this.rngSeed * 1103515245 + 12345) & 0x7fffffff;
    let roll = ((this.rngSeed >>> 8) % 10000) / 10000 * total;
    for (let i = 0; i < entries.length; i++) {
      roll -= weights[i];
      if (roll <= 0) return entries[i][0];
    }
    return 'MEDKIT';
  }

  public spawnCrate(pos: THREE.Vector3, kind?: LootKind, bias?: Partial<Record<LootKind, number>>) {
    const crate = this.cratePool.get();
    crate.deploy(pos, kind ?? this.rollLoot(bias));
  }

  public update(dt: number): void {
    const active = this.cratePool.getActive();
    for (let i = active.length - 1; i >= 0; i--) {
      if (active[i].update(dt)) this.cratePool.release(active[i]);
    }
  }

  public releaseAll(): void {
    this.cratePool.releaseAll();
  }

  public static readonly LOOT_META = LOOT_META;
}
