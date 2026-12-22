/**
 * Teaa~ Audio Pipeline — Equalizer Presets & Validation
 *
 * Provides Studio, Bass, Vocal, Treble, and Flat equalizer band configurations
 * with input validation and clipping prevention.
 */

export type EqPreset = 'studio' | 'bass' | 'vocal' | 'treble' | 'flat';

export interface EqualizerBand {
  band: number;
  gain: number;
}

export const MIN_BAND_GAIN = -0.25;
export const MAX_BAND_GAIN = 1.0;

/**
 * Creates 15 neutral bands (0-14) with gain = 0.0.
 */
function createNeutralBands(): EqualizerBand[] {
  return Array.from({ length: 15 }, (_, band) => ({ band, gain: 0.0 }));
}

/**
 * Pre-configured, studio-calibrated EQ presets.
 */
export const EQ_PRESETS: Record<EqPreset, EqualizerBand[]> = {
  studio: createNeutralBands(),
  flat: createNeutralBands(),
  bass: [
    { band: 0, gain: 0.25 },
    { band: 1, gain: 0.20 },
    { band: 2, gain: 0.15 },
    { band: 3, gain: 0.10 },
    { band: 4, gain: 0.05 },
    { band: 5, gain: 0.0 },
    { band: 6, gain: 0.0 },
    { band: 7, gain: 0.0 },
    { band: 8, gain: 0.0 },
    { band: 9, gain: 0.0 },
    { band: 10, gain: 0.0 },
    { band: 11, gain: 0.0 },
    { band: 12, gain: 0.0 },
    { band: 13, gain: 0.0 },
    { band: 14, gain: 0.0 }
  ],
  vocal: [
    { band: 0, gain: -0.05 },
    { band: 1, gain: -0.05 },
    { band: 2, gain: -0.05 },
    { band: 3, gain: 0.0 },
    { band: 4, gain: 0.05 },
    { band: 5, gain: 0.10 },
    { band: 6, gain: 0.15 },
    { band: 7, gain: 0.20 },
    { band: 8, gain: 0.15 },
    { band: 9, gain: 0.10 },
    { band: 10, gain: 0.05 },
    { band: 11, gain: 0.0 },
    { band: 12, gain: 0.0 },
    { band: 13, gain: 0.0 },
    { band: 14, gain: 0.0 }
  ],
  treble: [
    { band: 0, gain: 0.0 },
    { band: 1, gain: 0.0 },
    { band: 2, gain: 0.0 },
    { band: 3, gain: 0.0 },
    { band: 4, gain: 0.0 },
    { band: 5, gain: 0.0 },
    { band: 6, gain: 0.0 },
    { band: 7, gain: 0.0 },
    { band: 8, gain: 0.0 },
    { band: 9, gain: 0.05 },
    { band: 10, gain: 0.10 },
    { band: 11, gain: 0.15 },
    { band: 12, gain: 0.20 },
    { band: 13, gain: 0.25 },
    { band: 14, gain: 0.20 }
  ]
};

/**
 * Validates and resolves an EQ preset string.
 */
export function parseEqPreset(input: string): EqPreset | null {
  const normalized = input.trim().toLowerCase() as EqPreset;
  if (normalized in EQ_PRESETS) {
    return normalized;
  }
  return null;
}

/**
 * Validates and clamps custom band gain inputs to prevent clipping distortion (-0.25 to +1.0).
 */
export function sanitizeBands(bands: readonly EqualizerBand[]): EqualizerBand[] {
  const result = createNeutralBands();
  for (const b of bands) {
    if (typeof b.band === 'number' && b.band >= 0 && b.band <= 14 && typeof b.gain === 'number') {
      const clampedGain = Math.max(MIN_BAND_GAIN, Math.min(MAX_BAND_GAIN, b.gain));
      result[b.band] = { band: b.band, gain: clampedGain };
    }
  }
  return result;
}

/**
 * Calculates a conservative gain normalization multiplier (0.75 to 1.0) to prevent digital clipping
 * when positive band boosts are applied to high-amplitude tracks.
 */
export function computeEqHeadroomFactor(bands: readonly EqualizerBand[]): number {
  let maxBoost = 0;
  for (const b of bands) {
    if (typeof b.gain === 'number' && b.gain > maxBoost) {
      maxBoost = b.gain;
    }
  }
  if (maxBoost <= 0) return 1.0; // Studio/Flat neutral presets maintain 100% output
  return Math.max(0.75, Number((1.0 / (1.0 + maxBoost * 0.5)).toFixed(3)));
}
