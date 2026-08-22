/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * Floating Procedural 3D Weapon System with Procedural Sway, Bobbing & Dynamic Recoil
 * STRICT CONSTRAINT: ABSOLUTELY NO HANDS/ARMS - PURE FLOATING WEAPONS
 */

import * as THREE from 'three';
import { WeaponType, WeaponData } from './Types';
import { AudioEngine } from './AudioEngine';

export const WEAPON_REGISTRY: Record<WeaponType, WeaponData> = {
  [WeaponType.PIERCER_REVOLVER]: {
    type: WeaponType.PIERCER_REVOLVER,
    name: 'PIERCER REVOLVER',
    damage: 45,
    fireRate: 2.2, // shots/sec
    range: 120,
    spread: 0.002,
    pelletCount: 1,
    ammoCost: 0,
    isAutomatic: false,
    isHitscan: true,
    altFireCooldown: 2.0,
    description: 'Precision rail-accelerated kinetic sidearm. High critical damage.',
  },
  [WeaponType.CORE_SHOTGUN]: {
    type: WeaponType.CORE_SHOTGUN,
    name: 'CORE EJECT SHOTGUN',
    damage: 16, // per pellet (x8 = 128 max)
    fireRate: 1.1,
    range: 45,
    spread: 0.08,
    pelletCount: 8,
    ammoCost: 0,
    isAutomatic: false,
    isHitscan: true,
    altFireCooldown: 3.0,
    description: 'Dual-barrel thermal scattergun. Causes massive flinch and blood spray.',
  },
  [WeaponType.NAILGUN]: {
    type: WeaponType.NAILGUN,
    name: 'MAGNETIC NAILGUN',
    damage: 14,
    fireRate: 9.0, // rapid fire
    range: 80,
    spread: 0.03,
    pelletCount: 1,
    ammoCost: 0,
    isAutomatic: true,
    isHitscan: false,
    projectileSpeed: 65,
    altFireCooldown: 4.0,
    description: 'High-RPM mag-rail firing hyper-dense tungsten spikes.',
  },
  [WeaponType.PULSE_RPG]: {
    type: WeaponType.PULSE_RPG,
    name: 'PULSE RPG',
    damage: 90, // + splash
    fireRate: 0.9,
    range: 120,
    spread: 0.008,
    pelletCount: 1,
    ammoCost: 1, // consumed from the charge pool (crates)
    isAutomatic: false,
    isHitscan: false,
    projectileSpeed: 38,
    altFireCooldown: 1.4,
    description: 'Crate weapon - hyperkinetic rocket with concussive splash.',
  },
  [WeaponType.PLASMA_GRENADE]: {
    type: WeaponType.PLASMA_GRENADE,
    name: 'PLASMA GRENADE',
    damage: 75, // + splash
    fireRate: 1.2,
    range: 60,
    spread: 0.01,
    pelletCount: 1,
    ammoCost: 1,
    isAutomatic: false,
    isHitscan: false,
    projectileSpeed: 18,
    altFireCooldown: 1.0,
    description: 'Crate weapon - arcing plasma core, wide blast on impact.',
  },
  [WeaponType.C4_CHARGE]: {
    type: WeaponType.C4_CHARGE,
    name: 'SCI-FI C4',
    damage: 130, // + big splash, remote detonation on F
    fireRate: 1.4,
    range: 45,
    spread: 0.006,
    pelletCount: 1,
    ammoCost: 1,
    isAutomatic: false,
    isHitscan: false,
    projectileSpeed: 16,
    altFireCooldown: 0.8,
    description: 'Crate weapon - sticky mag-charge. Press F to detonate.',
  },
};

export class WeaponSystem {
  public activeWeaponType: WeaponType = WeaponType.PIERCER_REVOLVER;
  public weaponGroup: THREE.Group;
  
  // 3 distinct procedural floating models
  private revolverMesh: THREE.Group;
  private shotgunMesh: THREE.Group;
  private nailgunMesh: THREE.Group;

  // Muzzle flash FX
  private muzzleFlashLight: THREE.PointLight;
  private muzzleFlashMesh: THREE.Mesh;
  private muzzleTimer = 0;

  // Sway, Bob & Recoil vectors
  private restPos = new THREE.Vector3(0.38, -0.32, -0.65);
  private currentPos = new THREE.Vector3();
  private currentRot = new THREE.Euler(0, 0, 0, 'YXZ');
  
  private swayVelocity = new THREE.Vector2(0, 0);
  private recoilZ = 0;
  private recoilPitch = 0;
  private bobTimer = 0;
  private switchTimer = 0;
  private isSwitching = false;

  // Fire rate timing
  private lastFireTime = 0;
  // BUGFIX: alt-fire previously had NO cooldown enforcement at all - the registry
  // values existed but were never checked, allowing infinite charge-shot/grenade spam.
  private lastAltFireTime = -999;

  // ---- PULSE CHARGE system (hold RMB: up to x13 damage on any weapon) ----
  private chargeStartTime = -1;
  private chargeActive = false;
  private autoReleased = false;
  private static readonly CHARGE_FULL_SECONDS = 1.1;
  private static readonly CHARGE_MAX_HOLD = 2.0;
  private static readonly TAP_SECONDS = 0.22;

  // Weapon modifier chips (crate loot)
  public chipFireRate = 1.0;
  public chipChargeSpeed = 1.0;
  public chipSpread = 1.0;

  constructor() {
    this.weaponGroup = new THREE.Group();
    this.currentPos.copy(this.restPos);
    this.weaponGroup.position.copy(this.restPos);

    // Build the 3 procedural 3D weapon models
    this.revolverMesh = this.buildRevolverModel();
    this.shotgunMesh = this.buildShotgunModel();
    this.nailgunMesh = this.buildNailgunModel();

    this.weaponGroup.add(this.revolverMesh);
    this.weaponGroup.add(this.shotgunMesh);
    this.weaponGroup.add(this.nailgunMesh);

    // Muzzle Flash
    this.muzzleFlashLight = new THREE.PointLight(0x00f0ff, 0, 10);
    this.muzzleFlashLight.position.set(0, 0.08, -0.6);
    this.weaponGroup.add(this.muzzleFlashLight);

    const flashMat = new THREE.MeshBasicMaterial({
      color: 0x00f0ff,
      transparent: true,
      opacity: 0,
    });
    this.muzzleFlashMesh = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.4, 8), flashMat);
    this.muzzleFlashMesh.rotation.x = -Math.PI / 2;
    this.muzzleFlashMesh.position.set(0, 0.08, -0.65);
    this.weaponGroup.add(this.muzzleFlashMesh);

    this.updateActiveWeaponMesh();
  }

  // --- Procedural 3D Weapon Models (Brutalist Stylized, Floating Only) ---
  private buildRevolverModel(): THREE.Group {
    const group = new THREE.Group();
    const darkSteel = new THREE.MeshStandardMaterial({ color: 0x181820, roughness: 0.3, metalness: 0.9 });
    const silverTrim = new THREE.MeshStandardMaterial({ color: 0x777788, roughness: 0.2, metalness: 0.95 });
    const cyanGlow = new THREE.MeshBasicMaterial({ color: 0x00f0ff });

    // Main Receiver
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.12, 0.3), darkSteel);
    group.add(receiver);

    // Long Rail Barrel
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.08, 0.35), darkSteel);
    barrel.position.set(0, 0.04, -0.25);
    group.add(barrel);

    // Glowing Power Rail on top
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.02, 0.4), cyanGlow);
    rail.position.set(0, 0.09, -0.2);
    group.add(rail);

    // Cylinder Chamber
    const cylinder = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.12, 8), silverTrim);
    cylinder.rotation.x = Math.PI / 2;
    cylinder.position.set(0, 0.02, -0.02);
    group.add(cylinder);

    // Ergonomic Grip (Floats cleanly)
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.18, 0.09), darkSteel);
    grip.rotation.x = -0.3;
    grip.position.set(0, -0.12, 0.08);
    group.add(grip);

    return group;
  }

  private buildShotgunModel(): THREE.Group {
    const group = new THREE.Group();
    const heavyIron = new THREE.MeshStandardMaterial({ color: 0x111116, roughness: 0.5, metalness: 0.8 });
    const heatSink = new THREE.MeshBasicMaterial({ color: 0xff0044 });

    // Dual Heavy Barrels
    const b1 = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.55, 12), heavyIron);
    b1.rotation.x = Math.PI / 2;
    b1.position.set(-0.045, 0.04, -0.25);
    group.add(b1);

    const b2 = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.55, 12), heavyIron);
    b2.rotation.x = Math.PI / 2;
    b2.position.set(0.045, 0.04, -0.25);
    group.add(b2);

    // Heavy Receiver Block
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.14, 0.35), heavyIron);
    body.position.set(0, 0.02, 0.05);
    group.add(body);

    // Glowing Core Heat Sink Vents
    const vent = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.03, 0.18), heatSink);
    vent.position.set(0, 0.04, 0.05);
    group.add(vent);

    // Pump Slide
    const pump = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.18), heavyIron);
    pump.position.set(0, -0.02, -0.2);
    group.add(pump);

    // Rear stock block
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, 0.2), heavyIron);
    stock.position.set(0, -0.05, 0.22);
    group.add(stock);

    return group;
  }

  private buildNailgunModel(): THREE.Group {
    const group = new THREE.Group();
    const darkBrass = new THREE.MeshStandardMaterial({ color: 0x242018, roughness: 0.4, metalness: 0.85 });
    const neonYellow = new THREE.MeshBasicMaterial({ color: 0xffaa00 });

    // Triple Barrel Assembly
    for (let i = 0; i < 3; i++) {
      const angle = (i / 3) * Math.PI * 2;
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.45, 8), darkBrass);
      b.rotation.x = Math.PI / 2;
      b.position.set(Math.cos(angle) * 0.04, Math.sin(angle) * 0.04 + 0.05, -0.25);
      group.add(b);
    }

    // Drum Magazine
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.15, 16), darkBrass);
    drum.rotation.z = Math.PI / 2;
    drum.position.set(0, -0.05, 0.02);
    group.add(drum);

    // Magnet coils
    const coil = new THREE.Mesh(new THREE.TorusGeometry(0.07, 0.015, 8, 16), neonYellow);
    coil.position.set(0, 0.05, -0.15);
    group.add(coil);

    return group;
  }

  /** Availability gate (crate weapons require charges; wired by GameDirector). */
  private availabilityCheck: ((type: WeaponType) => boolean) | null = null;

  public setAvailabilityCheck(fn: (type: WeaponType) => boolean) {
    this.availabilityCheck = fn;
  }

  public switchWeapon(type: WeaponType) {
    if (this.activeWeaponType === type || this.isSwitching) return;
    if (this.availabilityCheck && !this.availabilityCheck(type)) {
      AudioEngine.playUIClick();
      return; // e.g. no crate ammo for this slot
    }
    this.activeWeaponType = type;
    this.isSwitching = true;
    this.switchTimer = 0;
    AudioEngine.playUIClick();
  }

  private updateActiveWeaponMesh() {
    this.revolverMesh.visible = this.activeWeaponType === WeaponType.PIERCER_REVOLVER;
    this.shotgunMesh.visible = this.activeWeaponType === WeaponType.CORE_SHOTGUN;
    this.nailgunMesh.visible = this.activeWeaponType === WeaponType.NAILGUN;

    // Adjust flash color to match active weapon
    if (this.activeWeaponType === WeaponType.PIERCER_REVOLVER) {
      this.muzzleFlashLight.color.setHex(0x00f0ff);
      (this.muzzleFlashMesh.material as THREE.MeshBasicMaterial).color.setHex(0x00f0ff);
    } else if (this.activeWeaponType === WeaponType.CORE_SHOTGUN) {
      this.muzzleFlashLight.color.setHex(0xff0044);
      (this.muzzleFlashMesh.material as THREE.MeshBasicMaterial).color.setHex(0xff0044);
    } else {
      this.muzzleFlashLight.color.setHex(0xffaa00);
      (this.muzzleFlashMesh.material as THREE.MeshBasicMaterial).color.setHex(0xffaa00);
    }
  }

  public canFire(): boolean {
    const now = performance.now() / 1000;
    const config = WEAPON_REGISTRY[this.activeWeaponType];
    const rate = config.fireRate * this.chipFireRate;
    return now - this.lastFireTime >= 1.0 / rate && !this.isSwitching && !this.chargeActive;
  }

  /* ------------------------- PULSE CHARGE (RMB hold) ------------------------- */

  /** Called on right-mouse DOWN. Quick taps fall through to legacy alt-fire. */
  public beginCharge(): void {
    if (this.chargeActive) return;
    this.chargeActive = true;
    this.autoReleased = false;
    this.chargeStartTime = performance.now() / 1000;
  }

  /** Current charge 0..1 (chip-accelerated). */
  public getChargeLevel(): number {
    if (!this.chargeActive) return 0;
    const held = (performance.now() / 1000) - this.chargeStartTime;
    return Math.min(1, (held * this.chipChargeSpeed) / WeaponSystem.CHARGE_FULL_SECONDS);
  }

  public isCharging(): boolean {
    return this.chargeActive;
  }

  /** True when the hold exceeded the safety limit - fire at max charge. */
  public shouldAutoRelease(): boolean {
    if (!this.chargeActive || this.autoReleased) return false;
    const held = (performance.now() / 1000) - this.chargeStartTime;
    if (held * this.chipChargeSpeed >= WeaponSystem.CHARGE_MAX_HOLD) {
      this.autoReleased = true;
      return true;
    }
    return false;
  }

  /**
   * Called on right-mouse UP. Returns the resolved outcome:
   *  - tap: kind = 'ALT_FIRE' (legacy alt-fire behavior)
   *  - hold: kind = 'CHARGED', multiplier = 1 + 12 * charge (=> x13 at full)
   */
  public endCharge(): { kind: 'ALT_FIRE' | 'CHARGED'; multiplier: number } {
    if (!this.chargeActive) return { kind: 'ALT_FIRE', multiplier: 1 };
    const held = (performance.now() / 1000) - this.chargeStartTime;
    this.chargeActive = false;
    if (held <= WeaponSystem.TAP_SECONDS) {
      return { kind: 'ALT_FIRE', multiplier: 1 };
    }
    const charge = Math.min(1, (held * this.chipChargeSpeed) / WeaponSystem.CHARGE_FULL_SECONDS);
    return { kind: 'CHARGED', multiplier: 1 + 12 * charge };
  }

  /** BUGFIX: enforced per-weapon alt-fire cooldown (see WEAPON_REGISTRY.altFireCooldown). */
  public canAltFire(): boolean {
    const now = performance.now() / 1000;
    const config = WEAPON_REGISTRY[this.activeWeaponType];
    return now - this.lastAltFireTime >= config.altFireCooldown && !this.isSwitching;
  }

  /** Effective spread after chips (crate loot). */
  public getEffectiveSpread(base: number): number {
    return base * this.chipSpread;
  }

  /** Full reset used when restarting the game from the Game Over screen. */
  public reset() {
    this.activeWeaponType = WeaponType.PIERCER_REVOLVER;
    this.chargeActive = false;
    this.autoReleased = false;
    this.chargeStartTime = -1;
    this.chipFireRate = 1.0;
    this.chipChargeSpeed = 1.0;
    this.chipSpread = 1.0;
    this.isSwitching = false;
    this.switchTimer = 0;
    this.lastFireTime = 0;
    this.lastAltFireTime = -999;
    this.recoilZ = 0;
    this.recoilPitch = 0;
    this.restPos.set(0.38, -0.32, -0.65);
    this.currentPos.copy(this.restPos);
    this.weaponGroup.position.copy(this.restPos);
    this.updateActiveWeaponMesh();
  }

  public triggerShootRecoil(isAltFire = false) {
    this.lastFireTime = performance.now() / 1000;
    if (isAltFire) {
      this.lastAltFireTime = this.lastFireTime;
    }

    // Apply Procedural Recoil Punch
    if (this.activeWeaponType === WeaponType.CORE_SHOTGUN) {
      this.recoilZ = 0.22;
      this.recoilPitch = 0.25;
      AudioEngine.playShotgunBlast();
    } else if (this.activeWeaponType === WeaponType.PIERCER_REVOLVER) {
      this.recoilZ = isAltFire ? 0.28 : 0.12;
      this.recoilPitch = isAltFire ? 0.35 : 0.16;
      AudioEngine.playRevolverShot(isAltFire);
    } else {
      // NAILGUN
      this.recoilZ = 0.05;
      this.recoilPitch = 0.04;
      AudioEngine.playNailgunShot();
    }

    // Trigger Muzzle Flash
    this.muzzleTimer = 0.06;
    this.muzzleFlashLight.intensity = 6;
    (this.muzzleFlashMesh.material as THREE.MeshBasicMaterial).opacity = 0.9;
    this.muzzleFlashMesh.rotation.z = Math.random() * Math.PI * 2;
  }

  // --- Update Procedural Sway, Bobbing & Weapon Physics ---
  public update(
    dt: number,
    mouseDeltaX: number,
    mouseDeltaY: number,
    isMoving: boolean,
    isSliding: boolean,
    speedRatio: number
  ) {
    // 0. PULSE CHARGE visuals: gun spins up & vibrates while charging
    if (this.chargeActive) {
      const lvl = this.getChargeLevel();
      this.weaponGroup.rotation.z += dt * (4 + lvl * 26);
      this.currentPos.x += Math.sin(performance.now() * 0.09) * 0.004 * lvl;
    }

    // 1. Weapon Switch Animation
    if (this.isSwitching) {
      this.switchTimer += dt * 6;
      if (this.switchTimer < 1.0) {
        // Drop down
        this.restPos.y = -0.32 - Math.sin(this.switchTimer * Math.PI * 0.5) * 0.4;
      } else {
        this.updateActiveWeaponMesh();
        // Rise up
        this.restPos.y = -0.32 - Math.cos((this.switchTimer - 1.0) * Math.PI * 0.5) * 0.4;
        if (this.switchTimer >= 2.0) {
          this.isSwitching = false;
          this.restPos.y = -0.32;
        }
      }
    }

    // 2. Procedural Mouse Sway (Lagging behind rotation)
    const swayTargetX = THREE.MathUtils.clamp(-mouseDeltaX * 0.0008, -0.06, 0.06);
    const swayTargetY = THREE.MathUtils.clamp(mouseDeltaY * 0.0008, -0.05, 0.05);

    this.swayVelocity.x = THREE.MathUtils.lerp(this.swayVelocity.x, swayTargetX, dt * 15);
    this.swayVelocity.y = THREE.MathUtils.lerp(this.swayVelocity.y, swayTargetY, dt * 15);

    // 3. Procedural Movement Bobbing (Sinusoidal Lissajous pattern)
    let bobX = 0;
    let bobY = 0;
    if (isMoving) {
      const bobFreq = isSliding ? 14 : 9 * speedRatio;
      this.bobTimer += dt * bobFreq;
      bobX = Math.cos(this.bobTimer * 0.5) * 0.02 * speedRatio;
      bobY = Math.abs(Math.sin(this.bobTimer)) * 0.025 * speedRatio;
    } else {
      // Gentle breathing idle sway
      this.bobTimer += dt * 1.5;
      bobY = Math.sin(this.bobTimer) * 0.004;
    }

    // 4. Spring Back Recoil
    this.recoilZ = THREE.MathUtils.lerp(this.recoilZ, 0, dt * 18);
    this.recoilPitch = THREE.MathUtils.lerp(this.recoilPitch, 0, dt * 16);

    // 5. Final Position & Rotation Blend
    this.currentPos.x = this.restPos.x + this.swayVelocity.x + bobX;
    this.currentPos.y = this.restPos.y + this.swayVelocity.y + bobY;
    this.currentPos.z = this.restPos.z + this.recoilZ;

    this.weaponGroup.position.copy(this.currentPos);

    this.currentRot.set(
      this.recoilPitch - this.swayVelocity.y * 2,
      -this.swayVelocity.x * 2.5,
      -this.swayVelocity.x * 3 + (isSliding ? -0.15 : 0)
    );
    this.weaponGroup.rotation.copy(this.currentRot);

    // 6. Muzzle Flash Decay
    if (this.muzzleTimer > 0) {
      this.muzzleTimer -= dt;
      if (this.muzzleTimer <= 0) {
        this.muzzleFlashLight.intensity = 0;
        (this.muzzleFlashMesh.material as THREE.MeshBasicMaterial).opacity = 0;
      }
    }
  }
}
