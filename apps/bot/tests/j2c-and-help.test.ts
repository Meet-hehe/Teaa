import { describe, expect, it } from 'vitest';
import { resolveTextCommandDefinition } from '../src/command-registry.js';

describe('Help Center & Command Registry Accuracy', () => {
  it('resolves active community commands in command-registry and rejects removed ones', () => {
    expect(resolveTextCommandDefinition('j2c')).toBeNull();
    expect(resolveTextCommandDefinition('ticket')).toBeNull();
    expect(resolveTextCommandDefinition('tickets')).toBeNull();
    expect(resolveTextCommandDefinition('suggest')?.category).toBe('general');
    expect(resolveTextCommandDefinition('logs')?.category).toBe('configuration');
    expect(resolveTextCommandDefinition('ghostping')?.category).toBe('fun');
  });

  it('validates button emoji payloads for all 9 Temp VC control buttons', async () => {
    const { buildTempVcControlPanelPayload } = await import('../src/expansion/temp-vc-controls.js');
    const payload = buildTempVcControlPanelPayload('$');
    expect(payload.components).toHaveLength(2);

    const row1Buttons = payload.components[0]?.components.map((c) => c.toJSON()) as any[];
    const row2Buttons = payload.components[1]?.components.map((c) => c.toJSON()) as any[];
    const allButtons = [...row1Buttons, ...row2Buttons];

    expect(allButtons).toHaveLength(9);
    for (const button of allButtons) {
      expect(button.emoji).toBeDefined();
      expect(button.emoji.name).toBeDefined();
      expect(typeof button.emoji.name).toBe('string');
      // Ensure no zero-width joiner \u200D composite sequence
      expect(button.emoji.name).not.toContain('\u200d');
    }

    const unhideBtn = allButtons.find((b) => b.custom_id === 'sonora:tempvc:unhide');
    expect(unhideBtn?.emoji?.name).toBe('🌐');
  });

  it('resolves custom application emojis when configured and falls back to Unicode emojis safely', async () => {
    const { resolveTempVcButtonEmoji } = await import('../src/expansion/temp-vc-controls.js');

    // 1. Fallback when no custom ID set
    expect(resolveTempVcButtonEmoji('lock')).toBe('🔒');
    expect(resolveTempVcButtonEmoji('unhide')).toBe('🌐');
    expect(resolveTempVcButtonEmoji('limit')).toBe('🎛️');

    // 2. Custom emoji ID resolution when brand contains custom emoji ID
    const customResolved = resolveTempVcButtonEmoji('lock', {
      customEmojis: { j2c_lock: '123456789012345678' }
    });
    expect(customResolved).toEqual({ id: '123456789012345678', name: 'j2c_lock' });
  });

  it('serializes exact custom application emoji payloads for all 9 Discord buttons when configured', async () => {
    const { buildTempVcControlPanelPayload } = await import('../src/expansion/temp-vc-controls.js');
    const customBrand = {
      customEmojis: {
        j2c_lock: '1585025938712699005',
        j2c_unlock: '1585025943309651998',
        j2c_hide: '1585025946937725089',
        j2c_unhide: '1585025952755359835',
        j2c_claim: '1585025957092266215',
        j2c_rename: '1585025961475182622',
        j2c_limit: '1585025969176183005',
        j2c_kick: '1585025973232083008',
        j2c_info: '1585025978353061888'
      }
    };

    const payload = buildTempVcControlPanelPayload('$', customBrand);
    const row1 = payload.components[0]!.components.map((c) => c.toJSON()) as any[];
    const row2 = payload.components[1]!.components.map((c) => c.toJSON()) as any[];
    const all = [...row1, ...row2];

    expect(all).toHaveLength(9);
    for (const btn of all) {
      expect(btn.emoji).toBeDefined();
      expect(btn.emoji.id).toMatch(/^\d{17,20}$/);
      expect(btn.emoji.name).toMatch(/^j2c_/);
    }
  });
});
