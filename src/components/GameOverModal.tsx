/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ULTRAKINETIC Game Over / Defeat Screen
 */

import React from 'react';
import { RotateCcw, Home, Skull, Zap } from 'lucide-react';
import { PlayerStats } from '../engine/Types';
import { AudioEngine } from '../engine/AudioEngine';

interface GameOverModalProps {
  stats: PlayerStats;
  onRetry: () => void;
  onMainMenu: () => void;
}

export const GameOverModal: React.FC<GameOverModalProps> = ({ stats, onRetry, onMainMenu }) => {
  return (
    <div
      id="game-over-modal"
      className="absolute inset-0 bg-black/90 backdrop-blur-md flex items-center justify-center p-6 z-50 select-none animate-fade-in"
    >
      <div className="relative w-full max-w-xl p-8 bg-[#0d0d16] border-2 border-red-600 chromatic-box shadow-[0_0_60px_rgba(255,0,0,0.4)] text-center">
        {/* Header */}
        <div className="border-b border-red-900/60 pb-6 mb-6">
          <div className="font-mono-code text-xs text-red-500 tracking-[0.3em] uppercase mb-2">
            CRITICAL SYSTEM FAILURE // LIFE SIGNS TERMINATED
          </div>
          <h1
            data-text="YOU ARE DEAD"
            className="text-6xl font-black text-red-600 tracking-tighter italic font-pixel chromatic-aberration glitch-effect"
          >
            YOU ARE DEAD
          </h1>
          <p className="font-mono-code text-xs text-neutral-400 mt-2">
            MANKIND IS DEAD. BLOOD IS FUEL. HELL IS FULL.
          </p>
        </div>

        {/* Stats Grid */}
        <div className="grid grid-cols-2 gap-4 font-mono-code mb-8 text-left">
          <div className="p-3 bg-[#141420] border border-neutral-800">
            <span className="text-xs text-neutral-500 uppercase block">Wave Reached</span>
            <span className="text-2xl font-bold text-white">WAVE {stats.wave}</span>
          </div>

          <div className="p-3 bg-[#141420] border border-neutral-800">
            <span className="text-xs text-neutral-500 uppercase block">Total Score</span>
            <span className="text-2xl font-bold text-yellow-400">{stats.score.toLocaleString()}</span>
          </div>

          <div className="p-3 bg-[#141420] border border-neutral-800">
            <span className="text-xs text-neutral-500 uppercase block">Monsters Slain</span>
            <span className="text-2xl font-bold text-red-400 flex items-center gap-2">
              <Skull className="w-5 h-5 text-red-500" /> {stats.kills}
            </span>
          </div>

          <div className="p-3 bg-[#141420] border border-neutral-800">
            <span className="text-xs text-neutral-500 uppercase block">Headshots</span>
            <span className="text-2xl font-bold text-cyan-400 flex items-center gap-2">
              <Zap className="w-5 h-5 text-cyan-400" /> {stats.headshots}
            </span>
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-col sm:flex-row gap-4 justify-center">
          <button
            type="button"
            onClick={() => {
              AudioEngine.playUIClick();
              onRetry();
            }}
            className="flex-1 py-3.5 px-6 bg-red-600 hover:bg-red-500 text-black font-extrabold text-lg uppercase tracking-wider transition-all duration-150 flex items-center justify-center gap-2 cursor-pointer shadow-[0_0_20px_rgba(255,0,0,0.5)]"
          >
            <RotateCcw className="w-5 h-5" /> RETRY WAVE
          </button>

          <button
            type="button"
            onClick={() => {
              AudioEngine.playUIClick();
              onMainMenu();
            }}
            className="flex-1 py-3.5 px-6 bg-neutral-800 hover:bg-neutral-700 text-neutral-200 font-bold text-sm uppercase tracking-wider transition-all duration-150 flex items-center justify-center gap-2 cursor-pointer border border-neutral-700"
          >
            <Home className="w-4 h-4" /> MAIN MENU
          </button>
        </div>
      </div>
    </div>
  );
};
