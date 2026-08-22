/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ULTRAKINETIC HUD v2 - style meter, arsenal (crate weapons + charges),
 * PULSE charge arc, telepathy intercept feed, loot toasts, angel charges.
 */

import React, { useEffect, useState } from 'react';
import { PlayerStats, StyleRank, WeaponType, StyleEvent } from '../engine/Types';
import { WEAPON_REGISTRY } from '../engine/WeaponSystem';

interface FeedEntry {
  id: number;
  text: string;
  color: string;
}

interface HUDProps {
  stats: PlayerStats;
  activeWeapon: WeaponType;
  styleEvents: StyleEvent[];
  telepathyFeed: FeedEntry[];
  lootToasts: FeedEntry[];
  getChargeLevel: () => number;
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

/** Per-frame charge arc (smooth, outside React state churn). */
const ChargeArc: React.FC<{ getChargeLevel: () => number }> = ({ getChargeLevel }) => {
  const [level, setLevel] = useState(0);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const next = getChargeLevel();
      // only re-render when the arc visibly moves (kills per-frame React churn)
      setLevel((prev) => (Math.abs(prev - next) > 0.004 || (prev === 0) !== (next === 0) ? next : prev));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [getChargeLevel]);

  if (level <= 0.001) return null;
  const R = 26;
  const C = 2 * Math.PI * R;
  const full = level >= 0.999;
  return (
    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
      <svg width="72" height="72" viewBox="0 0 72 72" className={full ? 'charge-arc-full' : ''}>
        <circle cx="36" cy="36" r={R} fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="4" />
        <circle
          cx="36"
          cy="36"
          r={R}
          fill="none"
          stroke={full ? '#ff2200' : '#ffcf4d'}
          strokeWidth="4"
          strokeDasharray={`${C * level} ${C}`}
          strokeLinecap="butt"
          transform="rotate(-90 36 36)"
        />
        <text
          x="36"
          y="41"
          textAnchor="middle"
          fill={full ? '#ff4400' : '#ffcf4d'}
          fontSize="14"
          fontFamily="monospace"
          fontWeight="bold"
        >
          x{(1 + 12 * level).toFixed(0)}
        </text>
      </svg>
    </div>
  );
};

export const HUD: React.FC<HUDProps> = ({
  stats,
  activeWeapon,
  styleEvents,
  telepathyFeed,
  lootToasts,
  getChargeLevel,
  isLocked,
  onLockPointer,
  onReturnToMenu,
}) => {
  const currentRankInfo = STYLE_RANK_COLORS[stats.currentStyleRank] || STYLE_RANK_COLORS[StyleRank.DESTRUCTIVE];
  const weaponInfo = WEAPON_REGISTRY[activeWeapon] ?? WEAPON_REGISTRY[WeaponType.PIERCER_REVOLVER];

  const mins = Math.floor(stats.waveTimeRemaining / 60);
  const secs = stats.waveTimeRemaining % 60;
  const timeFormatted = `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  const quotaTotal = stats.totalWaveMonsters > 0 ? stats.totalWaveMonsters : 1;

  return (
    <div id="game-hud" className="absolute inset-0 pointer-events-none select-none z-20 flex flex-col justify-between p-6">
      {/* Low health vignette */}
      {stats.health <= 35 && <div className="absolute inset-0 blood-vignette pointer-events-none animate-pulse" />}

      {/* TOP BAR */}
      <div className="flex items-start justify-between">
        <div className="flex items-center gap-3">
          <div className="bg-[#0b0b14]/90 border-2 border-red-600/60 px-5 py-2">
            <span className="font-mono-code text-xs text-neutral-400 uppercase tracking-widest block">CURRENT WAVE</span>
            <span className="text-3xl font-extrabold text-white tracking-wider italic font-pixel">
              WAVE {stats.wave < 10 ? `0${stats.wave}` : stats.wave}
            </span>
          </div>
          <div className="bg-[#0b0b14]/90 border border-neutral-700 px-4 py-2">
            <span className="font-mono-code text-xs text-neutral-400 uppercase tracking-widest block">TIME REMAINING</span>
            <span className="text-2xl font-bold font-mono-code text-cyan-400">{timeFormatted}</span>
          </div>
        </div>

        {/* Loot toasts */}
        <div className="flex flex-col items-center gap-1">
          {lootToasts.map((t) => (
            <div
              key={t.id}
              className="loot-toast font-mono-code text-sm font-bold px-4 py-1.5 bg-black/85 border-y-2"
              style={{ color: t.color, borderColor: t.color }}
            >
              + {t.text}
            </div>
          ))}
        </div>

        <div className="text-right bg-[#0b0b14]/90 border border-neutral-700 px-5 py-2">
          <span className="font-mono-code text-xs text-neutral-400 uppercase tracking-widest block">TOTAL SCORE</span>
          <span className="text-2xl font-extrabold text-yellow-400 font-mono-code tracking-wider">
            {stats.score.toLocaleString()}
          </span>
        </div>
      </div>

      {/* CENTER: crosshair + charge arc */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
        <div className="relative w-8 h-8 flex items-center justify-center">
          <div className="w-1.5 h-1.5 bg-cyan-400 shadow-[0_0_8px_#00f0ff]" />
          <div className="absolute top-0 w-3 h-0.5 bg-cyan-400/80" />
          <div className="absolute bottom-0 w-3 h-0.5 bg-cyan-400/80" />
          <div className="absolute left-0 w-0.5 h-3 bg-cyan-400/80" />
          <div className="absolute right-0 w-0.5 h-3 bg-cyan-400/80" />
        </div>
        <ChargeArc getChargeLevel={getChargeLevel} />
      </div>

      {/* STYLE METER (right) */}
      <div className="absolute top-24 right-6 flex flex-col items-end gap-2">
        <div className="flex items-center gap-3 bg-[#0c0c14]/95 border-2 border-red-500/50 p-3 shadow-[0_0_25px_rgba(255,0,85,0.2)]">
          <div className={`text-5xl font-black italic tracking-tighter ${currentRankInfo.text} font-pixel chromatic-aberration`}>
            {currentRankInfo.letter}
          </div>
          <div className="flex flex-col text-right">
            <span className={`text-lg font-extrabold uppercase tracking-wider ${currentRankInfo.text}`}>
              {currentRankInfo.label}
            </span>
            <span className="font-mono-code text-xs text-neutral-400">STYLE: {stats.stylePoints} PTS</span>
          </div>
        </div>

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

      {/* TELEPATHY INTERCEPT FEED (left-middle) - real AI comms, never random */}
      <div className="absolute left-6 top-1/3 w-72 flex flex-col gap-1">
        <div className="font-mono-code text-[10px] text-purple-400/80 tracking-[0.3em] uppercase">
          TELEPATHY INTERCEPT // {stats.brainLink}
        </div>
        <div className="font-mono-code text-[10px] text-purple-300/70 tracking-widest uppercase mb-1">
          DOCTRINE: {stats.brainDoctrine}
        </div>
        {telepathyFeed.map((t) => (
          <div
            key={t.id}
            className="telepathy-line font-mono-code text-[11px] leading-tight px-2 py-1 bg-purple-950/40 border-l-2 border-purple-500 text-purple-200"
          >
            {t.text}
          </div>
        ))}
      </div>

      {/* BOTTOM BAR */}
      <div className="flex items-end justify-between">
        {/* Health / shield / stamina */}
        <div className="space-y-3 bg-[#0b0b14]/90 border-2 border-red-600/50 p-4 min-w-[280px]">
          <div>
            <div className="flex justify-between items-baseline mb-1">
              <span className="font-mono-code text-xs text-neutral-400 font-bold uppercase tracking-widest">+ HEALTH</span>
              <span className="text-3xl font-extrabold text-red-500 font-pixel tracking-wider">
                {Math.max(0, Math.round(stats.health))} / {stats.maxHealth}
              </span>
            </div>
            <div className="w-full h-4 bg-neutral-950 border border-neutral-800">
              <div
                className={`h-full transition-all duration-150 ${stats.health > 40 ? 'bg-red-600' : 'bg-red-500 animate-pulse'}`}
                style={{ width: `${Math.max(0, Math.min(100, (stats.health / stats.maxHealth) * 100))}%` }}
              />
              {stats.absorbShield > 0 && (
                <div
                  className="h-1 -mt-1 bg-cyan-400 shadow-[0_0_8px_#00f0ff]"
                  style={{ width: `${Math.min(100, (stats.absorbShield / 50) * 100)}%` }}
                />
              )}
            </div>
          </div>

          <div>
            <div className="flex justify-between items-baseline mb-1">
              <span className="font-mono-code text-xs text-cyan-400 font-bold uppercase tracking-widest">&gt; STAMINA (DASH)</span>
              <span className="font-mono-code text-xs text-cyan-300 font-bold">{stats.dashesAvailable} CHARGES</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {[0, 1, 2].map((idx) => {
                const dashStamina = Math.max(0, Math.min(100, stats.stamina - idx * 100));
                return (
                  <div key={idx} className="h-2.5 bg-neutral-950 border border-neutral-800 overflow-hidden">
                    <div className="h-full bg-cyan-400 transition-all duration-75 shadow-[0_0_6px_#00f0ff]" style={{ width: `${dashStamina}%` }} />
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Controls hint */}
        <div className="font-mono-code text-[10px] text-neutral-500 text-center tracking-widest leading-relaxed">
          HOLD RMB: PULSE x13 | F: DETONATE C4 | G: SUMMON ANGEL<br />
          4/5/6: CRATE WEAPONS | WASD+SHIFT+CTRL: MOVE
        </div>

        {/* Arsenal */}
        <div className="space-y-2 bg-[#0b0b14]/90 border border-neutral-700 p-4 text-right min-w-[280px]">
          <span className="font-mono-code text-xs text-neutral-400 uppercase tracking-widest block">ACTIVE ARSENAL</span>
          <div className="text-2xl font-extrabold text-white tracking-wider italic font-pixel">{weaponInfo.name}</div>
          <div className="font-mono-code text-[10px] text-cyan-400 leading-tight">{weaponInfo.description}</div>

          <div className="flex justify-end gap-2 pt-1 flex-wrap">
            {[
              { slot: '1', type: WeaponType.PIERCER_REVOLVER, label: 'REVOLVER', count: -1 },
              { slot: '2', type: WeaponType.CORE_SHOTGUN, label: 'SHOTGUN', count: -1 },
              { slot: '3', type: WeaponType.NAILGUN, label: 'NAILGUN', count: -1 },
              { slot: '4', type: WeaponType.PULSE_RPG, label: `RPG ${stats.ammoRpg}`, count: stats.ammoRpg },
              { slot: '5', type: WeaponType.PLASMA_GRENADE, label: `NADE ${stats.ammoGrenade}`, count: stats.ammoGrenade },
              { slot: '6', type: WeaponType.C4_CHARGE, label: `C4 ${stats.ammoC4}`, count: stats.ammoC4 },
            ]
              .filter((w) => w.count !== 0)
              .map((w) => (
                <span
                  key={w.slot}
                  className={`px-2 py-0.5 text-[10px] font-mono-code uppercase border ${
                    activeWeapon === w.type
                      ? 'bg-cyan-500 text-black font-bold border-cyan-400 shadow-[0_0_8px_#00f0ff]'
                      : 'bg-black text-neutral-500 border-neutral-800'
                  }`}
                >
                  {w.slot}: {w.label}
                </span>
              ))}
            <span
              className={`px-2 py-0.5 text-[10px] font-mono-code uppercase border ${
                stats.angelCharges > 0
                  ? 'bg-yellow-100 text-black font-bold border-yellow-300 shadow-[0_0_8px_#fff2cc]'
                  : 'bg-black text-neutral-700 border-neutral-900'
              }`}
            >
              G: ANGEL x{stats.angelCharges}
            </span>
          </div>
        </div>
      </div>

      {/* Pause overlay */}
      {!isLocked && (
        <div className="absolute inset-0 bg-black/80 backdrop-blur-sm pointer-events-auto flex items-center justify-center z-50">
          <div className="text-center p-8 bg-[#0e0e18] border-2 border-red-600 chromatic-box max-w-md">
            <h2 className="text-3xl font-extrabold text-red-500 italic mb-2">SIMULATION PAUSED</h2>
            <p className="font-mono-code text-sm text-neutral-300 mb-6">
              Click anywhere or press the button to lock the cursor and resume combat.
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
