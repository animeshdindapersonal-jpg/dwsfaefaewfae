/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ULTRAKINETIC High-Velocity In-Game HUD & Style System
 */

import React, { useEffect, useState } from 'react';
import { PlayerStats, StyleRank, WeaponType, StyleEvent } from '../engine/Types';
import { WEAPON_REGISTRY } from '../engine/WeaponSystem';

interface HUDProps {
  stats: PlayerStats;
  activeWeapon: WeaponType;
  styleEvents: StyleEvent[];
  isLocked: boolean;
  onLockPointer: () => void;
  onReturnToMenu: () => void;
}

const STYLE_RANK_COLORS: Record<StyleRank, { bg: string; text: string; label: string; letter: string }> = {
  [StyleRank.DESTRUCTIVE]: { bg: 'bg-blue-600', text: 'text-blue-400', label: 'DESTRUCTIVE', letter: 'D' },
  [StyleRank.CHAOTIC]: { bg: 'bg-emerald-600', text: 'text-emerald-400', label: 'CHAOTIC', letter: 'C' },
  [StyleRank.BRUTAL]: { bg: 'bg-amber-500', text: 'text-amber-400', label: 'BRUTAL', letter: 'B' },
  [StyleRank.ANARCHIC]: { bg: 'bg-orange-600', text: 'text-orange-400', label: 'ANARCHIC', letter: 'A' },
  [StyleRank.SUPREME]: { bg: 'bg-red-600', text: 'text-red-500', label: 'SUPREME', letter: 'S' },
  [StyleRank.SSADISTIC]: { bg: 'bg-red-500', text: 'text-red-400', label: 'SSADISTIC', letter: 'SS' },
  [StyleRank.SSSHITSTORM]: { bg: 'bg-yellow-400', text: 'text-yellow-300', label: 'SSSHITSTORM', letter: 'SSS' },
  [StyleRank.ULTRAKILL]: { bg: 'bg-cyan-400', text: 'text-cyan-300', label: 'ULTRAKILL', letter: 'ULTRA' },
};

export const HUD: React.FC<HUDProps> = ({
  stats,
  activeWeapon,
  styleEvents,
  isLocked,
  onLockPointer,
  onReturnToMenu,
}) => {
  const currentRankInfo = STYLE_RANK_COLORS[stats.currentStyleRank] || STYLE_RANK_COLORS[StyleRank.DESTRUCTIVE];
  // Null-safe lookups: a malformed stats snapshot can never crash the HUD.
  const weaponInfo = WEAPON_REGISTRY[activeWeapon] ?? WEAPON_REGISTRY[WeaponType.PIERCER_REVOLVER];

  // Format wave countdown mm:ss
  const mins = Math.floor(stats.waveTimeRemaining / 60);
  const secs = stats.waveTimeRemaining % 60;
  const timeFormatted = `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  // BUGFIX: guard against divide-by-zero (NaN width) when quota is 0/undefined.
  const quotaTotal = stats.totalWaveMonsters > 0 ? stats.totalWaveMonsters : 1;

  return (
    <div id="game-hud" className="absolute inset-0 pointer-events-none select-none z-20 flex flex-col justify-between p-6">
      {/* Low Health Blood Vignette */}
      {stats.health <= 35 && (
        <div className="absolute inset-0 blood-vignette pointer-events-none animate-pulse" />
      )}

      {/* TOP BAR: Wave info & Quota */}
      <div className="flex items-start justify-between">
        {/* Left: Wave Number */}
        <div className="flex items-center gap-3">
          <div className="bg-[#0b0b14]/90 border-2 border-red-600/60 px-5 py-2">
            <span className="font-mono-code text-xs text-neutral-400 uppercase tracking-widest block">CURRENT WAVE</span>
            <span className="text-3xl font-extrabold text-white tracking-wider italic font-pixel">
              WAVE {stats.wave < 10 ? `0${stats.wave}` : stats.wave}
            </span>
          </div>

          {/* Wave Time Remaining */}
          <div className="bg-[#0b0b14]/90 border border-neutral-700 px-4 py-2">
            <span className="font-mono-code text-xs text-neutral-400 uppercase tracking-widest block">TIME REMAINING</span>
            <span className="text-2xl font-bold font-mono-code text-cyan-400">{timeFormatted}</span>
          </div>
        </div>

        {/* Center: Monsters Remaining Quota Bar */}
        <div className="flex flex-col items-center bg-[#0b0b14]/90 border border-red-600/40 px-6 py-2">
          <span className="font-mono-code text-xs text-red-500 font-bold uppercase tracking-widest">
            MONSTERS QUOTA // {stats.monstersRemainingInWave} REMAINING
          </span>
          <div className="w-48 h-2 bg-neutral-900 border border-neutral-700 mt-1 overflow-hidden">
            <div
              className="h-full bg-red-600 transition-all duration-300"
              style={{
                width: `${Math.max(0, Math.min(100, (stats.monstersRemainingInWave / quotaTotal) * 100))}%`,
              }}
            />
          </div>
        </div>

        {/* Right: Score & Kills */}
        <div className="text-right bg-[#0b0b14]/90 border border-neutral-700 px-5 py-2">
          <span className="font-mono-code text-xs text-neutral-400 uppercase tracking-widest block">TOTAL SCORE</span>
          <span className="text-2xl font-extrabold text-yellow-400 font-mono-code tracking-wider">
            {stats.score.toLocaleString()}
          </span>
        </div>
      </div>

      {/* CENTER CROSSHAIR */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
        <div className="relative w-8 h-8 flex items-center justify-center">
          {/* Center dot */}
          <div className="w-1.5 h-1.5 bg-cyan-400 rounded-none shadow-[0_0_8px_#00f0ff]" />
          {/* Top bracket */}
          <div className="absolute top-0 w-3 h-0.5 bg-cyan-400/80" />
          {/* Bottom bracket */}
          <div className="absolute bottom-0 w-3 h-0.5 bg-cyan-400/80" />
          {/* Left bracket */}
          <div className="absolute left-0 w-0.5 h-3 bg-cyan-400/80" />
          {/* Right bracket */}
          <div className="absolute right-0 w-0.5 h-3 bg-cyan-400/80" />
        </div>
      </div>

      {/* STYLE METER (Top Right / Middle Right) */}
      <div className="absolute top-24 right-6 flex flex-col items-end gap-2">
        <div className="flex items-center gap-3 bg-[#0c0c14]/95 border-2 border-red-500/50 p-3 shadow-[0_0_25px_rgba(255,0,85,0.2)]">
          {/* Big Rank Letter */}
          <div
            className={`text-5xl font-black italic tracking-tighter ${currentRankInfo.text} font-pixel chromatic-aberration`}
          >
            {currentRankInfo.letter}
          </div>
          <div className="flex flex-col text-right">
            <span className={`text-lg font-extrabold uppercase tracking-wider ${currentRankInfo.text}`}>
              {currentRankInfo.label}
            </span>
            <span className="font-mono-code text-xs text-neutral-400">STYLE: {stats.stylePoints} PTS</span>
          </div>
        </div>

        {/* Live Style Event Feed */}
        <div className="flex flex-col items-end gap-1 overflow-hidden max-h-44">
          {styleEvents.slice(-4).map((ev, idx) => (
            <div
              key={idx}
              className="font-mono-code font-bold text-xs uppercase px-2 py-0.5 bg-black/80 border-r-2 animate-pulse"
              style={{ color: ev.color, borderColor: ev.color }}
            >
              {ev.name} (+{ev.points})
            </div>
          ))}
        </div>
      </div>

      {/* BOTTOM BAR: Health, Stamina & Active Weapon */}
      <div className="flex items-end justify-between">
        {/* Left: Health & Stamina Dash Bars */}
        <div className="space-y-3 bg-[#0b0b14]/90 border-2 border-red-600/50 p-4 min-w-[280px]">
          {/* Health */}
          <div>
            <div className="flex justify-between items-baseline mb-1">
              <span className="font-mono-code text-xs text-neutral-400 font-bold uppercase tracking-widest">+ HEALTH</span>
              <span className="text-3xl font-extrabold text-red-500 font-pixel tracking-wider">
                {Math.max(0, Math.round(stats.health))} / {stats.maxHealth}
              </span>
            </div>
            <div className="w-full h-4 bg-neutral-950 border border-neutral-800">
              <div
                className={`h-full transition-all duration-150 ${
                  stats.health > 40 ? 'bg-red-600' : 'bg-red-500 animate-pulse'
                }`}
                style={{ width: `${Math.max(0, Math.min(100, (stats.health / stats.maxHealth) * 100))}%` }}
              />
            </div>
          </div>

          {/* Stamina / 3 Dash Gauges */}
          <div>
            <div className="flex justify-between items-baseline mb-1">
              <span className="font-mono-code text-xs text-cyan-400 font-bold uppercase tracking-widest">&gt; STAMINA (DASH)</span>
              <span className="font-mono-code text-xs text-cyan-300 font-bold">
                {stats.dashesAvailable} CHARGES
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {[0, 1, 2].map((idx) => {
                const dashStamina = Math.max(0, Math.min(100, stats.stamina - idx * 100));
                return (
                  <div key={idx} className="h-2.5 bg-neutral-950 border border-neutral-800 overflow-hidden">
                    <div
                      className="h-full bg-cyan-400 transition-all duration-75 shadow-[0_0_6px_#00f0ff]"
                      style={{ width: `${dashStamina}%` }}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right: Weapon Info & Weapon Switcher */}
        <div className="space-y-2 bg-[#0b0b14]/90 border border-neutral-700 p-4 text-right min-w-[280px]">
          <span className="font-mono-code text-xs text-neutral-400 uppercase tracking-widest block">ACTIVE ARSENAL</span>
          <div className="text-2xl font-extrabold text-white tracking-wider italic font-pixel">
            {weaponInfo.name}
          </div>
          <div className="font-mono-code text-xs text-cyan-400">
            {weaponInfo.description}
          </div>

          {/* Weapon Slot Badges (1, 2, 3) */}
          <div className="flex justify-end gap-2 pt-2">
            {[
              { slot: 1, type: WeaponType.PIERCER_REVOLVER, label: '1: REVOLVER' },
              { slot: 2, type: WeaponType.CORE_SHOTGUN, label: '2: SHOTGUN' },
              { slot: 3, type: WeaponType.NAILGUN, label: '3: NAILGUN' },
            ].map((w) => (
              <span
                key={w.slot}
                className={`px-2 py-0.5 text-xs font-mono-code uppercase border ${
                  activeWeapon === w.type
                    ? 'bg-cyan-500 text-black font-bold border-cyan-400 shadow-[0_0_8px_#00f0ff]'
                    : 'bg-black text-neutral-500 border-neutral-800'
                }`}
              >
                {w.label}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Pointer Lock Resume Overlay (if player pressed ESC or clicked out) */}
      {!isLocked && (
        <div className="absolute inset-0 bg-black/80 backdrop-blur-sm pointer-events-auto flex items-center justify-center z-50">
          <div className="text-center p-8 bg-[#0e0e18] border-2 border-red-600 chromatic-box max-w-md">
            <h2 className="text-3xl font-extrabold text-red-500 italic mb-2">SIMULATION PAUSED</h2>
            <p className="font-mono-code text-sm text-neutral-300 mb-6">
              Click anywhere or press button to lock cursor and resume combat.
            </p>
            <div className="flex flex-col gap-3">
              <button
                type="button"
                onClick={onLockPointer}
                className="w-full py-3 bg-red-600 hover:bg-red-500 text-black font-bold text-lg uppercase cursor-pointer"
              >
                RESUME COMBAT &gt;
              </button>
              <button
                type="button"
                onClick={onReturnToMenu}
                className="w-full py-2 bg-neutral-800 hover:bg-neutral-700 text-neutral-300 font-bold text-sm uppercase cursor-pointer"
              >
                ABORT TO MAIN MENU
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
