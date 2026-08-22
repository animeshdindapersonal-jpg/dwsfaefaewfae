/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Zero-Allocation Particle & Combat FX System (Blood, Gibs, Tracers, Sparks & Damage Popups)
 */

import * as THREE from 'three';
import { Poolable, ObjectPool } from './ObjectPool';

// --- 1. Blood & Voxel Gib Particle ---
export class GibParticle implements Poolable {
  public isActive = false;
  public mesh: THREE.Mesh;
  public velocity = new THREE.Vector3();
  public life = 0;
  public maxLife = 1.2;

  constructor() {
    const geo = new THREE.BoxGeometry(0.18, 0.18, 0.18);
    const mat = new THREE.MeshBasicMaterial({ color: 0xcc0022 });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.visible = false;
  }

  public reset() {
    this.life = 0;
    this.mesh.visible = false;
    this.mesh.scale.set(1, 1, 1);
  }

  public spawn(pos: THREE.Vector3, vel: THREE.Vector3, color = 0xcc0022) {
    this.mesh.position.copy(pos);
    this.velocity.copy(vel);
    (this.mesh.material as THREE.MeshBasicMaterial).color.setHex(color);
    this.mesh.visible = true;
    this.life = 0;
  }

  public update(dt: number): boolean {
    if (!this.isActive || !this.mesh.visible) return false;

    this.life += dt;
    this.velocity.y -= 25.0 * dt; // gravity
    this.mesh.position.addScaledVector(this.velocity, dt);

    // Ground bounce / stick
    if (this.mesh.position.y <= 0.09) {
      this.mesh.position.y = 0.09;
      this.velocity.set(0, 0, 0);
    }

    this.mesh.rotation.x += dt * 5;
    this.mesh.rotation.z += dt * 5;

    // Shrink out
    const scale = Math.max(0, 1 - this.life / this.maxLife);
    this.mesh.scale.set(scale, scale, scale);

    return this.life >= this.maxLife;
  }
}

// --- 2. Bullet Rail Tracers ---
export class RailTracer implements Poolable {
  public isActive = false;
  public line: THREE.Line;
  public life = 0;
  public maxLife = 0.2;

  // BUGFIX: preallocated position buffer - the old code built a new
  // Float32Array + BufferAttribute on EVERY shot, causing constant GC pressure
  // and GPU buffer churn (the opposite of the zero-allocation goal).
  private positions: Float32Array = new Float32Array(6);

  constructor() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    const mat = new THREE.LineBasicMaterial({
      color: 0x00f0ff,
      linewidth: 3,
      transparent: true,
      opacity: 1,
    });
    this.line = new THREE.Line(geo, mat);
    this.line.frustumCulled = false; // dynamic endpoints - avoid stale culling
    this.line.visible = false;
  }

  public reset() {
    this.life = 0;
    this.line.visible = false;
  }

  public spawn(start: THREE.Vector3, end: THREE.Vector3, color = 0x00f0ff, width = 3) {
    // Mutate the existing attribute in place (zero allocation).
    this.positions[0] = start.x;
    this.positions[1] = start.y;
    this.positions[2] = start.z;
    this.positions[3] = end.x;
    this.positions[4] = end.y;
    this.positions[5] = end.z;
    this.line.geometry.attributes.position.needsUpdate = true;
    this.line.geometry.computeBoundingSphere();
    (this.line.material as THREE.LineBasicMaterial).color.setHex(color);
    (this.line.material as THREE.LineBasicMaterial).opacity = 1;
    this.line.visible = true;
    this.life = 0;
  }

  public update(dt: number): boolean {
    if (!this.isActive || !this.line.visible) return false;
    this.life += dt;
    (this.line.material as THREE.LineBasicMaterial).opacity = Math.max(0, 1 - this.life / this.maxLife);
    return this.life >= this.maxLife;
  }
}

// --- 3. Nailgun & Enemy Projectiles ---
export type ProjectileKind = 'BULLET' | 'ROCKET' | 'GRENADE' | 'C4';

export class FastProjectile implements Poolable {
  public isActive = false;
  public mesh: THREE.Mesh;
  public position = new THREE.Vector3();
  public velocity = new THREE.Vector3();
  public damage = 10;
  public isHostile = false;
  public life = 0;
  public maxLife = 3.0;
  public kind: ProjectileKind = 'BULLET';
  public stuck = false; // C4 charges stop in place until remotely detonated

  constructor() {
    const geo = new THREE.CylinderGeometry(0.04, 0.04, 0.5, 6);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffaa00 });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.rotation.x = Math.PI / 2;
    this.mesh.visible = false;
  }

  public reset() {
    this.life = 0;
    this.kind = 'BULLET';
    this.stuck = false;
    this.mesh.visible = false;
  }

  public spawn(
    pos: THREE.Vector3,
    dir: THREE.Vector3,
    speed: number,
    dmg: number,
    isHostile = false,
    color = 0xffaa00,
    scale = 1,
    kind: ProjectileKind = 'BULLET',
    maxLife = 3.0
  ) {
    this.position.copy(pos);
    this.velocity.copy(dir).multiplyScalar(speed);
    this.damage = dmg;
    this.isHostile = isHostile;
    this.kind = kind;
    this.stuck = false;
    this.maxLife = maxLife;
    this.mesh.position.copy(pos);
    this.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    (this.mesh.material as THREE.MeshBasicMaterial).color.setHex(color);
    this.mesh.scale.setScalar(scale);
    this.mesh.visible = true;
    this.life = 0;
  }

  public update(dt: number): boolean {
    if (!this.isActive || !this.mesh.visible) return false;

    this.life += dt;
    if (!this.stuck) {
      this.position.addScaledVector(this.velocity, dt);
      this.mesh.position.copy(this.position);
      // Grenades follow a simple fake arc for throw feel
      if (this.kind === 'GRENADE') {
        this.velocity.y -= 22 * dt;
        this.mesh.rotation.x += dt * 8;
      }
    }

    return this.life >= this.maxLife;
  }
}

// --- Master FX Manager ---
export class ParticleFXManager {
  public scene: THREE.Scene;
  public gibPool: ObjectPool<GibParticle>;
  public tracerPool: ObjectPool<RailTracer>;
  public projectilePool: ObjectPool<FastProjectile>;

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    this.gibPool = new ObjectPool(() => {
      const g = new GibParticle();
      this.scene.add(g.mesh);
      return g;
    }, 60);

    this.tracerPool = new ObjectPool(() => {
      const t = new RailTracer();
      this.scene.add(t.line);
      return t;
    }, 20);

    this.projectilePool = new ObjectPool(() => {
      const p = new FastProjectile();
      this.scene.add(p.mesh);
      return p;
    }, 40);
  }

  public spawnBloodExplosion(pos: THREE.Vector3, count = 16, colorOverride?: number) {
    for (let i = 0; i < count; i++) {
      const gib = this.gibPool.get();
      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * 14,
        Math.random() * 12 + 4,
        (Math.random() - 0.5) * 14
      );
      if (colorOverride !== undefined) {
        gib.spawn(pos, vel, Math.random() > 0.5 ? colorOverride : 0x333344);
      } else {
        const isBright = Math.random() > 0.4;
        gib.spawn(pos, vel, isBright ? 0xff0033 : 0x880011);
      }
    }
  }

  public spawnRailTracer(start: THREE.Vector3, end: THREE.Vector3, color = 0x00f0ff) {
    const tracer = this.tracerPool.get();
    tracer.spawn(start, end, color);
  }

  public spawnProjectile(
    pos: THREE.Vector3,
    dir: THREE.Vector3,
    speed: number,
    dmg: number,
    isHostile = false,
    color = 0xffaa00,
    scale = 1,
    kind: ProjectileKind = 'BULLET',
    maxLife = 3.0
  ) {
    const proj = this.projectilePool.get();
    proj.spawn(pos, dir, speed, dmg, isHostile, color, scale, kind, maxLife);
  }

  public update(dt: number) {
    // Update gibs
    const activeGibs = this.gibPool.getActive();
    for (let i = activeGibs.length - 1; i >= 0; i--) {
      const g = activeGibs[i];
      if (g.update(dt)) {
        this.gibPool.release(g);
      }
    }

    // Update tracers
    const activeTracers = this.tracerPool.getActive();
    for (let i = activeTracers.length - 1; i >= 0; i--) {
      const t = activeTracers[i];
      if (t.update(dt)) {
        this.tracerPool.release(t);
      }
    }

    // Update projectiles
    const activeProj = this.projectilePool.getActive();
    for (let i = activeProj.length - 1; i >= 0; i--) {
      const p = activeProj[i];
      if (p.update(dt)) {
        this.projectilePool.release(p);
      }
    }
  }
}
