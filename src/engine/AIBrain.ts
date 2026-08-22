/**
 * @license
 * SPDX-License: Apache-2.0
 * ULTRAKINETIC AI Brain Bridge
 *
 * The tactical brain runs in Python (PyScript/Pyodide, ai/brain.py) when the
 * runtime is available, with an identical-contract TypeScript LocalBrain as a
 * zero-downtime fallback. Both consume the same snapshot and produce the same
 * typed order set - the game can never find itself brainless.
 *
 * Brain ticks run at 2 Hz, fully off the hot render path, and every returned
 * telepathy line is GROUNDED in the decision that produced it (never random).
 */

export type BrainMode = 'BOOTING' | 'PYTHON' | 'LOCAL';

export interface BrainSnapshot {
  tick: number;
  wave: number;
  playerHp: number;
  playerMaxHp: number;
  playerWeapon: string;
  shotsByWeapon: Record<string, number>;
  dashCount: number;
  damageTakenEvents: number;
  killsTotal: number;
  killsLast10s: number;
  engagementDistance: number; // EWMA of range at fire time
  monstersAlive: number;
  monstersByChassis: Record<string, number>;
  timeAlive: number;
  waveArchetype: string;
}

export interface BrainOrder {
  doctrine: string;
  reason: string;
  spawnBias: Record<string, number>;
  lootBias: Record<string, number>;
  aggression: number; // 0..1 -> music intensity / pressure
  telepathy: Array<{ message: string }>;
}

/* ------------------------------- TS fallback ------------------------------- */

interface PlayerFeatures {
  preferredRange: number; // EWMA
  dashRate: number; // dashes per second
  weaponAffinity: Record<string, number>;
  aggression: number; // kills/sec trend
  fragility: number; // damage taken events per second
}

const FEATURES_KEY = 'ultrakinetic_brain_features_v1';

export class LocalBrain {
  private features: PlayerFeatures = {
    preferredRange: 12,
    dashRate: 0,
    weaponAffinity: {},
    aggression: 0,
    fragility: 0,
  };
  private lastKills = 0;
  private lastDamageTaken = 0;
  private lastDash = 0;
  private lastDoctrine = '';
  private lastTickAt = 0;

  constructor(private persist: boolean) {
    if (persist) {
      try {
        const raw = localStorage.getItem(FEATURES_KEY);
        if (raw) this.features = { ...this.features, ...(JSON.parse(raw) as Partial<PlayerFeatures>) };
      } catch {
        /* fresh model */
      }
    }
  }

  public tick(snap: BrainSnapshot): BrainOrder {
    const dt = Math.max(0.25, snap.timeAlive - this.lastTickAt || 1);
    this.lastTickAt = snap.timeAlive;

    // --- feature updates (EWMA) ---
    const totalShots = Object.values(snap.shotsByWeapon).reduce((a, b) => a + b, 0) || 1;
    this.features.preferredRange =
      this.features.preferredRange * 0.85 + snap.engagementDistance * 0.15;
    this.features.dashRate =
      this.features.dashRate * 0.85 + ((snap.dashCount - this.lastDash) / dt) * 0.15;
    this.features.aggression =
      this.features.aggression * 0.85 + ((snap.killsTotal - this.lastKills) / dt) * 0.15;
    this.features.fragility =
      this.features.fragility * 0.85 + ((snap.damageTakenEvents - this.lastDamageTaken) / dt) * 0.15;
    for (const [w, count] of Object.entries(snap.shotsByWeapon)) {
      this.features.weaponAffinity[w] = (this.features.weaponAffinity[w] ?? 0) + count / totalShots * 0.1;
    }
    this.lastKills = snap.killsTotal;
    this.lastDamageTaken = snap.damageTakenEvents;
    this.lastDash = snap.dashCount;

    if (this.persist) {
      try {
        localStorage.setItem(FEATURES_KEY, JSON.stringify(this.features));
      } catch {
        /* storage full - model stays in memory */
      }
    }

    // --- counter-doctrine selection (grounded, rule-based, deterministic) ---
    let doctrine = 'BALANCED PRESSURE';
    let reason = 'baseline observation';
    const spawnBias: Record<string, number> = {
      RUSHER: 1, MARKSMAN: 1, SAPPER: 1, FLYER: 1, BRUTE: 1, QUEEN: 1,
    };
    const lootBias: Record<string, number> = {};

    if (this.features.dashRate > 0.45) {
      doctrine = 'AERIAL DENIAL';
      reason = `player evades ${this.features.dashRate.toFixed(2)} dashes/s -> sappers + crossfire`;
      spawnBias.SAPPER = 2.4;
      spawnBias.MARKSMAN = 1.6;
      spawnBias.RUSHER = 0.7;
    } else if (this.features.preferredRange > 16) {
      doctrine = 'CLOSING VECTOR';
      reason = `engagement range ${this.features.preferredRange.toFixed(1)}m -> rushers + flyers close the gap`;
      spawnBias.RUSHER = 2.0;
      spawnBias.FLYER = 1.7;
      spawnBias.MARKSMAN = 0.5;
    } else if (this.features.preferredRange < 6) {
      doctrine = 'KILLBOX';
      reason = `player brawls at ${this.features.preferredRange.toFixed(1)}m -> kiting marksmen + brutes`;
      spawnBias.MARKSMAN = 2.0;
      spawnBias.BRUTE = 1.5;
      spawnBias.RUSHER = 0.8;
    } else if (this.features.fragility > 0.35) {
      doctrine = 'BLOOD FRENZY';
      reason = `player bleeds ${this.features.fragility.toFixed(2)} hits/s -> overwhelm while wounded`;
      spawnBias.RUSHER = 1.7;
      spawnBias.FLYER = 1.4;
      lootBias.MEDKIT = 1.8; // mercy bias keeps runs alive -> longer fights
    } else if (this.features.aggression > 1.1) {
      doctrine = 'TERROR RESPONSE';
      reason = `kill tempo ${this.features.aggression.toFixed(2)}/s -> queens feed bodies to the grinder`;
      spawnBias.QUEEN = 2.2;
      spawnBias.BRUTE = 1.4;
    }

    // loot support: whatever the player leans on, keep the opposite tools coming
    const leansShotgun = (this.features.weaponAffinity['CORE_SHOTGUN'] ?? 0) > 0.45;
    if (leansShotgun) {
      lootBias.PULSE_RPG = 1.5;
      lootBias.PLASMA_GRENADE = 1.4;
    }
    if (snap.playerHp < 35) lootBias.MEDKIT = 2.2;

    const telepathy: Array<{ message: string }> = [];
    if (doctrine !== this.lastDoctrine) {
      this.lastDoctrine = doctrine;
      telepathy.push({ message: `DOCTRINE SHIFT: ${doctrine} - ${reason.toUpperCase()}` });
    }
    if (snap.monstersAlive === 0 && snap.wave > 1) {
      telepathy.push({ message: 'HIVEMIND: SECTOR EMPTY - REDEPLOYING BROOD' });
    }

    const aggression = Math.max(
      0.25,
      Math.min(1, this.features.aggression * 0.5 + snap.killsLast10s * 0.1)
    );

    return { doctrine, reason, spawnBias, lootBias, aggression, telepathy };
  }
}

/* ------------------------------- bridge ------------------------------- */

type PyTick = (snapshotJson: string) => string;

export class AIBrain {
  public mode: BrainMode = 'BOOTING';
  public doctrine = 'OBSERVING';
  public lastReason = '';
  public lastOrder: BrainOrder | null = null;
  public ticks = 0;

  private localBrain: LocalBrain;
  private pyTick: PyTick | null = null;
  private bootDeadline: number;

  constructor(persist = true, bootTimeoutMs = 45000) {
    this.localBrain = new LocalBrain(persist);
    this.bootDeadline = performance.now() + bootTimeoutMs;
    this.probePython();
  }

  /** Poll for the Python runtime; PyScript loads asynchronously. */
  private probePython(): void {
    const check = () => {
      const candidate = (window as unknown as Record<string, unknown>).pyTick;
      if (typeof candidate === 'function') {
        this.pyTick = candidate as PyTick;
        this.mode = 'PYTHON';
        return;
      }
      if (performance.now() > this.bootDeadline) {
        this.mode = 'LOCAL'; // CDN unreachable/offline -> local brain
        return;
      }
      setTimeout(check, 1200);
    };
    check();
  }

  /** Force local mode (used by tests / blocked-CDN environments). */
  public forceLocal(): void {
    this.mode = 'LOCAL';
    this.pyTick = null;
  }

  public tick(snapshot: BrainSnapshot): BrainOrder {
    this.ticks++;

    if (this.pyTick) {
      try {
        const raw = this.pyTick(JSON.stringify(snapshot));
        const order = JSON.parse(raw) as BrainOrder;
        this.mode = 'PYTHON';
        this.doctrine = order.doctrine;
        this.lastReason = order.reason;
        this.lastOrder = order;
        return order;
      } catch (err) {
        // Python hiccup: degrade gracefully to the local brain for this tick.
        console.warn('[AIBrain] python tick failed, falling back locally:', err);
        this.pyTick = null;
        this.mode = 'LOCAL';
      }
    }

    const order = this.localBrain.tick(snapshot);
    this.doctrine = order.doctrine;
    this.lastReason = order.reason;
    this.lastOrder = order;
    return order;
  }

  public get linkLabel(): string {
    return this.mode === 'PYTHON' ? 'NEURAL LINK (PYTHON)' : this.mode === 'LOCAL' ? 'LOCAL LINK' : 'LINKING...';
  }
}
