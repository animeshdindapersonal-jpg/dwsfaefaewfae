/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ULTRAKINETIC WebGL Three.js Game Canvas Container
 *
 * BUGFIXES in this revision:
 *  - Full-auto weapons: holding LMB now keeps firing (nailgun was click-only).
 *  - Mouse-up / window-blur now clear held fire & movement keys (stuck keys,
 *    eternal nailgun fire after tab-switch).
 *  - Pointer lock is released on GAME OVER so the modal buttons are usable.
 *  - Key auto-repeat no longer re-triggers jump/dash while a key is held.
 *  - Video settings (FOV, render scale) are applied live, not just at mount.
 *  - Style event feed entries now expire (they previously accumulated forever).
 *  - Full scene GPU disposal on unmount (returning to menu leaked the arena).
 *  - Debug/E2E hook exposed as window.__ULTRAKINETIC__.
 */

import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GameDirector } from '../engine/GameDirector';
import {
  GameConfig,
  AudioSettings,
  VideoSettings,
  InputSettings,
  PlayerStats,
  GameState,
  WeaponType,
  StyleRank,
  StyleEvent,
} from '../engine/Types';
import { HUD } from './HUD';
import { GameOverModal } from './GameOverModal';
import { AudioEngine } from '../engine/AudioEngine';

interface GameCanvasProps {
  config: GameConfig;
  audioSettings: AudioSettings;
  videoSettings: VideoSettings;
  inputSettings: InputSettings;
  onReturnToMenu: () => void;
}

/** How long a style event stays visible in the HUD feed (ms). */
const STYLE_EVENT_LIFETIME_MS = 2600;

export const GameCanvas: React.FC<GameCanvasProps> = ({
  config,
  audioSettings,
  videoSettings,
  inputSettings,
  onReturnToMenu,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const directorRef = useRef<GameDirector | null>(null);

  const [gameState, setGameState] = useState<GameState>(GameState.PLAYING);
  const [isPointerLocked, setIsPointerLocked] = useState(false);
  const [activeWeapon, setActiveWeapon] = useState<WeaponType>(WeaponType.PIERCER_REVOLVER);
  const [styleEvents, setStyleEvents] = useState<StyleEvent[]>([]);
  const [bloodHealFlash, setBloodHealFlash] = useState(false);
  const [playerDamagedFlash, setPlayerDamagedFlash] = useState(false);

  const [stats, setStats] = useState<PlayerStats>({
    health: 100,
    maxHealth: 100,
    stamina: 300,
    maxStamina: 300,
    dashesAvailable: 3,
    score: 0,
    stylePoints: 0,
    currentStyleRank: StyleRank.DESTRUCTIVE,
    kills: 0,
    headshots: 0,
    parries: 0,
    wave: 1,
    waveTimeRemaining: 120,
    waveTotalTime: 120,
    monstersRemainingInWave: 15,
    totalWaveMonsters: 15,
  });

  const lockPointer = () => {
    if (containerRef.current) {
      try {
        const promise = containerRef.current.requestPointerLock() as unknown as Promise<void> | undefined;
        if (promise !== undefined && typeof promise.catch === 'function') {
          promise.catch(() => {
            // Silently swallow pointer lock rejection immediately after exit
          });
        }
      } catch (err) {
        console.warn('Pointer lock failed synchronously', err);
      }
    }
  };

  useEffect(() => {
    if (!containerRef.current) return;

    // 1. Initialize Three.js Scene, Camera & WebGL Renderer
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x07070b);
    scene.fog = new THREE.FogExp2(0x07070b, 0.02);

    const camera = new THREE.PerspectiveCamera(
      videoSettings.fov,
      window.innerWidth / window.innerHeight,
      0.1,
      200
    );
    scene.add(camera);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    renderer.setSize(window.innerWidth, window.innerHeight);
    // BUGFIX: pixel ratio now respects the user's renderScale video setting.
    renderer.setPixelRatio(
      Math.min(window.devicePixelRatio, 1.5) * (videoSettings.renderScale || 1.0)
    );
    renderer.shadowMap.enabled = false; // Disable heavy shadow maps for locked 60+ FPS

    containerRef.current.appendChild(renderer.domElement);

    // 2. Initialize Game Director
    const director = new GameDirector(scene, camera, config);
    director.player.inputSettings = inputSettings;
    director.player.baseFov = videoSettings.fov; // BUGFIX: FOV setting now drives gameplay camera
    directorRef.current = director;

    // Debug / E2E test hook (read-only introspection of live game state).
    (window as unknown as Record<string, unknown>).__ULTRAKINETIC__ = director;

    // 3. Connect Event Bus Listeners
    director.on('STATS_UPDATED', (newStats: PlayerStats) => {
      setStats(newStats);
      setActiveWeapon(director.player.weaponSystem.activeWeaponType);

      // BUGFIX: expire old style events so the feed doesn't accumulate forever.
      const cutoff = performance.now() - STYLE_EVENT_LIFETIME_MS;
      setStyleEvents((prev) => (prev.some((e) => (e.ts ?? 0) < cutoff) ? prev.filter((e) => (e.ts ?? Infinity) >= cutoff) : prev));
    });

    director.on('STATE_CHANGED', (state: GameState) => {
      setGameState(state);
      // BUGFIX: release the cursor when the run ends so the Game Over modal is
      // actually clickable (pointer lock made the mouse invisible & captured).
      if (state === GameState.GAME_OVER && document.pointerLockElement) {
        document.exitPointerLock();
      }
    });

    director.on('STYLE_EVENT', (data: { event: StyleEvent }) => {
      setStyleEvents((prev) => [...prev.slice(-6), { ...data.event, ts: performance.now() }]);
    });

    director.on('BLOOD_HEAL', () => {
      setBloodHealFlash(true);
      setTimeout(() => setBloodHealFlash(false), 120);
    });

    director.on('PLAYER_DAMAGED', () => {
      setPlayerDamagedFlash(true);
      setTimeout(() => setPlayerDamagedFlash(false), 100);
    });

    // Start simulation
    director.startNewGame(config);
    lockPointer();

    // 4. Input Event Handlers
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        if (document.pointerLockElement) {
          document.exitPointerLock();
        }
        return;
      }
      // BUGFIX: ignore OS key auto-repeat. Holding Space previously re-fired
      // jump every ~30ms, instantly burning the double-jump.
      if (e.repeat) return;
      director.player.handleKeyDown(e.code);
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      director.player.handleKeyUp(e.code);
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (document.pointerLockElement === containerRef.current) {
        director.player.handleMouseMove(e.movementX, e.movementY);
      }
    };

    const handleMouseDown = (e: MouseEvent) => {
      if (document.pointerLockElement !== containerRef.current) {
        lockPointer();
        return;
      }

      if (e.button === 0) {
        // Left Click: Primary fire (held for full-auto weapons)
        director.setPrimaryFireHeld(true);
        director.handlePrimaryFire();
      } else if (e.button === 2) {
        // Right Click: Alt-Fire
        director.handleAltFire();
      }
    };

    // BUGFIX: releasing the mouse button now stops full-auto fire.
    const handleMouseUp = (e: MouseEvent) => {
      if (e.button === 0) {
        director.setPrimaryFireHeld(false);
      }
    };

    // BUGFIX: losing window focus (alt-tab) clears held keys & fire,
    // otherwise movement keys stayed virtually pressed forever.
    const handleBlur = () => {
      director.setPrimaryFireHeld(false);
      director.player.clearAllKeys();
    };

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    const handlePointerLockChange = () => {
      const locked = document.pointerLockElement === containerRef.current;
      setIsPointerLocked(locked);
      if (!locked) {
        director.setPrimaryFireHeld(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('contextmenu', handleContextMenu);
    document.addEventListener('pointerlockchange', handlePointerLockChange);

    // 5. Window Resize Handler
    const handleResize = () => {
      if (!containerRef.current) return;
      const width = window.innerWidth;
      const height = window.innerHeight;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
    };
    window.addEventListener('resize', handleResize);

    // 6. Game Loop (requestAnimationFrame)
    let lastTime = performance.now();
    let animFrameId = 0;

    const gameLoop = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000); // clamp dt
      lastTime = now;

      director.update(dt);
      renderer.render(scene, camera);

      animFrameId = requestAnimationFrame(gameLoop);
    };

    animFrameId = requestAnimationFrame(gameLoop);

    // Cleanup on unmount
    return () => {
      cancelAnimationFrame(animFrameId);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('contextmenu', handleContextMenu);
      document.removeEventListener('pointerlockchange', handlePointerLockChange);
      window.removeEventListener('resize', handleResize);

      AudioEngine.stopCombatMusic();

      // BUGFIX: dispose all GPU resources (arena geometry/materials were
      // previously leaked every time the player returned to the menu).
      scene.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (mesh.isMesh || (child as THREE.Line).isLine) {
          if (mesh.geometry) mesh.geometry.dispose();
          const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else if (mat) mat.dispose();
        }
      });

      if (containerRef.current && renderer.domElement) {
        containerRef.current.removeChild(renderer.domElement);
      }
      renderer.dispose();

      delete (window as unknown as Record<string, unknown>).__ULTRAKINETIC__;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-once game lifecycle; settings are applied via the effects below
  }, []);

  // Update input settings dynamically
  useEffect(() => {
    if (directorRef.current) {
      directorRef.current.player.inputSettings = inputSettings;
    }
  }, [inputSettings]);

  // Update audio settings dynamically
  useEffect(() => {
    AudioEngine.updateSettings(audioSettings);
  }, [audioSettings]);

  // BUGFIX: apply video settings (FOV / render scale) live while playing.
  useEffect(() => {
    const director = directorRef.current;
    if (director) {
      director.player.baseFov = videoSettings.fov;
    }
  }, [videoSettings]);

  const handleRetry = () => {
    if (directorRef.current) {
      directorRef.current.startNewGame(config);
      lockPointer();
    }
  };

  return (
    <div className="relative w-full h-full overflow-hidden bg-black select-none">
      {/* Three.js Canvas Container */}
      <div ref={containerRef} className="absolute inset-0 z-0 cursor-crosshair" />

      {/* Screen Damage / Blood Flash overlays */}
      {playerDamagedFlash && (
        <div className="absolute inset-0 bg-red-600/35 pointer-events-none z-30 transition-opacity" />
      )}
      {bloodHealFlash && (
        <div className="absolute inset-0 bg-red-500/20 pointer-events-none z-30 transition-opacity" />
      )}

      {/* Retro CRT Scanlines Overlay */}
      {videoSettings.scanlines && (
        <div className="absolute inset-0 scanlines pointer-events-none z-40" />
      )}

      {/* Chromatic Aberration overlay (CSS stylized; honors the Video toggle) */}
      {videoSettings.chromaticAberration && (
        <div
          className="absolute inset-0 pointer-events-none z-40"
          style={{
            background:
              'radial-gradient(ellipse at center, transparent 55%, rgba(255,0,60,0.10) 78%, rgba(0,220,255,0.10) 100%)',
            mixBlendMode: 'screen',
          }}
        />
      )}

      {/* Active In-Game HUD */}
      {gameState === GameState.PLAYING && (
        <HUD
          stats={stats}
          activeWeapon={activeWeapon}
          styleEvents={styleEvents}
          isLocked={isPointerLocked}
          onLockPointer={lockPointer}
          onReturnToMenu={onReturnToMenu}
        />
      )}

      {/* Game Over Screen */}
      {gameState === GameState.GAME_OVER && (
        <GameOverModal
          stats={stats}
          onRetry={handleRetry}
          onMainMenu={onReturnToMenu}
        />
      )}
    </div>
  );
};
