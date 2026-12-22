import type { Message } from 'discord.js';
import { sanitizeErrorMessage } from '@sonora/shared';

function extractErrorCode(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'number' && Number.isFinite(code) ? code : null;
}

/**
 * Returns true when Discord rejected a reply because the referenced message was deleted
 * or no longer exists (`10008` Unknown Message or `50035` MESSAGE_REFERENCE_UNKNOWN_MESSAGE).
 */
export function isUnknownMessageReferenceError(err: unknown): boolean {
  const code = extractErrorCode(err);
  if (code === 10008) return true;
  if (code === 50035) {
    const msg = err instanceof Error ? err.message : String(err);
    const raw =
      err && typeof err === 'object' && 'rawError' in err
        ? JSON.stringify((err as { rawError?: unknown }).rawError ?? '')
        : '';
    const combined = `${msg} ${raw}`.toLowerCase();
    if (
      combined.includes('message_reference_unknown_message') ||
      combined.includes('unknown message') ||
      combined.includes('message_reference')
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Safely replies to a Discord message. If the referenced message was deleted (`50035` / `10008`),
 * retries once as a normal channel message without `message_reference`.
 * Never throws on recoverable Discord API errors or produces duplicate replies.
 */
export async function safeMessageReply(
  message: Message,
  payload: Record<string, unknown>,
  logWarn: (msg: string) => void = (msg) => console.warn(`[Teaa~ REPLY] ${msg}`)
): Promise<unknown> {
  try {
    return await message.reply(payload as Parameters<Message['reply']>[0]);
  } catch (err) {
    const code = extractErrorCode(err);
    if (isUnknownMessageReferenceError(err)) {
      const ch = message.channel as { send?: (p: unknown) => Promise<unknown> } | null | undefined;
      if (ch && typeof ch.send === 'function') {
        const cleanPayload = { ...payload };
        delete cleanPayload.reply;
        delete cleanPayload.messageReference;
        try {
          return await ch.send(cleanPayload);
        } catch (fallbackErr) {
          const fallbackCode = extractErrorCode(fallbackErr);
          logWarn(`Fallback channel.send failed (code=${fallbackCode ?? 'n/a'}): ${sanitizeErrorMessage(fallbackErr)}`);
          return null;
        }
      }
      return null;
    }
    logWarn(`Message reply failed (code=${code ?? 'n/a'}): ${sanitizeErrorMessage(err)}`);
    return null;
  }
}
