/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ULTRAKINETIC WebGL Three.js Game Canvas Container (v2)
 *
 * v2 additions:
 *  - PULSE CHARGE: hold RMB to charge (up to x13), tap for legacy alt-fire,
 *    overcharge safety auto-release.
 *  - F detonates C4, G summons angel allies, 4/5/6 select crate weapons.
 *  - Smooth wave glitch transition overlay (WAVE_TRANSITION state).
 *  - TELEPATHY feed + LOOT toasts + brain link surfaced to the HUD.
 *  - Adaptive resolution: sustained slow frames automatically lower the
 *    render scale (and recover it when headroom returns).
 *  - All v1 bugfix pins retained (mouse-up/blur clearing, pointer lock on
 *    death, safe settings application, full GPU disposal on unmount...).
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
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

interface FeedEntry {
  id: number;
  text: string;
  color: string;
}

const STYLE_EVENT_LIFETIME_MS = 2600;
const FEED_LIFETIME_MS = 5000;
const TOAST_LIFETIME_MS = 3000;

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
  const [telepathyFeed, setTelepathyFeed] = useState<FeedEntry[]>([]);
  const [lootToasts, setLootToasts] = useState<FeedEntry[]>([]);
  const [waveLabel, setWaveLabel] = useState('WAVE 1');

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
    ammoRpg: 0,
    ammoGrenade: 0,
    ammoC4: 0,
    angelCharges: 1,
    absorbShield: 0,
    brainDoctrine: 'OBSERVING',
    brainLink: 'LINKING...',
  });

  const lockPointer = useCallback(() => {
    if (containerRef.current) {
      try {
        const promise = containerRef.current.requestPointerLock() as unknown as Promise<void> | undefined;
        if (promise !== undefined && typeof promise.catch === 'function') {
          promise.catch(() => {
            /* pointer lock rejected right after exit - safe to ignore */
          });
        }
      } catch (err) {
        console.warn('Pointer lock failed synchronously', err);
      }
    }
  }, []);

  useEffect(() => {
    if (!containerRef.current) return;

    // 1. Scene, Camera & WebGL Renderer
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x07070b);
    scene.fog = new THREE.FogExp2(0x07070b, 0.02);

    const camera = new THREE.PerspectiveCamera(
      videoSettings.fov,
      window.innerWidth / window.innerHeight,
      0.1,
      220
    );
    scene.add(camera);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    renderer.setSize(window.innerWidth, window.innerHeight);
    const basePixelRatio = Math.min(window.devicePixelRatio, 1.5) * (videoSettings.renderScale || 1.0);
    renderer.setPixelRatio(basePixelRatio);
    renderer.shadowMap.enabled = false;

    containerRef.current.appendChild(renderer.domElement);

    // 2. Game Director + E2E hook
    const director = new GameDirector(scene, camera, config);
    director.player.inputSettings = inputSettings;
    director.player.baseFov = videoSettings.fov;
    directorRef.current = director;
    (window as unknown as Record<string, unknown>).__ULTRAKINETIC__ = director;

    // 3. Event bus listeners
    director.on('STATS_UPDATED', (newStats: PlayerStats) => {
      setStats(newStats);
      setActiveWeapon(director.player.weaponSystem.activeWeaponType);
      const cutoff = performance.now() - STYLE_EVENT_LIFETIME_MS;
      setStyleEvents((prev) =>
        prev.some((e) => (e.ts ?? 0) < cutoff) ? prev.filter((e) => (e.ts ?? Infinity) >= cutoff) : prev
      );
    });

    director.on('STATE_CHANGED', (state: GameState) => {
      setGameState(state);
      if (state === GameState.GAME_OVER && document.pointerLockElement) {
        document.exitPointerLock();
      }
    });

    director.on('WAVE_STARTED', (data: { wave: number; archetype: string }) => {
      setWaveLabel(`WAVE ${data.wave} // ${String(data.archetype).replace('_', ' ')}`);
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

    let feedId = 0;
    director.on('TELEPATHY', (data: { message: string; designation: string }) => {
      const entry: FeedEntry = {
        id: ++feedId,
        text: `[${data.designation}] ${data.message}`,
        color: '#b44dff',
      };
      setTelepathyFeed((prev) => [...prev.slice(-5), entry]);
      const entryId = entry.id;
      setTimeout(() => {
        setTelepathyFeed((prev) => prev.filter((e) => e.id !== entryId));
      }, FEED_LIFETIME_MS);
    });

    director.on('LOOT_EVENT', (data: { kind: string; label: string; color?: string }) => {
      const entry: FeedEntry = { id: ++feedId, text: data.label, color: data.color ?? '#00f0ff' };
      setLootToasts((prev) => [...prev.slice(-3), entry]);
      const entryId = entry.id;
      setTimeout(() => {
        setLootToasts((prev) => prev.filter((e) => e.id !== entryId));
      }, TOAST_LIFETIME_MS);
    });

    director.startNewGame(config);
    lockPointer();

    // 4. Input handlers
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        if (document.pointerLockElement) document.exitPointerLock();
        return;
      }
      if (e.repeat) return;

      switch (e.code) {
        case 'KeyF':
          director.detonateC4();
          return;
        case 'KeyG':
          director.summonAngel();
          return;
        case 'Digit4':
          director.player.weaponSystem.switchWeapon(WeaponType.PULSE_RPG);
          return;
        case 'Digit5':
          director.player.weaponSystem.switchWeapon(WeaponType.PLASMA_GRENADE);
          return;
        case 'Digit6':
          director.player.weaponSystem.switchWeapon(WeaponType.C4_CHARGE);
          return;
      }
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
        director.setPrimaryFireHeld(true);
        director.handlePrimaryFire();
      } else if (e.button === 2) {
        // HOLD to charge the x13 PULSE shot; tap for legacy alt-fire.
        director.player.weaponSystem.beginCharge();
      }
    };

    const handleMouseUp = (e: MouseEvent) => {
      if (e.button === 0) {
        director.setPrimaryFireHeld(false);
      } else if (e.button === 2) {
        const ws = director.player.weaponSystem;
        if (!ws.isCharging()) return;
        const outcome = ws.endCharge();
        if (outcome.kind === 'ALT_FIRE') {
          director.handleAltFire();
        } else {
          director.handleChargedFire(outcome.multiplier);
        }
      }
    };

    const handleBlur = () => {
      director.setPrimaryFireHeld(false);
      const ws = director.player.weaponSystem;
      if (ws.isCharging()) ws.endCharge(); // safety: drop the charge cleanly
      director.player.clearAllKeys();
    };

    const handleContextMenu = (e: MouseEvent) => e.preventDefault();

    const handlePointerLockChange = () => {
      const locked = document.pointerLockElement === containerRef.current;
      setIsPointerLocked(locked);
      if (!locked) director.setPrimaryFireHeld(false);
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('contextmenu', handleContextMenu);
    document.addEventListener('pointerlockchange', handlePointerLockChange);

    // 5. Resize
    const handleResize = () => {
      if (!containerRef.current) return;
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', handleResize);

    // 6. Game loop with adaptive resolution
    let lastTime = performance.now();
    let animFrameId = 0;
    let frameTimeEma = 16.7;
    let perfCheckCounter = 0;
    let resScale = 1.0;

    const gameLoop = (now: number) => {
      const rawDt = now - lastTime;
      lastTime = now;
      const dt = Math.min(0.05, rawDt / 1000);

      // overcharge safety release
      const ws = director.player.weaponSystem;
      if (ws.shouldAutoRelease()) {
        const outcome = ws.endCharge();
        director.handleChargedFire(outcome.multiplier);
      }

      director.update(dt);
      renderer.render(scene, camera);

      // Adaptive resolution: sustained >22ms frames step the render scale down;
      // fast frames win it back. Keeps the loop smooth on weak GPUs.
      frameTimeEma = frameTimeEma * 0.95 + Math.min(100, rawDt) * 0.05;
      if (++perfCheckCounter >= 90) {
        perfCheckCounter = 0;
        if (frameTimeEma > 22 && resScale > 0.55) {
          resScale = Math.max(0.55, resScale - 0.15);
          renderer.setPixelRatio(basePixelRatio * resScale);
        } else if (frameTimeEma < 15.5 && resScale < 1) {
          resScale = Math.min(1, resScale + 0.1);
          renderer.setPixelRatio(basePixelRatio * resScale);
        }
      }

      animFrameId = requestAnimationFrame(gameLoop);
    };

    animFrameId = requestAnimationFrame(gameLoop);

    // Cleanup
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-once game lifecycle
  }, []);

  useEffect(() => {
    if (directorRef.current) directorRef.current.player.inputSettings = inputSettings;
  }, [inputSettings]);

  useEffect(() => {
    AudioEngine.updateSettings(audioSettings);
  }, [audioSettings]);

  useEffect(() => {
    const director = directorRef.current;
    if (director) director.player.baseFov = videoSettings.fov;
  }, [videoSettings]);

  const handleRetry = () => {
    if (directorRef.current) {
      directorRef.current.startNewGame(config);
      lockPointer();
    }
  };

  // Charge level is polled per-frame (cheap) so the arc stays smooth at 60fps
  const chargeRef = useRef(0);
  useEffect(() => {
    let raf = 0;
    const poll = () => {
      const d = directorRef.current;
      chargeRef.current = d ? d.player.weaponSystem.getChargeLevel() : 0;
      raf = requestAnimationFrame(poll);
    };
    raf = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(raf);
  }, []);
  const getChargeLevel = useCallback(() => chargeRef.current, []);

  return (
    <div className="relative w-full h-full overflow-hidden bg-black select-none">
      <div ref={containerRef} className="absolute inset-0 z-0 cursor-crosshair" />

      {/* Damage / heal flashes */}
      {playerDamagedFlash && <div className="absolute inset-0 bg-red-600/35 pointer-events-none z-30" />}
      {bloodHealFlash && <div className="absolute inset-0 bg-red-500/20 pointer-events-none z-30" />}

      {/* CRT scanlines + chromatic aberration */}
      {videoSettings.scanlines && <div className="absolute inset-0 scanlines pointer-events-none z-40" />}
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

      {/* WAVE GLITCH TRANSITION overlay */}
      {gameState === GameState.WAVE_TRANSITION && (
        <div className="wave-glitch-overlay absolute inset-0 z-50 pointer-events-none flex items-center justify-center">
          <div className="wave-glitch-bars" />
          <div className="text-center relative z-10">
            <div className="font-mono-code text-cyan-300 text-sm tracking-[0.4em] mb-2">
              RESTRUCTURING REALITY...
            </div>
            <div
              className="font-pixel text-6xl md:text-7xl text-white italic chromatic-aberration glitch-effect"
              data-text={waveLabel}
            >
              {waveLabel}
            </div>
            <div className="font-mono-code text-xs text-red-400 mt-3 tracking-[0.3em]">
              NO MAP EVER REPEATS - STRUCTURAL SIGNATURE VERIFIED
            </div>
          </div>
        </div>
      )}

      {/* In-game HUD */}
      {gameState === GameState.PLAYING && (
        <HUD
          stats={stats}
          activeWeapon={activeWeapon}
          styleEvents={styleEvents}
          telepathyFeed={telepathyFeed}
          lootToasts={lootToasts}
          getChargeLevel={getChargeLevel}
          isLocked={isPointerLocked}
          onLockPointer={lockPointer}
          onReturnToMenu={onReturnToMenu}
        />
      )}

      {/* Game Over */}
      {gameState === GameState.GAME_OVER && (
        <GameOverModal stats={stats} onRetry={handleRetry} onMainMenu={onReturnToMenu} />
      )}
    </div>
  );
};
