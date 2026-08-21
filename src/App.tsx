/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ULTRAKINETIC - Master App Entry & State Orchestrator
 */

import React, { useState, useEffect } from 'react';
import { MainMenu } from './components/MainMenu';
import { GameCanvas } from './components/GameCanvas';
import { GameConfig, AudioSettings, VideoSettings, InputSettings } from './engine/Types';
import { AudioEngine } from './engine/AudioEngine';
import { ErrorOverlay } from './ErrorOverlay';

/**
 * BUGFIX: hardened localStorage loading. The old code called JSON.parse directly
 * in useState initializers - corrupted/legacy settings threw at module render
 * time and crashed the whole app with a white screen. We now parse defensively
 * and deep-merge over defaults so missing fields can never produce undefined.
 */
function loadSettings<T extends object>(key: string, defaults: T): T {
  try {
    const saved = localStorage.getItem(key);
    if (!saved) return { ...defaults };
    const parsed = JSON.parse(saved) as Partial<T>;
    return { ...defaults, ...parsed };
  } catch {
    return { ...defaults };
  }
}

const DEFAULT_AUDIO: AudioSettings = {
  masterVolume: 0.8,
  sfxVolume: 0.9,
  musicVolume: 0.6,
  pitchShiftEnabled: true,
};

const DEFAULT_VIDEO: VideoSettings = {
  fov: 88,
  chromaticAberration: true,
  scanlines: true,
  renderScale: 1.0,
  particleDensity: 'HIGH',
  bloomIntensity: 1.0,
};

const DEFAULT_INPUT: InputSettings = {
  mouseSensitivity: 1.0,
  invertY: false,
};

export default function App() {
  const [inGame, setInGame] = useState(false);

  // Settings State with LocalStorage Persistence
  const [audioSettings, setAudioSettings] = useState<AudioSettings>(() =>
    loadSettings('ultrakinetic_audio', DEFAULT_AUDIO)
  );

  const [videoSettings, setVideoSettings] = useState<VideoSettings>(() =>
    loadSettings('ultrakinetic_video', DEFAULT_VIDEO)
  );

  const [inputSettings, setInputSettings] = useState<InputSettings>(() =>
    loadSettings('ultrakinetic_input', DEFAULT_INPUT)
  );

  const [activeConfig, setActiveConfig] = useState<GameConfig>({
    waveDurationMinutes: 2.0,
    initialMonstersCount: 15,
    monsterScalingPerWave: 1.25,
    difficulty: 'STANDARD',
    arenaBiome: 'BRUTALIST',
  });

  const updateAudio = (settings: Partial<AudioSettings>) => {
    setAudioSettings((prev) => {
      const next = { ...prev, ...settings };
      localStorage.setItem('ultrakinetic_audio', JSON.stringify(next));
      AudioEngine.updateSettings(next);
      return next;
    });
  };

  const updateVideo = (settings: Partial<VideoSettings>) => {
    setVideoSettings((prev) => {
      const next = { ...prev, ...settings };
      localStorage.setItem('ultrakinetic_video', JSON.stringify(next));
      return next;
    });
  };

  const updateInput = (settings: Partial<InputSettings>) => {
    setInputSettings((prev) => {
      const next = { ...prev, ...settings };
      localStorage.setItem('ultrakinetic_input', JSON.stringify(next));
      return next;
    });
  };

  const handleStartGame = (config: GameConfig) => {
    setActiveConfig(config);
    setInGame(true);
  };

  const handleReturnToMenu = () => {
    setInGame(false);
  };

  return (
    <main className="relative w-screen h-screen bg-black overflow-hidden select-none">
      <ErrorOverlay />
      {!inGame ? (
        <MainMenu
          onStartGame={handleStartGame}
          audioSettings={audioSettings}
          videoSettings={videoSettings}
          inputSettings={inputSettings}
          onUpdateAudio={updateAudio}
          onUpdateVideo={updateVideo}
          onUpdateInput={updateInput}
        />
      ) : (
        <GameCanvas
          config={activeConfig}
          audioSettings={audioSettings}
          videoSettings={videoSettings}
          inputSettings={inputSettings}
          onReturnToMenu={handleReturnToMenu}
        />
      )}
    </main>
  );
}
