/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ULTRAKINETIC High-Velocity FPS Player Controller
 * Features: High-speed Dash, Power Slide, Bunny-hopping, Air Strafe, Blood Healing & Hitstop
 */

import * as THREE from 'three';
import { BoundingBox, InputSettings, StyleRank, WeaponType } from './Types';
import { WeaponSystem } from './WeaponSystem';
import { JumpPad } from './ProceduralArena';
import { AudioEngine } from './AudioEngine';

export class PlayerController {
  public camera: THREE.PerspectiveCamera;
  public weaponSystem: WeaponSystem;
  
  // Position & Velocity
  public position = new THREE.Vector3(0, 1.8, 0);
  public velocity = new THREE.Vector3(0, 0, 0);
  public isGrounded = false;
  public isSliding = false;
  public isDashing = false;

  // Stats
  public health = 100;
  public maxHealth = 100;
  public absorbShield = 0; // overshield pool (crate loot) consumed before HP
  public stamina = 300; // 3 Dash bars (100 per dash)
  public maxStamina = 300;
  public score = 0;
  public stylePoints = 0;
  public currentStyleRank: StyleRank = StyleRank.DESTRUCTIVE;
  public kills = 0;
  public headshots = 0;

  // Movement physics constants
  private moveSpeed = 16.0;
  private sprintSpeed = 24.0;
  private slideSpeed = 28.0;
  private jumpForce = 13.0;
  private gravity = 32.0;
  private groundFriction = 8.0;
  private airFriction = 0.8;
  private dashSpeed = 42.0;
  private dashDuration = 0.18;
  private dashTimer = 0;
  private dashCooldown = 0.25;
  private dashCooldownTimer = 0;
  private doubleJumpAvailable = true;
  private jumpPadCooldown = 0; // BUGFIX: prevents jump pads re-triggering (audio spam) for a short window

  // Camera & Look
  private pitch = 0;
  private yaw = 0;
  public mouseDeltaX = 0;
  public mouseDeltaY = 0;
  public inputSettings: InputSettings = { mouseSensitivity: 1.0, invertY: false };
  // BUGFIX: base FOV is now driven by the user's Video Settings instead of a hardcoded 85.
  public baseFov = 88;

  // Screen shake & Hitstop
  private screenShakeIntensity = 0;
  private hitstopTimer = 0;

  // Key state map
  private keys: Record<string, boolean> = {};

  // Blood heal flash callback
  public onBloodHeal: (() => void) | null = null;
  public onTakeDamage: ((hp: number) => void) | null = null;

  constructor(camera: THREE.PerspectiveCamera) {
    this.camera = camera;
    this.weaponSystem = new WeaponSystem();
    this.camera.add(this.weaponSystem.weaponGroup);
  }

  public setPosition(pos: THREE.Vector3) {
    this.position.copy(pos);
    this.velocity.set(0, 0, 0);
    this.camera.position.copy(pos);
  }

  public handleKeyDown(code: string) {
    this.keys[code] = true;

    // Dash (Shift or Right Click)
    if ((code === 'ShiftLeft' || code === 'ShiftRight') && this.canDash()) {
      this.triggerDash();
    }

    // Jump
    if (code === 'Space') {
      this.triggerJump();
    }

    // Weapon switching (1, 2, 3)
    if (code === 'Digit1') {
      this.weaponSystem.switchWeapon(WeaponType.PIERCER_REVOLVER);
    } else if (code === 'Digit2') {
      this.weaponSystem.switchWeapon(WeaponType.CORE_SHOTGUN);
    } else if (code === 'Digit3') {
      this.weaponSystem.switchWeapon(WeaponType.NAILGUN);
    } else if (code === 'KeyQ') {
      // Quick toggle between weapons
      const nextType =
        this.weaponSystem.activeWeaponType === WeaponType.PIERCER_REVOLVER
          ? WeaponType.CORE_SHOTGUN
          : this.weaponSystem.activeWeaponType === WeaponType.CORE_SHOTGUN
          ? WeaponType.NAILGUN
          : WeaponType.PIERCER_REVOLVER;
      this.weaponSystem.switchWeapon(nextType);
    }
  }

  public handleKeyUp(code: string) {
    this.keys[code] = false;
  }

  /** BUGFIX: called when the window loses focus so movement keys never get "stuck". */
  public clearAllKeys() {
    this.keys = {};
  }

  public handleMouseMove(movementX: number, movementY: number) {
    const sens = this.inputSettings.mouseSensitivity * 0.0022;
    this.mouseDeltaX = movementX;
    this.mouseDeltaY = movementY;

    this.yaw -= movementX * sens;
    const invertMult = this.inputSettings.invertY ? -1 : 1;
    this.pitch -= movementY * sens * invertMult;
    this.pitch = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, this.pitch));
  }

  public canDash(): boolean {
    return this.stamina >= 100 && this.dashCooldownTimer <= 0 && !this.isDashing;
  }

  public dashCount = 0; // brain instrumentation

  public triggerDash() {
    this.dashCount++;
    this.isDashing = true;
    this.dashTimer = this.dashDuration;
    this.dashCooldownTimer = this.dashCooldown;
    this.stamina -= 100;
    this.addScreenShake(0.3);

    // Compute dash direction from keys or forward
    const moveDir = this.getInputDirection();
    if (moveDir.lengthSq() < 0.01) {
      // Dash forward if no key is pressed
      this.camera.getWorldDirection(moveDir);
      moveDir.setY(0).normalize();
    }

    this.velocity.x = moveDir.x * this.dashSpeed;
    this.velocity.z = moveDir.z * this.dashSpeed;
    this.velocity.y = Math.max(0, this.velocity.y); // preserve or boost air height

    AudioEngine.playDash();
  }

  private triggerJump() {
    if (this.isGrounded) {
      this.velocity.y = this.jumpForce;
      this.isGrounded = false;
      this.doubleJumpAvailable = true;
      AudioEngine.playJump();
      this.addScreenShake(0.15);
    } else if (this.doubleJumpAvailable) {
      this.velocity.y = this.jumpForce * 0.95;
      this.doubleJumpAvailable = false;
      AudioEngine.playJump();
      this.addScreenShake(0.2);
    }
  }

  public addScreenShake(amount: number) {
    this.screenShakeIntensity = Math.min(1.0, this.screenShakeIntensity + amount);
  }

  public triggerHitstop(duration = 0.04) {
    this.hitstopTimer = duration;
  }

  public absorbBlood(healAmount = 30) {
    const oldHp = this.health;
    this.health = Math.min(this.maxHealth, this.health + healAmount);
    if (this.health > oldHp) {
      AudioEngine.playBloodHeal();
      if (this.onBloodHeal) this.onBloodHeal();
    }
  }

  public takeDamage(dmg: number) {
    if (this.isDashing) return; // Invulnerability frames during dash!

    // Overshield soaks damage first
    let remaining = dmg;
    if (this.absorbShield > 0) {
      const soaked = Math.min(this.absorbShield, remaining);
      this.absorbShield -= soaked;
      remaining -= soaked;
    }
    if (remaining > 0) {
      this.health = Math.max(0, this.health - remaining);
    }
    this.addScreenShake(0.5);
    if (this.onTakeDamage) this.onTakeDamage(this.health);
  }

  // --- Main Update Loop ---
  public update(dt: number, colliders: BoundingBox[], jumpPads: JumpPad[], hasGroundPlane = true) {
    // Hitstop kinetic freeze-frame
    if (this.hitstopTimer > 0) {
      this.hitstopTimer -= dt;
      return;
    }

    // Stamina regeneration (100 stamina per 1.2s)
    if (this.stamina < this.maxStamina) {
      this.stamina = Math.min(this.maxStamina, this.stamina + dt * 85);
    }
    if (this.dashCooldownTimer > 0) {
      this.dashCooldownTimer -= dt;
    }

    // Dash update
    if (this.isDashing) {
      this.dashTimer -= dt;
      if (this.dashTimer <= 0) {
        this.isDashing = false;
        // Keep smooth momentum
        this.velocity.multiplyScalar(0.65);
      }
    }

    // Slide state (Ctrl or C while moving)
    const wantsSlide = this.keys['KeyC'] || this.keys['ControlLeft'] || this.keys['ControlRight'];
    const isMovingHoriz = Math.hypot(this.velocity.x, this.velocity.z) > 4.0;
    this.isSliding = wantsSlide && this.isGrounded && isMovingHoriz;

    // Movement Input Calculation
    const inputDir = this.getInputDirection();
    const isMoving = inputDir.lengthSq() > 0.01;

    if (!this.isDashing) {
      // PULSE CHARGE trade-off: charging slows movement by 15%
      const chargeSlow = this.weaponSystem.isCharging() ? 0.85 : 1.0;
      const currentSpeed = (this.isSliding ? this.slideSpeed : this.moveSpeed) * chargeSlow;

      if (this.isGrounded) {
        if (isMoving) {
          this.velocity.x = inputDir.x * currentSpeed;
          this.velocity.z = inputDir.z * currentSpeed;
        } else {
          // Ground friction
          const friction = this.isSliding ? 1.5 : this.groundFriction;
          this.velocity.x = THREE.MathUtils.damp(this.velocity.x, 0, friction, dt);
          this.velocity.z = THREE.MathUtils.damp(this.velocity.z, 0, friction, dt);
        }
      } else {
        // High Air Strafe Control (ULTRAKILL Style)
        if (isMoving) {
          const accel = 35.0;
          this.velocity.x += inputDir.x * accel * dt;
          this.velocity.z += inputDir.z * accel * dt;
          const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
          const maxAirSpeed = this.moveSpeed * 1.3;
          if (horizSpeed > maxAirSpeed) {
            this.velocity.x = (this.velocity.x / horizSpeed) * maxAirSpeed;
            this.velocity.z = (this.velocity.z / horizSpeed) * maxAirSpeed;
          }
        }
        this.velocity.x = THREE.MathUtils.damp(this.velocity.x, 0, this.airFriction, dt);
        this.velocity.z = THREE.MathUtils.damp(this.velocity.z, 0, this.airFriction, dt);
      }

      // Gravity
      this.velocity.y -= this.gravity * dt;
    }

    // Jump Pad Collision & Velocity Impulse
    if (this.jumpPadCooldown > 0) {
      this.jumpPadCooldown -= dt;
    }
    for (const pad of jumpPads) {
      const d = Math.hypot(this.position.x - pad.position.x, this.position.z - pad.position.z);
      if (d < 1.8 && Math.abs(this.position.y - pad.position.y) < 1.5) {
        // BUGFIX: only trigger once per landing; previously this fired several
        // frames in a row while inside the trigger volume, stacking audio plays.
        if (this.velocity.y <= pad.power && this.jumpPadCooldown <= 0) {
          this.velocity.y = pad.power;
          this.isGrounded = false;
          this.doubleJumpAvailable = true;
          this.jumpPadCooldown = 0.6;
          this.addScreenShake(0.35);
          AudioEngine.playJump();
        }
      }
    }

    // Resolve Player Collision with Static AABB Geometry
    this.resolveCollisions(dt, colliders, hasGroundPlane);

    // Camera Orientation
    const shakeOffsetX = (Math.random() - 0.5) * this.screenShakeIntensity * 0.08;
    const shakeOffsetY = (Math.random() - 0.5) * this.screenShakeIntensity * 0.08;
    this.screenShakeIntensity = THREE.MathUtils.lerp(this.screenShakeIntensity, 0, dt * 10);

    const camTargetY = this.position.y + (this.isSliding ? 0.9 : 1.7) + shakeOffsetY;
    this.camera.position.set(this.position.x + shakeOffsetX, camTargetY, this.position.z);

    this.camera.rotation.set(0, 0, 0, 'YXZ');
    this.camera.rotation.y = this.yaw;
    this.camera.rotation.x = this.pitch;

    // Camera dynamic FOV punch (Higher FOV when dashing or sliding)
    // BUGFIX: respects the user-configured base FOV from Video Settings.
    const targetFov = this.isDashing
      ? this.baseFov + 14
      : this.isSliding
      ? this.baseFov + 8
      : this.baseFov;
    this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, dt * 12);
    this.camera.updateProjectionMatrix();

    // Update Floating Weapon System
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    const speedRatio = Math.min(1.5, horizSpeed / this.moveSpeed);
    this.weaponSystem.update(
      dt,
      this.mouseDeltaX,
      this.mouseDeltaY,
      isMoving,
      this.isSliding,
      speedRatio
    );

    // Reset mouse deltas each frame
    this.mouseDeltaX = 0;
    this.mouseDeltaY = 0;
  }

  private getInputDirection(): THREE.Vector3 {
    const move = new THREE.Vector3();
    if (this.keys['KeyW'] || this.keys['ArrowUp']) move.z -= 1;
    if (this.keys['KeyS'] || this.keys['ArrowDown']) move.z += 1;
    if (this.keys['KeyA'] || this.keys['ArrowLeft']) move.x -= 1;
    if (this.keys['KeyD'] || this.keys['ArrowRight']) move.x += 1;

    if (move.lengthSq() > 0.01) {
      move.normalize();
      // BUGFIX (inverted controls): three.js camera forward at rotation.y = yaw
      // is f = (-sin yaw, -cos yaw) and right is r = (cos yaw, -sin yaw).
      // The old code used (x·cos − z·sin, x·sin + z·cos), which mirrors the
      // basis across the facing axis — W/S fully inverted once the player
      // turned to face ±X. Correct mixing (world dir = r·x + f·(−z)):
      //   dirX =  x·cos + z·sin
      //   dirZ = −x·sin + z·cos
      const rotY = this.yaw;
      const cos = Math.cos(rotY);
      const sin = Math.sin(rotY);
      return new THREE.Vector3(
        move.x * cos + move.z * sin,
        0,
        -move.x * sin + move.z * cos
      );
    }
    return move;
  }

  // --- Strict AABB Static Collisions without Clipping ---
  private resolveCollisions(dt: number, colliders: BoundingBox[], hasGroundPlane: boolean) {
    // BUGFIX (v1): anti-tunneling substeps. At dash speed (42 u/s) a single
    // 50ms frame moves the player ~2.1m - more than a wall's thickness.
    const maxDisp = Math.max(
      Math.abs(this.velocity.x),
      Math.abs(this.velocity.y),
      Math.abs(this.velocity.z)
    ) * dt;
    const steps = Math.max(1, Math.min(8, Math.ceil(maxDisp / 0.4)));
    const subDt = dt / steps;

    for (let step = 0; step < steps; step++) {
      this.resolveCollisionsSubstep(subDt, colliders, hasGroundPlane);
    }
  }

  private resolveCollisionsSubstep(dt: number, colliders: BoundingBox[], hasGroundPlane: boolean) {
    const playerRadius = 0.5;
    const playerHeight = this.isSliding ? 1.0 : 1.8;

    // 1. Move X (with stair step-up for low ledges)
    this.position.x += this.velocity.x * dt;
    for (const col of colliders) {
      if (
        this.position.y < col.maxY - 0.01 &&
        this.position.y + playerHeight > col.minY &&
        this.position.z + playerRadius > col.minZ &&
        this.position.z - playerRadius < col.maxZ
      ) {
        if (this.velocity.x > 0 && this.position.x + playerRadius > col.minX && this.position.x < col.minX) {
          if (this.tryStepUp(col)) continue;
          this.position.x = col.minX - playerRadius;
          this.velocity.x = 0;
        } else if (this.velocity.x < 0 && this.position.x - playerRadius < col.maxX && this.position.x > col.maxX) {
          if (this.tryStepUp(col)) continue;
          this.position.x = col.maxX + playerRadius;
          this.velocity.x = 0;
        }
      }
    }

    // 2. Move Z (with stair step-up)
    this.position.z += this.velocity.z * dt;
    for (const col of colliders) {
      if (
        this.position.y < col.maxY - 0.01 &&
        this.position.y + playerHeight > col.minY &&
        this.position.x + playerRadius > col.minX &&
        this.position.x - playerRadius < col.maxX
      ) {
        if (this.velocity.z > 0 && this.position.z + playerRadius > col.minZ && this.position.z < col.minZ) {
          if (this.tryStepUp(col)) continue;
          this.position.z = col.minZ - playerRadius;
          this.velocity.z = 0;
        } else if (this.velocity.z < 0 && this.position.z - playerRadius < col.maxZ && this.position.z > col.maxZ) {
          if (this.tryStepUp(col)) continue;
          this.position.z = col.maxZ + playerRadius;
          this.velocity.z = 0;
        }
      }
    }

    // 3. Move Y & Floor Check
    this.position.y += this.velocity.y * dt;
    this.isGrounded = false;

    // Ground floor only exists on ground-plane arenas. On floating-island
    // maps there is nothing below the islands - you fall into the void.
    if (hasGroundPlane && this.position.y <= 0) {
      this.position.y = 0;
      this.velocity.y = 0;
      this.isGrounded = true;
      this.doubleJumpAvailable = true;
    }

    // Check elevated platform colliders
    for (const col of colliders) {
      if (
        this.position.x + playerRadius > col.minX &&
        this.position.x - playerRadius < col.maxX &&
        this.position.z + playerRadius > col.minZ &&
        this.position.z - playerRadius < col.maxZ
      ) {
        // Landing on top of platform
        if (this.velocity.y <= 0 && this.position.y >= col.maxY - 0.4 && this.position.y <= col.maxY + 0.5) {
          this.position.y = col.maxY;
          this.velocity.y = 0;
          this.isGrounded = true;
          this.doubleJumpAvailable = true;
        }
        // Hitting head on bottom of platform
        else if (this.velocity.y > 0 && this.position.y + playerHeight >= col.minY && this.position.y < col.minY) {
          this.position.y = col.minY - playerHeight;
          this.velocity.y = 0;
        }
      }
    }
  }

  /**
   * Stair step-up: if the obstruction is a low ledge (<= 0.55m above the
   * feet) and we're not launching upward, climb onto it instead of blocking.
   * This makes every stepped staircase in the generated arenas walkable.
   */
  private tryStepUp(col: BoundingBox): boolean {
    const stepHeight = col.maxY - this.position.y;
    if (stepHeight > 0 && stepHeight <= 0.55 && this.velocity.y <= 0.1) {
      this.position.y = col.maxY + 0.001;
      this.isGrounded = true;
      this.doubleJumpAvailable = true;
      return true;
    }
    return false;
  }
}
