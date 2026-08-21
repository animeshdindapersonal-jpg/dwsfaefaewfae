/**
 * ULTRAKINETIC - End-to-End test suite (Playwright / Chromium, production build).
 *
 * Covers the full loop: menu -> arena config -> gameplay -> combat -> wave
 * transition -> death -> retry -> menu, plus every bugfix regression:
 *   1.  Zero console errors / unhandled rejections for the entire session.
 *   2.  Arena setup sliders/inputs drive the live GameConfig.
 *   3.  Arena generates with colliders + walkable nodes + baked navmesh.
 *   4.  Monsters spawn ground-clamped after the 0.5s glitch flash.
 *   5.  Melee hits exactly once per swing (old instant-death bug).
 *   6.  Alt-fire kills award score & close-range blood-heal.
 *   7.  Shots are blocked by arena geometry (no wallbang).
 *   8.  Projectiles die on walls instead of flying through them.
 *   9.  Wave transition leaves NO ghost monsters visible (old pool bug),
 *       regenerates the arena, re-bakes the navmesh and disposes GPU data.
 *   10. Player cannot tunnel through walls even at dash speed.
 *   11. Alt-fire respects its cooldown (old infinite spam bug).
 *   12. Game over releases pointer lock; retry works; menu return cleans up.
 *   13. Headless performance smoke (rAF cadence stays fluid).
 */

import { test, expect, Page } from '@playwright/test';

type ConsoleProblems = string[];

async function attachConsoleGuard(page: Page): Promise<ConsoleProblems> {
  const problems: ConsoleProblems = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.push(`[console.error] ${msg.text()}`);
  });
  page.on('pageerror', (err) => problems.push(`[pageerror] ${err.message}`));
  return problems;
}

async function expectNoConsoleProblems(problems: ConsoleProblems) {
  expect(problems, `Console errors detected:\n${problems.join('\n')}`).toEqual([]);
}

/** Starts a run through the real UI (menu button click) and waits for gameplay. */
async function startGameViaUI(page: Page) {
  await page.goto('./');
  await page.click('#btn-start-game');
  // 600ms glitch transition, then the canvas mounts
  await page.waitForFunction(
    () => !!(window as any).__ULTRAKINETIC__,
    undefined,
    { timeout: 20_000 }
  );
  await page.waitForFunction(() => {
    const d = (window as any).__ULTRAKINETIC__;
    return d && d.state === 'PLAYING' && d.currentArena !== null;
  }, undefined, { timeout: 20_000 });
}

async function waitForMonsters(page: Page) {
  // NOTE: generous timeout - headless Chromium renders with SwiftShader (CPU
  // rasterizer), so the sim advances at a fraction of real time. On a real
  // GPU-backed browser this resolves in ~2 seconds.
  await page.waitForFunction(() => {
    const d = (window as any).__ULTRAKINETIC__;
    return d.monsterPool.getActiveCount() > 0;
  }, undefined, { timeout: 90_000 });
}

// ---------------------------------------------------------------- Menu suite

test.describe('Main Menu', () => {
  test('renders stylized menu with all primary actions & zero errors', async ({ page }) => {
    const problems = await attachConsoleGuard(page);
    await page.goto('./');

    await expect(page.locator('#btn-start-game')).toBeVisible();
    await expect(page.locator('#btn-arena-setup')).toBeVisible();
    await expect(page.locator('#btn-options')).toBeVisible();
    await expect(page.locator('#btn-guide')).toBeVisible();
    await expect(page.locator('#btn-exit')).toBeVisible(); // EXIT was missing (spec)
    await expect(page.getByText('ULTRAKINETIC').first()).toBeVisible();

    // Options sub-tabs all render
    await page.click('#btn-options');
    await expect(page.getByText('SYSTEM SETTINGS')).toBeVisible();
    await page.getByRole('button', { name: 'AUDIO', exact: true }).click();
    await expect(page.getByText('Master Volume')).toBeVisible();
    await page.getByRole('button', { name: 'VIDEO', exact: true }).click();
    await expect(page.getByText('Field of View (FOV)')).toBeVisible();
    await page.getByRole('button', { name: 'INPUT', exact: true }).click();
    await expect(page.getByText('Mouse Look Sensitivity')).toBeVisible();

    // Back to main, then EXIT shows the shutdown screen (window.close is
    // blocked in headless, so the graceful fallback must appear)
    await page.getByRole('button', { name: /BACK TO MENU/ }).click();
    await page.click('#btn-exit');
    await expect(page.getByText('SYSTEM TERMINATED')).toBeVisible();
    await page.getByRole('button', { name: /REBOOT TERMINAL/ }).click();
    await expect(page.locator('#btn-start-game')).toBeVisible();

    await expectNoConsoleProblems(problems);
  });

  test('arena setup controls drive GameConfig values', async ({ page }) => {
    const problems = await attachConsoleGuard(page);
    await page.goto('./');
    await page.click('#btn-arena-setup');

    // Number inputs clamp & update the shown config
    await page.fill('#wave-duration-input', '1');
    await expect(page.getByText('1.0 MIN')).toBeVisible();
    await page.fill('#initial-monsters-input', '8');
    await expect(page.getByText('8 SPAWNS')).toBeVisible();

    // Sliders move values too
    await page.locator('#wave-duration-slider').fill('2.5');
    await expect(page.getByText('2.5 MIN')).toBeVisible();
    await page.locator('#initial-monsters-slider').fill('20');
    await expect(page.getByText('20 SPAWNS')).toBeVisible();

    // Difficulty & biome selectors are clickable
    await page.getByRole('button', { name: 'VIOLENT', exact: true }).click();
    await page.getByRole('button', { name: 'NEON MATRIX' }).click();

    // Config flows into gameplay when deploying
    await page.fill('#initial-monsters-input', '6');
    await page.getByRole('button', { name: /APPLY & DEPLOY/ }).click();
    await page.waitForFunction(() => !!(window as any).__ULTRAKINETIC__);
    const d = await page.evaluate(() => (window as any).__ULTRAKINETIC__);
    expect(d.config.initialMonstersCount).toBe(6);
    expect(d.config.difficulty).toBe('VIOLENT');
    expect(d.config.arenaBiome).toBe('NEON_MATRIX');

    await expectNoConsoleProblems(problems);
  });
});

// ------------------------------------------------------------- Gameplay suite

test.describe('Gameplay loop', () => {
  test('arena generates with baked colliders, navmesh and safe player spawn', async ({ page }) => {
    const problems = await attachConsoleGuard(page);
    await startGameViaUI(page);

    const info = await page.evaluate(() => {
      const d = (window as any).__ULTRAKINETIC__;
      return {
        colliderCount: d.currentArena.colliders.length,
        walkableCount: d.currentArena.walkableNodes.length,
        navNodeCount: d.navMesh.grid.size,
        playerSpawn: d.player.position.toArray(),
        state: d.state,
      };
    });

    expect(info.state).toBe('PLAYING');
    expect(info.colliderCount).toBeGreaterThan(10);
    expect(info.walkableCount).toBeGreaterThan(20);
    expect(info.navNodeCount).toBeGreaterThan(300);
    // Player spawns inside the arena bounds, above the floor
    expect(info.playerSpawn[0]).toBeGreaterThan(-28);
    expect(info.playerSpawn[0]).toBeLessThan(28);
    expect(info.playerSpawn[2]).toBeGreaterThan(-28);
    expect(info.playerSpawn[2]).toBeLessThan(28);
    expect(info.playerSpawn[1]).toBeGreaterThan(0);

    await expectNoConsoleProblems(problems);
  });

  test('monsters spawn ground-clamped after the 0.5s glitch flash', async ({ page }) => {
    const problems = await attachConsoleGuard(page);
    await startGameViaUI(page);
    await waitForMonsters(page);

    const spawnInfo = await page.evaluate(() => {
      const d = (window as any).__ULTRAKINETIC__;
      return d.monsterPool.getActive().map((m: any) => ({
        y: m.position.y,
        visible: m.group.visible,
        state: m.state,
        isActive: m.isActive,
        type: m.type,
      }));
    });

    expect(spawnInfo.length).toBeGreaterThan(0);
    for (const m of spawnInfo) {
      expect(m.visible).toBe(true);
      expect(m.isActive).toBe(true);
      expect(m.state).not.toBe('IDLE'); // spawns hot (CHASE per FSM design)
      // Ground-clamped: never floating on elevated nodes (old bug)
      expect(m.y).toBeLessThanOrEqual(0.05);
      expect(m.y).toBeGreaterThanOrEqual(0);
    }

    await expectNoConsoleProblems(problems);
  });

  test('REGRESSION: melee swing deals exactly one hit (no instant death)', async ({ page }) => {
    const problems = await attachConsoleGuard(page);
    await startGameViaUI(page);
    await waitForMonsters(page);

    const result = await page.evaluate(() => {
      const d = (window as any).__ULTRAKINETIC__;
      const hpBefore = d.player.health;
      const m = d.monsterPool.getActive().find((mm: any) => mm.type === 'SWARMER');
      if (!m) return { skipped: true as const, delta: 0, dmg: 0, alive: true };

      // Simulate one full SWARMER strike WINDOW (15 frames) with the player
      // standing adjacent - the old code hit on EVERY frame of this window.
      m.position.set(d.player.position.x + 2.0, 0.02, d.player.position.z);
      d.player.position.y = 0.02;
      m.state = 'ATTACK';
      m.attackWindupTimer = 0.4; // past windup, inside strike window
      m.attackTimer = 10; // cooldown ready
      m.attackHasHit = false;

      const dt = 1 / 60;
      for (let i = 0; i < 15; i++) {
        m.update(dt, d.player.position, d.navMesh, d.currentArena.colliders, [m]);
        if (d.state !== 'PLAYING') break;
      }
      return {
        skipped: false as const,
        delta: hpBefore - d.player.health,
        dmg: m.attackDamage,
        alive: d.player.health > 0,
      };
    });
    expect(result.skipped).toBeFalsy();

    if (!result.skipped) {
      // Exactly ONE swing's damage - previously ~15 hits/frame killed instantly.
      expect(result.delta).toBe(result.dmg);
      expect(result.alive).toBe(true);
    }

    await expectNoConsoleProblems(problems);
  });

  test('REGRESSION: wave transition leaves zero ghosts, re-bakes navmesh, disposes arena', async ({ page }) => {
    const problems = await attachConsoleGuard(page);
    await startGameViaUI(page);
    await waitForMonsters(page);

    const transition = await page.evaluate(() => {
      const d = (window as any).__ULTRAKINETIC__;
      const wave1Arena = d.currentArena;
      const monstersBefore = d.monsterPool.getActive().slice();
      const glitchesBefore = d.glitchPool.getActive().slice();
      const navSize1 = d.navMesh.grid.size;
      d.waveTimeRemaining = 0.01; // force the timer-completion path

      for (let i = 0; i < 120 && d.currentWave !== 2; i++) {
        d.update(1 / 60);
      }

      return {
        wave: d.currentWave,
        arenaChanged: d.currentArena !== wave1Arena,
        navSize1,
        navSize2: d.navMesh.grid.size,
        activeMonsters: d.monsterPool.getActive().length,
        anyReleasedMonsterVisible: monstersBefore.some((m: any) => m.group.visible),
        anyReleasedGlitchVisible: glitchesBefore.some((g: any) => g.group.visible),
        totalMonstersWave2: d.totalMonstersThisWave,
        oldArenaChildren: wave1Arena.rootGroup.children.length,
      };
    });

    expect(transition.wave).toBe(2);
    expect(transition.arenaChanged).toBe(true); // arena regenerated
    expect(transition.navSize2).toBeGreaterThan(300); // navmesh re-baked
    expect(transition.navSize1).toBeGreaterThan(300);
    expect(transition.activeMonsters).toBe(0); // pool cleared
    // THE ghost-monster bug: released entities must be invisible
    expect(transition.anyReleasedMonsterVisible).toBe(false);
    expect(transition.anyReleasedGlitchVisible).toBe(false);
    // Scaled quota for wave 2
    expect(transition.totalMonstersWave2).toBeGreaterThanOrEqual(5);
    // Old arena root was emptied by disposeArena (no orphan render tree)
    expect(transition.oldArenaChildren).toBe(0);

    await expectNoConsoleProblems(problems);
  });

  test('combat: alt-fire kill awards score, quota decrement and blood-heal', async ({ page }) => {
    const problems = await attachConsoleGuard(page);
    await startGameViaUI(page);
    await waitForMonsters(page);

    const result = await page.evaluate(() => {
      const d = (window as any).__ULTRAKINETIC__;
      const m = d.monsterPool.getActive()[0];
      const killsBefore = d.player.kills;

      // Deterministic firing lane: the corridor around the player spawn
      // (0, ~, 20) is a guaranteed keep-clear zone (no pillars/pads/centerpiece
      // in any of the 4 arena archetypes). Park the target 5m north, frozen.
      m.position.set(0, 0.02, 15);
      m.group.position.set(0, 0.02, 15);
      m.group.scale.set(1, 1, 1); // finish entry-scale animation instantly
      m.group.updateMatrixWorld(true); // refresh raycast transforms (render usually does this)
      m.speed = 0; // freeze for the shot (restored by pool reset on death)
      m.state = 'CHASE';
      m.currentPath = [];

      // Camera exactly where player.update() would have placed it this frame.
      d.camera.position.set(d.player.position.x, d.player.position.y + 1.7, d.player.position.z);
      d.camera.lookAt(0, 1.0, 15); // aim at the torso
      d.player.health = 40; // leave room to observe the heal

      d.handleAltFire(); // charged revolver shot (140 dmg) - fresh cooldown
      for (let i = 0; i < 5; i++) d.update(1 / 60);

      return {
        skipped: false as const,
        killed: !m.isActive,
        killsUp: d.player.kills === killsBefore + 1,
        healed: d.player.health > 40,
        remainingDecred: d.monstersKilledThisWave >= 1,
      };
    });
    expect(result.skipped).toBeFalsy();

    if (!result.skipped) {
      expect(result.killed).toBe(true);
      expect(result.killsUp).toBe(true);
      expect(result.healed).toBe(true); // close-range blood heal (within 7m)
      expect(result.remainingDecred).toBe(true);
    }

    await expectNoConsoleProblems(problems);
  });

  test('REGRESSION: shots are blocked by arena geometry (no wallbang)', async ({ page }) => {
    const problems = await attachConsoleGuard(page);
    await startGameViaUI(page);
    await waitForMonsters(page);

    const result = await page.evaluate(() => {
      const d = (window as any).__ULTRAKINETIC__;
      const m = d.monsterPool.getActive()[0];

      // Place the monster BEHIND the north perimeter wall and shoot at it:
      // the wall (z from -29 to -27) must absorb the shot.
      m.position.set(0, 0.02, -34);
      m.group.position.set(0, 0.02, -34);
      m.group.scale.set(1, 1, 1);
      m.group.updateMatrixWorld(true); // refresh raycast transforms
      const before = m.health;

      d.camera.position.set(0, 1.7, 0);
      d.camera.lookAt(0, 1.0, -34);
      d.player.position.set(0, 0, 0);

      d.handlePrimaryFire();
      for (let i = 0; i < 3; i++) d.update(1 / 60);

      return { healthBefore: before, healthAfter: m.health };
    });

    // The wall absorbed the bullet - monster untouched (old build shot through).
    expect(result.healthAfter).toBe(result.healthBefore);

    await expectNoConsoleProblems(problems);
  });

  test('REGRESSION: projectiles die on walls instead of flying through', async ({ page }) => {
    const problems = await attachConsoleGuard(page);
    await startGameViaUI(page);

    const result = await page.evaluate(() => {
      const d = (window as any).__ULTRAKINETIC__;
      // Switch straight to the nailgun (bypass switch animation for determinism)
      d.player.weaponSystem.activeWeaponType = 'NAILGUN';
      d.camera.position.set(0, 1.7, 0);
      d.camera.lookAt(0, 1.7, -34);

      d.handlePrimaryFire();
      let stillAlive = true;
      let framesAlive = 0;
      for (let i = 0; i < 300; i++) {
        d.update(1 / 60);
        stillAlive = d.fx.projectilePool
          .getActive()
          .some((p: any) => p.isActive && p.mesh.visible);
        if (!stillAlive) break;
        framesAlive++;
      }
      // Spike speed 65 u/s, wall ~27-30m away -> dies at the wall, long before
      // its 3s (180 frame) lifetime, if wall collision works.
      return { framesAlive, stillAlive };
    });

    expect(result.stillAlive).toBe(false);
    expect(result.framesAlive).toBeLessThan(90);

    await expectNoConsoleProblems(problems);
  });

  test('REGRESSION: player cannot tunnel through walls at dash speed', async ({ page }) => {
    const problems = await attachConsoleGuard(page);
    await startGameViaUI(page);

    const result = await page.evaluate(() => {
      const d = (window as any).__ULTRAKINETIC__;
      const p = d.player;
      p.position.set(0, 0.02, 0);
      p.velocity.set(0, 0, 0);
      // Worst case: sustained max-speed diagonal dash at the clamped 50ms frame.
      const dt = 0.05;
      for (let i = 0; i < 40; i++) {
        p.velocity.set(30, 0, 30); // ~42 u/s diagonal, re-applied each frame
        p.update(dt, d.currentArena.colliders, d.currentArena.jumpPads);
      }
      return {
        x: p.position.x,
        z: p.position.z,
        inside: Math.abs(p.position.x) <= 28 && Math.abs(p.position.z) <= 28,
      };
    });

    expect(result.inside).toBe(true); // never escaped the perimeter

    await expectNoConsoleProblems(problems);
  });

  test('REGRESSION: alt-fire respects its cooldown (no infinite spam)', async ({ page }) => {
    const problems = await attachConsoleGuard(page);
    await startGameViaUI(page);

    const result = await page.evaluate(() => {
      const d = (window as any).__ULTRAKINETIC__;
      d.player.weaponSystem.reset();
      const fired: boolean[] = [];
      fired.push(d.player.weaponSystem.canAltFire()); // true: fresh
      d.handleAltFire(); // consumes cooldown
      fired.push(d.player.weaponSystem.canAltFire()); // false: on cooldown
      return fired;
    });

    expect(result[0]).toBe(true);
    expect(result[1]).toBe(false); // old build allowed infinite spam

    await expectNoConsoleProblems(problems);
  });

  test('game over: releases pointer, shows modal, retry restarts, menu cleans up', async ({ page }) => {
    const problems = await attachConsoleGuard(page);
    await startGameViaUI(page);

    // Kill the player through the real damage path.
    await page.evaluate(() => {
      const d = (window as any).__ULTRAKINETIC__;
      d.player.takeDamage(9999);
    });

    await expect(page.locator('#game-over-modal')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('YOU ARE DEAD')).toBeVisible();
    await expect(page.getByText(/WAVE \d+/).first()).toBeVisible();

    // Pointer lock must be released when the modal appears
    const locked = await page.evaluate(() => !!document.pointerLockElement);
    expect(locked).toBe(false);

    // Retry works - fresh wave 1 run
    await page.getByRole('button', { name: /RETRY/ }).click();
    await page.waitForFunction(() => {
      const d = (window as any).__ULTRAKINETIC__;
      return d && d.state === 'PLAYING' && d.currentWave === 1 && d.player.health === 100;
    }, undefined, { timeout: 10_000 });

    // Die again and return to the menu - the debug handle must be cleaned up.
    await page.evaluate(() => {
      const d = (window as any).__ULTRAKINETIC__;
      d.player.takeDamage(9999);
    });
    await expect(page.locator('#game-over-modal')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: /MAIN MENU/ }).click();
    await page.waitForFunction(() => !(window as any).__ULTRAKINETIC__, undefined, { timeout: 10_000 });
    await expect(page.locator('#btn-start-game')).toBeVisible();

    await expectNoConsoleProblems(problems);
  });

  test('performance smoke: loop stays fluid & simulation throughput is bounded', async ({ page }) => {
    const problems = await attachConsoleGuard(page);
    await page.setViewportSize({ width: 900, height: 600 });
    await startGameViaUI(page);

    const result = await page.evaluate(async () => {
      const d = (window as any).__ULTRAKINETIC__;

      // 1) rAF cadence: headless uses SwiftShader (CPU rasterizer) so the
      //    absolute rate is low by design; we verify the loop never freezes
      //    and animation frames keep being produced.
      let frames = 0;
      const start = performance.now();
      await new Promise<void>((resolve) => {
        const tick = () => {
          frames++;
          if (performance.now() - start < 2000) requestAnimationFrame(tick);
          else resolve();
        };
        requestAnimationFrame(tick);
      });
      const fps = frames / 2;

      // 2) Simulation throughput: run 5 seconds of game logic (300 fixed
      //    steps) with live monsters and measure wall time. This catches
      //    O(n^2) pathfinding / GC-spike regressions independent of rendering.
      d.monstersSpawnedThisWave = d.totalMonstersThisWave; // stop spawner noise
      const t0 = performance.now();
      for (let i = 0; i < 300; i++) d.update(1 / 60);
      const simMs = performance.now() - t0;

      return { fps, simMs };
    });

    // Loop is alive (not frozen / not thrashing)
    expect(result.fps).toBeGreaterThanOrEqual(3);
    // 300 fixed steps of full game logic should complete fast even on a
    // software-rendered headless browser (typical: < 500ms).
    expect(result.simMs).toBeLessThan(3000);

    await expectNoConsoleProblems(problems);
  });
});
