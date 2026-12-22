import type { Message } from 'discord.js';
import { parseConfig } from '@sonora/shared';
import { describe, expect, it, vi } from 'vitest';
import { processTextCommand, type PrefixCommandBackend } from '../src/prefix-commands.js';
import { isUnknownMessageReferenceError, safeMessageReply } from '../src/safe-reply.js';

describe('Safe Message Reply & processTextCommand Crash Prevention', () => {
  it('detects Discord 50035 MESSAGE_REFERENCE_UNKNOWN_MESSAGE and 10008 Unknown Message errors', () => {
    const err50035 = Object.assign(
      new Error('Invalid Form Body\ndata.message_reference[MESSAGE_REFERENCE_UNKNOWN_MESSAGE]: Unknown message'),
      { code: 50035 }
    );
    const err10008 = Object.assign(new Error('Unknown Message'), { code: 10008 });
    const err50007 = Object.assign(new Error('Cannot send messages to this user'), { code: 50007 });

    expect(isUnknownMessageReferenceError(err50035)).toBe(true);
    expect(isUnknownMessageReferenceError(err10008)).toBe(true);
    expect(isUnknownMessageReferenceError(err50007)).toBe(false);
  });

  it('falls back once to channel.send without messageReference on 50035/10008 without duplicating replies', async () => {
    const channelSend = vi.fn(async () => ({ id: 'sent-fallback-1' }));
    const err50035 = Object.assign(
      new Error('Invalid Form Body\nMESSAGE_REFERENCE_UNKNOWN_MESSAGE: Unknown message'),
      { code: 50035 }
    );
    const replyFn = vi.fn(async () => {
      throw err50035;
    });

    const msg = {
      reply: replyFn,
      channel: { send: channelSend }
    } as unknown as Message;

    const result = await safeMessageReply(msg, {
      content: 'Hello',
      reply: { messageReference: 'deleted-msg-id' },
      messageReference: 'deleted-msg-id'
    });

    expect(result).toEqual({ id: 'sent-fallback-1' });
    expect(replyFn).toHaveBeenCalledTimes(1);
    expect(channelSend).toHaveBeenCalledTimes(1);
    expect(channelSend).toHaveBeenCalledWith({ content: 'Hello' });
  });

  it('never throws or retries infinitely if both reply and channel.send fail', async () => {
    const channelSend = vi.fn(async () => {
      throw Object.assign(new Error('Missing Permissions'), { code: 50013 });
    });
    const replyFn = vi.fn(async () => {
      throw Object.assign(new Error('Unknown Message'), { code: 10008 });
    });

    const msg = {
      reply: replyFn,
      channel: { send: channelSend }
    } as unknown as Message;

    const warnMock = vi.fn();
    const res = await safeMessageReply(msg, { content: 'Test' }, warnMock);
    expect(res).toBeNull();
    expect(replyFn).toHaveBeenCalledTimes(1);
    expect(channelSend).toHaveBeenCalledTimes(1);
    expect(warnMock).toHaveBeenCalledTimes(1);
  });

  it('never crashes processTextCommand when handler throws and ctx.reply also fails', async () => {
    const config = parseConfig({
      NODE_ENV: 'test',
      DISCORD_OWNER_IDS: '100',
      ALLOWED_GUILD_IDS: 'g-1',
      COMMAND_PREFIX: '$'
    });

    const failingBackend = {
      isBotReady: () => true,
      getGuildPrefix: () => '$',
      getSession: vi.fn(async () => {
        throw new Error('Transient backend error');
      })
    } as unknown as PrefixCommandBackend;

    const throwingReply = vi.fn(async () => {
      throw Object.assign(new Error('MESSAGE_REFERENCE_UNKNOWN_MESSAGE'), { code: 50035 });
    });

    const handled = await processTextCommand(
      {
        guildId: 'g-1',
        guildName: 'Studio',
        channelId: 'c-1',
        userId: '200',
        userRoleIds: [],
        userVoiceChannelId: null,
        botVoiceChannelId: null,
        content: '$play after hours',
        reply: throwingReply
      },
      failingBackend,
      config
    );

    expect(handled).toBe(true);
    expect(throwingReply).toHaveBeenCalledTimes(1);
  });
});
