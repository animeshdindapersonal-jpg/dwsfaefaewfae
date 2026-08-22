/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ULTRAKINETIC Stylized Retro-Brutalist Main Menu & Arena Setup System
 */

import React, { useState } from 'react';
import { Play, Settings, Sliders, Shield, Volume2, Monitor, MousePointer, Info } from 'lucide-react';
import { GameConfig, AudioSettings, VideoSettings, InputSettings } from '../engine/Types';
import { AudioEngine } from '../engine/AudioEngine';

interface MainMenuProps {
  onStartGame: (config: GameConfig) => void;
  audioSettings: AudioSettings;
  videoSettings: VideoSettings;
  inputSettings: InputSettings;
  onUpdateAudio: (settings: Partial<AudioSettings>) => void;
  onUpdateVideo: (settings: Partial<VideoSettings>) => void;
  onUpdateInput: (settings: Partial<InputSettings>) => void;
}

type TabType = 'MAIN' | 'ARENA_SETUP' | 'OPTIONS' | 'GUIDE';
type OptionsSubTab = 'AUDIO' | 'VIDEO' | 'INPUT';

export const MainMenu: React.FC<MainMenuProps> = ({
  onStartGame,
  audioSettings,
  videoSettings,
  inputSettings,
  onUpdateAudio,
  onUpdateVideo,
  onUpdateInput,
}) => {
  const [activeTab, setActiveTab] = useState<TabType>('MAIN');
  const [optionsSubTab, setOptionsSubTab] = useState<OptionsSubTab>('AUDIO');
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [exitRequested, setExitRequested] = useState(false);

  // Custom Arena Configuration State
  const [arenaConfig, setArenaConfig] = useState<GameConfig>({
    waveDurationMinutes: 2.0, // Configurable float value (minutes per wave)
    initialMonstersCount: 15, // Configurable integer value (monsters per wave)
    monsterScalingPerWave: 1.25,
    difficulty: 'STANDARD',
    arenaBiome: 'AUTO',
  });

  const handleStart = () => {
    AudioEngine.init();
    AudioEngine.playUIClick();
    setIsTransitioning(true);
    setTimeout(() => {
      onStartGame(arenaConfig);
    }, 600);
  };

  // EXIT: browsers only allow scripts to close windows they opened, so we
  // attempt window.close() and gracefully fall back to a shutdown screen.
  const handleExit = () => {
    AudioEngine.playUIClick();
    setExitRequested(true);
    try {
      window.close();
    } catch {
      // Fallback message stays visible; user closes the tab manually.
    }
  };

  return (
    <div
      id="main-menu-container"
      className={`relative w-full h-full flex items-center justify-center bg-[#050508] text-white select-none overflow-hidden transition-all duration-700 ${
        isTransitioning ? 'opacity-0 scale-105 filter blur-sm' : 'opacity-100 scale-100'
      }`}
    >
      {/* Background Animated Cyber Grid */}
      <div className="absolute inset-0 bg-[radial-gradient(#ff005515_1px,transparent_1px)] [background-size:24px_24px] pointer-events-none opacity-40" />

      {/* Cyber Corner HUD Decals */}
      <div className="absolute top-6 left-6 font-mono-code text-xs text-red-500/60 tracking-widest pointer-events-none">
        [SYS_VER: ULTRA.0.94] // ENGINE: ACTIVE
      </div>
      <div className="absolute top-6 right-6 font-mono-code text-xs text-cyan-400/60 tracking-widest pointer-events-none">
        BLOOD IS FUEL // HELL IS FULL
      </div>
      <div className="absolute bottom-6 left-6 font-mono-code text-xs text-neutral-500 tracking-widest pointer-events-none">
        WASD: MOVE | SHIFT: DASH | CTRL: SLIDE | L-CLICK: FIRE | R-CLICK: ALT-FIRE
      </div>

      {/* Main Container Modal */}
      <div className="relative z-10 w-full max-w-4xl px-8 py-10 bg-[#0c0c14]/90 border-2 border-red-600/40 chromatic-box backdrop-blur-md rounded-none shadow-[0_0_50px_rgba(255,0,85,0.15)]">
        {/* Title Header */}
        <div className="text-center mb-8 border-b border-red-900/40 pb-6">
          <div className="font-mono-code text-xs text-red-500 font-semibold tracking-[0.3em] uppercase mb-1">
            TERMINAL // PROTOCOL EXECUTION
          </div>
          <h1
            data-text="ULTRAKINETIC"
            className="text-6xl md:text-7xl font-extrabold tracking-tighter text-white glitch-effect italic chromatic-aberration"
          >
            ULTRAKINETIC
          </h1>
          <p className="font-mono-code text-sm text-cyan-400 mt-2 tracking-widest uppercase">
            3D High-Velocity Stylized Arena Shooter
          </p>
        </div>

        {/* Tab 1: MAIN TERMINAL */}
        {activeTab === 'MAIN' && (
          <div id="main-menu-buttons" className="space-y-4 max-w-md mx-auto">
            <button
              id="btn-start-game"
              onClick={handleStart}
              className="group relative w-full py-4 px-6 bg-red-600 hover:bg-red-500 active:bg-red-700 text-black font-extrabold text-xl tracking-wider uppercase transition-all duration-150 flex items-center justify-between shadow-[0_0_20px_rgba(255,0,60,0.5)] cursor-pointer"
            >
              <span className="flex items-center gap-3">
                <Play className="w-6 h-6 fill-current" /> START GAME
              </span>
              <span className="font-mono-code text-xs opacity-75 group-hover:translate-x-1 transition-transform">
                [ENTER SIM] &gt;
              </span>
            </button>

            <button
              id="btn-arena-setup"
              onClick={() => {
                AudioEngine.playUIClick();
                setActiveTab('ARENA_SETUP');
              }}
              className="group w-full py-3.5 px-6 bg-[#161622] hover:bg-[#202030] border border-cyan-500/40 text-cyan-300 font-bold text-lg tracking-wider uppercase transition-all duration-150 flex items-center justify-between cursor-pointer"
            >
              <span className="flex items-center gap-3">
                <Sliders className="w-5 h-5 text-cyan-400" /> ARENA SETUP
              </span>
              <span className="font-mono-code text-xs text-cyan-500/80">[CONFIG] &gt;</span>
            </button>

            <button
              id="btn-options"
              onClick={() => {
                AudioEngine.playUIClick();
                setActiveTab('OPTIONS');
              }}
              className="group w-full py-3.5 px-6 bg-[#161622] hover:bg-[#202030] border border-neutral-700 hover:border-neutral-500 text-neutral-200 font-bold text-lg tracking-wider uppercase transition-all duration-150 flex items-center justify-between cursor-pointer"
            >
              <span className="flex items-center gap-3">
                <Settings className="w-5 h-5 text-neutral-400" /> OPTIONS
              </span>
              <span className="font-mono-code text-xs text-neutral-500">[AUDIO/VIDEO] &gt;</span>
            </button>

            <button
              id="btn-guide"
              onClick={() => {
                AudioEngine.playUIClick();
                setActiveTab('GUIDE');
              }}
              className="group w-full py-3 px-6 bg-[#12121a] hover:bg-[#1a1a24] border border-neutral-800 text-neutral-400 hover:text-white font-medium text-sm tracking-wider uppercase transition-all duration-150 flex items-center justify-between cursor-pointer"
            >
              <span className="flex items-center gap-3">
                <Info className="w-4 h-4" /> WEAPONS &amp; MECHANICS GUIDE
              </span>
              <span className="font-mono-code text-xs">[INFO]</span>
            </button>

            <button
              id="btn-exit"
              onClick={handleExit}
              className="group w-full py-3 px-6 bg-[#12121a] hover:bg-red-950 border border-neutral-800 hover:border-red-700 text-neutral-400 hover:text-red-400 font-medium text-sm tracking-wider uppercase transition-all duration-150 flex items-center justify-between cursor-pointer"
            >
              <span className="flex items-center gap-3">
                <span aria-hidden="true">&#x23FB;</span> EXIT
              </span>
              <span className="font-mono-code text-xs">[TERMINATE]</span>
            </button>
          </div>
        )}

        {/* Shutdown screen shown when the browser blocks scripted window.close() */}
        {exitRequested && (
          <div className="absolute inset-0 z-20 bg-black/95 flex flex-col items-center justify-center gap-4 text-center">
            <div className="font-pixel text-4xl text-red-500 italic chromatic-aberration" data-text="SYSTEM TERMINATED">
              SYSTEM TERMINATED
            </div>
            <p className="font-mono-code text-sm text-neutral-400 max-w-sm">
              SESSION ENDED. YOUR BROWSER BLOCKED AUTOMATIC TAB CLOSE - YOU MAY
              CLOSE THIS TAB MANUALLY.
            </p>
            <button
              type="button"
              onClick={() => setExitRequested(false)}
              className="px-6 py-2 bg-neutral-800 hover:bg-neutral-700 text-neutral-200 font-bold uppercase text-sm cursor-pointer"
            >
              &lt; REBOOT TERMINAL
            </button>
          </div>
        )}

        {/* Tab 2: CUSTOM ARENA SETUP */}
        {activeTab === 'ARENA_SETUP' && (
          <div id="arena-setup-panel" className="space-y-6">
            <div className="flex items-center justify-between border-b border-cyan-900/40 pb-3">
              <h2 className="text-2xl font-extrabold text-cyan-400 tracking-wider flex items-center gap-2">
                <Sliders className="w-6 h-6" /> CUSTOM ARENA CONFIGURATION
              </h2>
              <span className="font-mono-code text-xs text-neutral-400">[PARAMETERS]</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Wave Duration Input/Slider */}
              <div className="p-4 bg-[#141420] border border-cyan-500/20 space-y-3">
                <div className="flex justify-between items-center">
                  <label htmlFor="wave-duration-input" className="font-bold text-sm text-neutral-200 uppercase">
                    Wave Duration (Minutes)
                  </label>
                  <span className="font-mono-code text-lg text-cyan-400 font-bold">
                    {arenaConfig.waveDurationMinutes.toFixed(1)} MIN
                  </span>
                </div>
                <input
                  id="wave-duration-slider"
                  type="range"
                  min="0.5"
                  max="5.0"
                  step="0.5"
                  value={arenaConfig.waveDurationMinutes}
                  onChange={(e) => {
                    setArenaConfig({ ...arenaConfig, waveDurationMinutes: parseFloat(e.target.value) });
                  }}
                  className="w-full accent-cyan-400 cursor-pointer"
                />
                <div className="flex items-center gap-2">
                  <span className="font-mono-code text-xs text-neutral-400">Direct input:</span>
                  <input
                    id="wave-duration-input"
                    type="number"
                    min="0.5"
                    max="10.0"
                    step="0.1"
                    value={arenaConfig.waveDurationMinutes}
                    onChange={(e) => {
                      const val = Math.max(0.5, Math.min(10.0, parseFloat(e.target.value) || 0.5));
                      setArenaConfig({ ...arenaConfig, waveDurationMinutes: val });
                    }}
                    className="w-24 px-2 py-1 bg-black border border-cyan-700 text-cyan-300 font-mono-code text-sm text-center"
                  />
                  <span className="font-mono-code text-xs text-neutral-500">mins / wave</span>
                </div>
              </div>

              {/* Initial Monsters Count Input/Slider */}
              <div className="p-4 bg-[#141420] border border-red-500/20 space-y-3">
                <div className="flex justify-between items-center">
                  <label htmlFor="initial-monsters-input" className="font-bold text-sm text-neutral-200 uppercase">
                    Initial Monsters Count
                  </label>
                  <span className="font-mono-code text-lg text-red-400 font-bold">
                    {arenaConfig.initialMonstersCount} SPAWNS
                  </span>
                </div>
                <input
                  id="initial-monsters-slider"
                  type="range"
                  min="5"
                  max="50"
                  step="1"
                  value={arenaConfig.initialMonstersCount}
                  onChange={(e) => {
                    setArenaConfig({ ...arenaConfig, initialMonstersCount: parseInt(e.target.value, 10) });
                  }}
                  className="w-full accent-red-500 cursor-pointer"
                />
                <div className="flex items-center gap-2">
                  <span className="font-mono-code text-xs text-neutral-400">Direct input:</span>
                  <input
                    id="initial-monsters-input"
                    type="number"
                    min="5"
                    max="100"
                    step="1"
                    value={arenaConfig.initialMonstersCount}
                    onChange={(e) => {
                      const val = Math.max(5, Math.min(100, parseInt(e.target.value, 10) || 5));
                      setArenaConfig({ ...arenaConfig, initialMonstersCount: val });
                    }}
                    className="w-24 px-2 py-1 bg-black border border-red-700 text-red-400 font-mono-code text-sm text-center"
                  />
                  <span className="font-mono-code text-xs text-neutral-500">spawns in Wave 1</span>
                </div>
              </div>

              {/* Difficulty Setting */}
              <div className="p-4 bg-[#141420] border border-neutral-700 space-y-3">
                <label className="font-bold text-sm text-neutral-200 uppercase block">Difficulty Protocol</label>
                <div className="grid grid-cols-3 gap-2">
                  {(['CASUAL', 'STANDARD', 'VIOLENT'] as const).map((diff) => (
                    <button
                      key={diff}
                      type="button"
                      onClick={() => setArenaConfig({ ...arenaConfig, difficulty: diff })}
                      className={`py-2 text-xs font-bold uppercase transition-colors cursor-pointer border ${
                        arenaConfig.difficulty === diff
                          ? 'bg-red-600 text-black border-red-500'
                          : 'bg-[#181824] text-neutral-400 border-neutral-700 hover:border-neutral-500'
                      }`}
                    >
                      {diff}
                    </button>
                  ))}
                </div>
              </div>

              {/* Biome Atmosphere */}
              <div className="p-4 bg-[#141420] border border-neutral-700 space-y-3">
                <label className="font-bold text-sm text-neutral-200 uppercase block">Procedural Biome</label>
                <div className="grid grid-cols-2 gap-2">
                  {(['AUTO', 'FLOATING_ISLES', 'TITAN_YARD', 'HELIX_RING', 'MAGMA_SPINE', 'GLASS_LABYRINTH'] as const).map((biome) => (
                    <button
                      key={biome}
                      type="button"
                      onClick={() => setArenaConfig({ ...arenaConfig, arenaBiome: biome })}
                      className={`py-2 text-xs font-bold uppercase transition-colors cursor-pointer border ${
                        arenaConfig.arenaBiome === biome
                          ? 'bg-cyan-500 text-black border-cyan-400'
                          : 'bg-[#181824] text-neutral-400 border-neutral-700 hover:border-neutral-500'
                      }`}
                    >
                      {biome.replace('_', ' ')}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex justify-between pt-4 border-t border-neutral-800">
              <button
                type="button"
                onClick={() => {
                  AudioEngine.playUIClick();
                  setActiveTab('MAIN');
                }}
                className="px-6 py-2 bg-neutral-800 hover:bg-neutral-700 text-neutral-200 font-bold uppercase text-sm cursor-pointer"
              >
                &lt; BACK TO MENU
              </button>
              <button
                type="button"
                onClick={handleStart}
                className="px-8 py-2 bg-red-600 hover:bg-red-500 text-black font-extrabold uppercase text-sm tracking-wider cursor-pointer shadow-[0_0_15px_rgba(255,0,60,0.4)]"
              >
                APPLY &amp; DEPLOY SIMULATION &gt;
              </button>
            </div>
          </div>
        )}

        {/* Tab 3: OPTIONS MENU */}
        {activeTab === 'OPTIONS' && (
          <div id="options-panel" className="space-y-6">
            <div className="flex items-center justify-between border-b border-neutral-700 pb-3">
              <h2 className="text-2xl font-extrabold text-neutral-100 tracking-wider flex items-center gap-2">
                <Settings className="w-6 h-6 text-neutral-400" /> SYSTEM SETTINGS
              </h2>
              {/* Sub-tabs */}
              <div className="flex gap-1">
                {(['AUDIO', 'VIDEO', 'INPUT'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => {
                      AudioEngine.playUIClick();
                      setOptionsSubTab(tab);
                    }}
                    className={`px-4 py-1 text-xs font-bold uppercase border cursor-pointer ${
                      optionsSubTab === tab
                        ? 'bg-red-600 text-black border-red-500'
                        : 'bg-[#141420] text-neutral-400 border-neutral-700 hover:text-white'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>
            </div>

            {/* Audio Settings */}
            {optionsSubTab === 'AUDIO' && (
              <div className="space-y-4 max-w-xl mx-auto">
                <div className="p-4 bg-[#141420] border border-neutral-800 space-y-2">
                  <div className="flex justify-between text-sm font-bold">
                    <span>Master Volume</span>
                    <span className="font-mono-code text-cyan-400">{Math.round(audioSettings.masterVolume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={audioSettings.masterVolume}
                    onChange={(e) => onUpdateAudio({ masterVolume: parseFloat(e.target.value) })}
                    className="w-full accent-red-500 cursor-pointer"
                  />
                </div>

                <div className="p-4 bg-[#141420] border border-neutral-800 space-y-2">
                  <div className="flex justify-between text-sm font-bold">
                    <span>SFX Volume</span>
                    <span className="font-mono-code text-cyan-400">{Math.round(audioSettings.sfxVolume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={audioSettings.sfxVolume}
                    onChange={(e) => onUpdateAudio({ sfxVolume: parseFloat(e.target.value) })}
                    className="w-full accent-cyan-400 cursor-pointer"
                  />
                </div>

                <div className="p-4 bg-[#141420] border border-neutral-800 space-y-2">
                  <div className="flex justify-between text-sm font-bold">
                    <span>Music Synth Volume</span>
                    <span className="font-mono-code text-cyan-400">{Math.round(audioSettings.musicVolume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={audioSettings.musicVolume}
                    onChange={(e) => onUpdateAudio({ musicVolume: parseFloat(e.target.value) })}
                    className="w-full accent-cyan-400 cursor-pointer"
                  />
                </div>
              </div>
            )}

            {/* Video Settings */}
            {optionsSubTab === 'VIDEO' && (
              <div className="space-y-4 max-w-xl mx-auto">
                <div className="p-4 bg-[#141420] border border-neutral-800 space-y-2">
                  <div className="flex justify-between text-sm font-bold">
                    <span>Field of View (FOV)</span>
                    <span className="font-mono-code text-cyan-400">{videoSettings.fov}°</span>
                  </div>
                  <input
                    type="range"
                    min="75"
                    max="110"
                    step="1"
                    value={videoSettings.fov}
                    onChange={(e) => onUpdateVideo({ fov: parseInt(e.target.value, 10) })}
                    className="w-full accent-red-500 cursor-pointer"
                  />
                </div>

                <div className="flex items-center justify-between p-4 bg-[#141420] border border-neutral-800">
                  <span className="font-bold text-sm">Chromatic Aberration &amp; Glitch Shaders</span>
                  <input
                    type="checkbox"
                    checked={videoSettings.chromaticAberration}
                    onChange={(e) => onUpdateVideo({ chromaticAberration: e.target.checked })}
                    className="w-5 h-5 accent-red-500 cursor-pointer"
                  />
                </div>

                <div className="flex items-center justify-between p-4 bg-[#141420] border border-neutral-800">
                  <span className="font-bold text-sm">Retro CRT Scanlines Overlay</span>
                  <input
                    type="checkbox"
                    checked={videoSettings.scanlines}
                    onChange={(e) => onUpdateVideo({ scanlines: e.target.checked })}
                    className="w-5 h-5 accent-red-500 cursor-pointer"
                  />
                </div>
              </div>
            )}

            {/* Input Settings */}
            {optionsSubTab === 'INPUT' && (
              <div className="space-y-4 max-w-xl mx-auto">
                <div className="p-4 bg-[#141420] border border-neutral-800 space-y-2">
                  <div className="flex justify-between text-sm font-bold">
                    <span>Mouse Look Sensitivity</span>
                    <span className="font-mono-code text-cyan-400">{inputSettings.mouseSensitivity.toFixed(2)}x</span>
                  </div>
                  <input
                    type="range"
                    min="0.2"
                    max="3.0"
                    step="0.05"
                    value={inputSettings.mouseSensitivity}
                    onChange={(e) => onUpdateInput({ mouseSensitivity: parseFloat(e.target.value) })}
                    className="w-full accent-cyan-400 cursor-pointer"
                  />
                </div>

                <div className="flex items-center justify-between p-4 bg-[#141420] border border-neutral-800">
                  <span className="font-bold text-sm">Invert Y-Axis</span>
                  <input
                    type="checkbox"
                    checked={inputSettings.invertY}
                    onChange={(e) => onUpdateInput({ invertY: e.target.checked })}
                    className="w-5 h-5 accent-cyan-400 cursor-pointer"
                  />
                </div>
              </div>
            )}

            <div className="pt-4 border-t border-neutral-800 flex justify-start">
              <button
                type="button"
                onClick={() => {
                  AudioEngine.playUIClick();
                  setActiveTab('MAIN');
                }}
                className="px-6 py-2 bg-neutral-800 hover:bg-neutral-700 text-neutral-200 font-bold uppercase text-sm cursor-pointer"
              >
                &lt; BACK TO MENU
              </button>
            </div>
          </div>
        )}

        {/* Tab 4: GUIDE */}
        {activeTab === 'GUIDE' && (
          <div id="guide-panel" className="space-y-6">
            <div className="flex items-center justify-between border-b border-neutral-700 pb-3">
              <h2 className="text-2xl font-extrabold text-neutral-100 tracking-wider flex items-center gap-2">
                <Shield className="w-6 h-6 text-red-500" /> TACTICAL COMBAT MANUAL
              </h2>
              <span className="font-mono-code text-xs text-red-500">[BLOOD PROTOCOL]</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 font-mono-code text-xs text-neutral-300">
              <div className="p-4 bg-[#141420] border border-red-500/30 space-y-2">
                <div className="text-red-400 font-bold text-sm uppercase">1. Blood is Fuel</div>
                <p>
                  You do not regenerate health over time. Fresh blood from close-range kills (&lt; 7m) instantly restores health. Stay aggressive!
                </p>
              </div>

              <div className="p-4 bg-[#141420] border border-cyan-500/30 space-y-2">
                <div className="text-cyan-400 font-bold text-sm uppercase">2. Movement &amp; Dashes</div>
                <p>
                  Dashing (Shift) grants brief invulnerability frames. Sliding (Ctrl/C) allows fast ducking and momentum preservation. Right-Click unleashes each weapon's Alt-Fire.
                </p>
              </div>

              <div className="p-4 bg-[#141420] border border-yellow-500/30 space-y-2">
                <div className="text-yellow-400 font-bold text-sm uppercase">3. Style Meter</div>
                <p>
                  Chain quick kills, headshots, aerial shots, and slide attacks to boost your Style Rank up to ULTRAKILL for maximum score.
                </p>
              </div>
            </div>

            <div className="pt-4 border-t border-neutral-800 flex justify-start">
              <button
                type="button"
                onClick={() => {
                  AudioEngine.playUIClick();
                  setActiveTab('MAIN');
                }}
                className="px-6 py-2 bg-neutral-800 hover:bg-neutral-700 text-neutral-200 font-bold uppercase text-sm cursor-pointer"
              >
                &lt; BACK TO MENU
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
