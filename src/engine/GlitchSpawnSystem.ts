/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Stylized Glitch Flash Spawner System with 0.5s Vertex Shaking & Hologram Grid
 */

import * as THREE from 'three';
import { Poolable } from './ObjectPool';
import { MonsterType } from './Types';
import { AudioEngine } from './AudioEngine';

export class GlitchSpawnEffect implements Poolable {
  public isActive = false;
  public group: THREE.Group;
  public position: THREE.Vector3 = new THREE.Vector3();
  public monsterType: MonsterType = MonsterType.SWARMER;
  
  private wireCube: THREE.LineSegments;
  private rings: THREE.Mesh[] = [];
  private light: THREE.PointLight;
  private timer = 0;
  private readonly SPAWN_DELAY = 0.5; // Exactly 0.5s trigger as specified
  private hasSpawned = false;
  private onSpawnCallback: ((pos: THREE.Vector3, type: MonsterType) => void) | null = null;

  constructor() {
    this.group = new THREE.Group();

    // 1. Neon Wireframe Box
    const boxGeo = new THREE.BoxGeometry(2.2, 3.2, 2.2, 2, 3, 2);
    const wireGeo = new THREE.WireframeGeometry(boxGeo);
    const wireMat = new THREE.LineBasicMaterial({
      color: 0x00f0ff,
      linewidth: 2,
      transparent: true,
      opacity: 0.9,
    });
    this.wireCube = new THREE.LineSegments(wireGeo, wireMat);
    this.group.add(this.wireCube);

    // 2. Holographic Scanning Rings
    const ringGeo = new THREE.RingGeometry(0.8, 1.4, 24);
    for (let i = 0; i < 3; i++) {
      const ringMat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0xff0055 : 0x00f0ff,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.8,
      });
      const ringMesh = new THREE.Mesh(ringGeo, ringMat);
      ringMesh.rotation.x = Math.PI / 2;
      this.rings.push(ringMesh);
      this.group.add(ringMesh);
    }

    // 3. Flashing Point Light
    this.light = new THREE.PointLight(0x00f0ff, 4, 12);
    this.group.add(this.light);

    this.group.visible = false;
  }

  public reset() {
    this.timer = 0;
    this.hasSpawned = false;
    this.group.visible = false;
    this.group.scale.set(1, 1, 1);
    this.onSpawnCallback = null;
  }

  public start(
    pos: THREE.Vector3,
    type: MonsterType,
    onSpawn: (spawnPos: THREE.Vector3, type: MonsterType) => void
  ) {
    this.position.copy(pos);
    this.monsterType = type;
    this.onSpawnCallback = onSpawn;
    this.group.position.copy(pos).setY(pos.y + 1.6);
    this.group.visible = true;
    this.timer = 0;
    this.hasSpawned = false;

    // Color code based on chassis
    const color =
      type === MonsterType.TITAN ? 0xff0044
      : type === MonsterType.GUNNER ? 0x00f0ff
      : type === MonsterType.SAPPER ? 0x99ff00
      : type === MonsterType.QUEEN ? 0xcc66ff
      : type === MonsterType.WYVERN ? 0xff6600
      : type === MonsterType.BABY ? 0xff88bb
      : 0xffaa00;
    (this.wireCube.material as THREE.LineBasicMaterial).color.setHex(color);
    this.light.color.setHex(color);

    AudioEngine.playGlitchSpawnSound();
  }

  public update(dt: number): boolean {
    if (!this.isActive || !this.group.visible) return false;

    this.timer += dt;
    const progress = this.timer / this.SPAWN_DELAY;

    // Jitter & Vertex Shake effect (digital glitching)
    const jitter = (Math.random() - 0.5) * 0.25 * (1 + progress);
    this.wireCube.position.set(jitter, jitter, jitter);
    this.wireCube.rotation.y += dt * 10;
    this.wireCube.rotation.x += dt * 5;

    // Expand & rotate scanning rings
    this.rings.forEach((ring, idx) => {
      ring.position.y = Math.sin(this.timer * 8 + idx * 1.5) * 1.4;
      const s = 1.0 + Math.sin(this.timer * 12 + idx) * 0.4;
      ring.scale.set(s, s, s);
      ring.rotation.z += dt * (idx % 2 === 0 ? 6 : -6);
    });

    // Strobe light
    this.light.intensity = Math.random() > 0.3 ? 5 * (1 + progress) : 0.5;

    // Trigger monster spawn at exactly 0.5s!
    if (this.timer >= this.SPAWN_DELAY && !this.hasSpawned) {
      this.hasSpawned = true;
      if (this.onSpawnCallback) {
        this.onSpawnCallback(this.position.clone(), this.monsterType);
      }
    }

    // After-flash dissipation
    if (this.timer > this.SPAWN_DELAY + 0.25) {
      this.group.visible = false;
      return true; // Complete, ready to release to pool
    }

    return false;
  }
}
