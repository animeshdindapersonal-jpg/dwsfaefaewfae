/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ULTRAKINETIC Angel Ally System
 *
 * Flying friendly angels summoned with G (gift charges from crates / wave
 * clears). They orbit the player, engage monsters with lances (prioritizing
 * sappers and brood queens), and monsters genuinely fight back: every lance
 * hit registers threat, and monsters retarget whichever source hurts them
 * most - including angels.
 */

import * as THREE from 'three';
import { Poolable } from './ObjectPool';
import { MonsterEntity } from './MonsterSystem';
import { NavMeshGrid } from './NavMesh';
import { AudioEngine } from './AudioEngine';
import type { ParticleFXManager } from './ParticleSystem';

const ANGEL_GEO = {
  body: new THREE.ConeGeometry(0.42, 1.5, 8),
  head: new THREE.SphereGeometry(0.2, 10, 8),
  halo: new THREE.TorusGeometry(0.3, 0.05, 8, 20),
  wing: new THREE.BoxGeometry(1.5, 0.05, 0.55),
  lance: new THREE.CylinderGeometry(0.035, 0.035, 1.6, 6),
};

export class AngelEntity implements Poolable {
  public isActive = false;
  public group: THREE.Group;
  public position = new THREE.Vector3();
  public health = 120;
  public maxHealth = 120;

  private wings: THREE.Group[] = [];
  private lifetime = 0;
  private fireTimer = 0;
  private orbitPhase = Math.random() * Math.PI * 2;
  private ascending = false;
  private ascensionY = 0;

  public onStrike: ((angel: AngelEntity, monster: MonsterEntity, dmg: number) => void) | null = null;

  private static readonly LIFETIME = 60;

  constructor() {
    this.group = new THREE.Group();

    const robeMat = new THREE.MeshStandardMaterial({
      color: 0xf4f6ff, roughness: 0.4, metalness: 0.2, emissive: new THREE.Color(0x223344), emissiveIntensity: 0.25,
    });
    const goldMat = new THREE.MeshBasicMaterial({ color: 0xffdf7a });
    const wingMat = new THREE.MeshBasicMaterial({
      color: 0xffffff, transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false,
    });

    const body = new THREE.Mesh(ANGEL_GEO.body, robeMat);
    body.position.y = 0.1;
    this.group.add(body);

    const head = new THREE.Mesh(ANGEL_GEO.head, robeMat);
    head.position.y = 1.0;
    this.group.add(head);

    const halo = new THREE.Mesh(ANGEL_GEO.halo, goldMat);
    halo.rotation.x = Math.PI / 2;
    halo.position.y = 1.35;
    this.group.add(halo);

    for (const side of [-1, 1] as const) {
      const wing = new THREE.Group();
      wing.position.set(side * 0.25, 0.55, -0.1);
      const membrane = new THREE.Mesh(ANGEL_GEO.wing, wingMat);
      membrane.position.x = side * 0.8;
      wing.add(membrane);
      this.group.add(wing);
      this.wings.push(wing);
    }

    const lance = new THREE.Mesh(ANGEL_GEO.lance, goldMat);
    lance.rotation.x = Math.PI / 2;
    lance.position.set(0.45, 0.4, -0.5);
    this.group.add(lance);

    const light = new THREE.PointLight(0xfff2cc, 2.2, 12);
    light.position.y = 1.0;
    this.group.add(light);

    this.group.visible = false;
  }

  public reset() {
    this.health = this.maxHealth;
    this.lifetime = 0;
    this.fireTimer = 0;
    this.ascending = false;
    this.ascensionY = 0;
    this.group.visible = false;
    this.group.scale.set(1, 1, 1);
  }

  public deploy(pos: THREE.Vector3) {
    this.position.copy(pos);
    this.group.position.copy(pos);
    this.group.visible = true;
    this.lifetime = 0;
    AudioEngine.playBloodHeal(); // chime
  }

  public takeDamage(amount: number): void {
    if (!this.isActive || this.ascending) return;
    this.health -= amount;
    if (this.health <= 0) {
      this.ascending = true; // fade out via update, then release
      this.ascensionY = 0;
    }
  }

  /** Returns true when the angel is done and should be released. */
  public update(
    dt: number,
    playerPos: THREE.Vector3,
    monsters: readonly MonsterEntity[],
    navMesh: NavMeshGrid,
    fx: ParticleFXManager
  ): boolean {
    if (!this.isActive || !this.group.visible) return false;

    // wing flap
    const flap = Math.sin(performance.now() * 0.012) * 0.4;
    this.wings[0].rotation.z = 0.25 + flap;
    this.wings[1].rotation.z = -0.25 - flap;

    if (this.ascending) {
      this.ascensionY += dt * 14;
      this.group.position.y = this.position.y + this.ascensionY;
      this.group.scale.multiplyScalar(1 - dt * 0.8);
      return this.ascensionY > 6;
    }

    this.lifetime += dt;
    if (this.lifetime > AngelEntity.LIFETIME) {
      this.ascending = true; // graceful expiry
      return false;
    }

    // orbit the player
    this.orbitPhase += dt * 0.9;
    const R = 4.5;
    const targetX = playerPos.x + Math.cos(this.orbitPhase) * R;
    const targetZ = playerPos.z + Math.sin(this.orbitPhase) * R;
    const targetY = playerPos.y + 3.0 + Math.sin(this.lifetime * 1.4) * 0.5;
    this.position.x += (targetX - this.position.x) * Math.min(1, dt * 2.4);
    this.position.y += (targetY - this.position.y) * Math.min(1, dt * 2.4);
    this.position.z += (targetZ - this.position.z) * Math.min(1, dt * 2.4);
    this.group.position.copy(this.position);

    // engage nearest priority monster
    this.fireTimer -= dt;
    if (this.fireTimer <= 0) {
      const target = this.pickTarget(monsters, playerPos);
      if (target) {
        this.fireTimer = 0.8;
        const aim = target.position.clone().add(new THREE.Vector3(0, target.hitCenterY, 0));
        if (navMesh.hasLineOfSight(this.position, aim, 0.3)) {
          this.group.lookAt(aim);
          fx.spawnRailTracer(this.position.clone(), aim, 0xffdf7a);
          const dir = aim.clone().sub(this.position).normalize();
          if (this.onStrike) this.onStrike(this, target, 22);
          else target.takeDamage(22, dir, false, this.position);
          void dir;
        }
      } else {
        this.fireTimer = 0.25;
      }
    }

    return false;
  }

  private pickTarget(monsters: readonly MonsterEntity[], playerPos: THREE.Vector3): MonsterEntity | null {
    let best: MonsterEntity | null = null;
    let bestScore = -Infinity;
    for (const m of monsters) {
      if (!m.isActive || !m.group.visible) continue;
      const d = this.position.distanceTo(m.position);
      if (d > 40) continue;
      // prioritize sappers (about to blow) and queens (spawning), then proximity
      let score = 40 - d;
      if (m.genome?.chassis === 'SAPPER') score += 18;
      if (m.genome?.chassis === 'QUEEN') score += 14;
      if (m.genome?.chassis === 'FLYER') score += 8;
      if (score > bestScore) {
        bestScore = score;
        best = m;
      }
    }
    void playerPos;
    return best;
  }
}
