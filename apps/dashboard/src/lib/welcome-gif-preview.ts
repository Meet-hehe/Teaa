import {
  getWelcomeGifProviderLabel,
  validateWelcomeGifUrl,
  type WelcomeGifProvider
} from '@sonora/shared';

export interface WelcomeGifPreviewState {
  status: 'empty' | 'invalid' | 'ready';
  previewUrl: string | null;
  errorMessage: string | null;
  provider: WelcomeGifProvider | null;
  providerLabel: string | null;
  normalizedFromShareUrl: boolean;
  isSharePage: boolean;
  isDirty: boolean;
  canSave: boolean;
  canRemove: boolean;
  isPaused: boolean;
}

/**
 * Computes validated client preview, error feedback, and action button states
 * for the dashboard Welcome GIF editor without emitting unsafe URLs into the DOM.
 */
export function deriveWelcomeGifPreviewState(params: {
  inputUrl: string;
  savedUrl: string | null;
  gifEnabled: boolean;
}): WelcomeGifPreviewState {
  const trimmed = params.inputUrl.trim();
  const saved = params.savedUrl ?? null;
  const canRemove = Boolean(saved || trimmed);
  const isPaused = !params.gifEnabled;

  if (!trimmed) {
    return {
      status: 'empty',
      previewUrl: null,
      errorMessage: null,
      provider: null,
      providerLabel: null,
      normalizedFromShareUrl: false,
      isSharePage: false,
      isDirty: saved !== null,
      canSave: false,
      canRemove,
      isPaused
    };
  }

  const check = validateWelcomeGifUrl(trimmed);
  if (!check.ok) {
    return {
      status: 'invalid',
      previewUrl: null,
      errorMessage: check.reason,
      provider: null,
      providerLabel: null,
      normalizedFromShareUrl: false,
      isSharePage: false,
      isDirty: true,
      canSave: false,
      canRemove,
      isPaused
    };
  }

  return {
    status: 'ready',
    previewUrl: check.url,
    errorMessage: null,
    provider: check.provider,
    providerLabel: getWelcomeGifProviderLabel(check.provider),
    normalizedFromShareUrl: check.normalizedFromShareUrl,
    isSharePage: check.isSharePage,
    isDirty: check.url !== saved,
    canSave: true,
    canRemove,
    isPaused
  };
}
