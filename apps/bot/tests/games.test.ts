import { describe, expect, it, vi } from 'vitest';
import { parseConfig } from '@sonora/shared';
import {
  advanceTriviaQuestion,
  applyCoinFlipCall,
  applyConnect4Move,
  applyGuessNumberAttempt,
  applyHangmanGuess,
  applyRpsRound,
  applyTicTacToeMove,
  applyTriviaAnswer,
  applyWordChainSubmission,
  createCoinFlipState,
  createConnect4State,
  createDiceRollState,
  createGuessNumberState,
  createHangmanState,
  createRpsState,
  createTicTacToeState,
  createTriviaState,
  createWordChainState,
  parseDiceNotation,
  renderGameMessage
} from '../src/games/engines.js';
import { GameSessionManager } from '../src/games/session-manager.js';

function createTestConfig() {
  return parseConfig({
    NODE_ENV: 'test',
    DISCORD_OWNER_IDS: 'u1',
    ALLOWED_USER_IDS: 'u1,u2,u3',
    ALLOWED_GUILD_IDS: 'g1'
  });
}

describe('Interactive Discord Games Suite (Polished & Gameplay Upgraded)', () => {
  it('runs Tic-Tac-Toe, Connect Four, and RPS with streaks and series rematch scoring', () => {
    const ttt = createTicTacToeState('u1', 'u2');
    expect(applyTicTacToeMove(ttt, 'u2', 0).ok).toBe(false);
    expect(applyTicTacToeMove(ttt, 'u1', 0)).toEqual({ ok: true, finished: false });
    expect(applyTicTacToeMove(ttt, 'u2', 3)).toEqual({ ok: true, finished: false });
    expect(applyTicTacToeMove(ttt, 'u1', 1)).toEqual({ ok: true, finished: false });
    expect(applyTicTacToeMove(ttt, 'u2', 4)).toEqual({ ok: true, finished: false });
    expect(applyTicTacToeMove(ttt, 'u1', 2)).toEqual({ ok: true, finished: true });
    expect(ttt.winner).toBe('X');
    expect(ttt.scoreX).toBe(1);

    const tttRematch = createTicTacToeState('u1', 'u2', ttt);
    expect(tttRematch.roundNumber).toBe(2);
    expect(tttRematch.turn).toBe('O');
    expect(tttRematch.scoreX).toBe(1);

    const c4 = createConnect4State('u1', 'u2');
    expect(applyConnect4Move(c4, 'u1', 0).ok).toBe(true);
    expect(applyConnect4Move(c4, 'u2', 1).ok).toBe(true);
    expect(applyConnect4Move(c4, 'u1', 0).ok).toBe(true);
    expect(applyConnect4Move(c4, 'u2', 1).ok).toBe(true);
    expect(applyConnect4Move(c4, 'u1', 0).ok).toBe(true);
    expect(applyConnect4Move(c4, 'u2', 1).ok).toBe(true);
    expect(applyConnect4Move(c4, 'u1', 0)).toEqual({ ok: true, finished: true });
    expect(c4.winner).toBe(1);
    expect(c4.score1).toBe(1);

    const rps = createRpsState('u1');
    applyRpsRound(rps, 'rock', 'scissors');
    applyRpsRound(rps, 'rock', 'scissors');
    expect(rps.wins).toBe(2);
    expect(rps.streak).toBe(2);
    expect(rps.bestStreak).toBe(2);
    applyRpsRound(rps, 'paper', 'scissors');
    expect(rps.streak).toBe(0);
    expect(rps.bestStreak).toBe(2);
  });

  it('handles Guess difficulty/scoring, Trivia streaks/difficulty, Hangman categories, Word Chain, Coin Flip streaks, and Dice', () => {
    const guess = createGuessNumberState('u1', undefined, 250, 'hard');
    expect(guess.maxNumber).toBe(500);
    expect(applyGuessNumberAttempt(guess, 200)).toEqual({ ok: true, finished: false });
    expect(guess.lastHint).toContain('Too low');
    expect(applyGuessNumberAttempt(guess, 250)).toEqual({ ok: true, finished: true });
    expect(guess.won).toBe(true);
    expect(guess.score).toBeGreaterThan(0);

    const trivia = createTriviaState('u1', 2, 'easy');
    expect(trivia.questions.every((q) => q.difficulty === 'easy')).toBe(true);
    const correctIdx = trivia.questions[0]!.correctIndex;
    expect(applyTriviaAnswer(trivia, correctIdx)).toEqual({ ok: true, finished: false });
    expect(trivia.score).toBe(1);
    expect(trivia.streak).toBe(1);
    expect(advanceTriviaQuestion(trivia)).toBe(true);
    expect(applyTriviaAnswer(trivia, 0).finished).toBe(true);

    const hangman = createHangmanState('u1', 'BASS', 'Instruments');
    expect(hangman.category).toBe('Instruments');
    expect(applyHangmanGuess(hangman, 'b')).toEqual({ ok: true, finished: false });
    expect(applyHangmanGuess(hangman, 'a')).toEqual({ ok: true, finished: false });
    expect(applyHangmanGuess(hangman, 's')).toEqual({ ok: true, finished: true });
    expect(hangman.won).toBe(true);

    const chain = createWordChainState('u1', 'SONORA');
    expect(applyWordChainSubmission(chain, 'u1', 'ACOUSTIC')).toEqual({ ok: true });
    expect(applyWordChainSubmission(chain, 'u2', 'CADENCE')).toEqual({ ok: true });
    expect(applyWordChainSubmission(chain, 'u2', 'ECHO').ok).toBe(false);
    expect(applyWordChainSubmission(chain, 'u1', 'ECHO')).toEqual({ ok: true });
    expect(applyWordChainSubmission(chain, 'u2', 'ACOUSTIC').ok).toBe(false);

    const coin = createCoinFlipState('u1');
    applyCoinFlipCall(coin, 'Heads', 'Heads');
    applyCoinFlipCall(coin, 'Tails', 'Tails');
    expect(coin.correctCalls).toBe(2);
    expect(coin.streak).toBe(2);
    expect(coin.bestStreak).toBe(2);
    applyCoinFlipCall(coin, 'Heads', 'Tails');
    expect(coin.streak).toBe(0);
    expect(coin.bestStreak).toBe(2);

    const parsedDice = parseDiceNotation('3d8');
    expect(parsedDice).toEqual({ count: 3, sides: 8, notation: '3d8' });
    const dice = createDiceRollState('u1', 3, 8, '3d8');
    expect(dice.rolls).toHaveLength(3);
    expect(dice.total).toBe(dice.rolls.reduce((a, b) => a + b, 0));
  });

  it('enforces multi-session isolation, rematch authorization, idle timeouts, and message deletion cleanup', async () => {
    const config = createTestConfig();
    const editSpy = vi.fn(async () => undefined);
    const manager = new GameSessionManager(config, () => undefined, undefined, {
      editMessage: editSpy
    });

    try {
      const s1 = manager.createSession({
        guildId: 'g1',
        channelId: 'c1',
        ownerId: 'u1',
        allowedPlayerIds: ['u1', 'u2'],
        state: createTicTacToeState('u1', 'u2'),
        ttlMs: 5000
      });
      manager.attachMessageId(s1.id, 'msg-1');

      const s2 = manager.createSession({
        guildId: 'g1',
        channelId: 'c1',
        ownerId: 'u3',
        allowedPlayerIds: ['u3'],
        state: createHangmanState('u3', 'SONORA'),
        ttlMs: 5000
      });
      manager.attachMessageId(s2.id, 'msg-2');

      expect(manager.getActiveSessionCount()).toBe(2);
      expect(manager.authorizeUser(s1, 'u3')).toContain('not a participant');
      expect(manager.authorizeUser(s1, 'u2')).toBeNull();

      // Finish s1 & test Rematch button interaction
      const tttState = s1.state as ReturnType<typeof createTicTacToeState>;
      applyTicTacToeMove(tttState, 'u1', 0);
      applyTicTacToeMove(tttState, 'u2', 3);
      applyTicTacToeMove(tttState, 'u1', 1);
      applyTicTacToeMove(tttState, 'u2', 4);
      applyTicTacToeMove(tttState, 'u1', 2);
      s1.status = 'finished';

      const rematchReply = vi.fn(async () => undefined);
      const rematchUpdate = vi.fn(async () => undefined);
      await manager.handleButtonInteraction({
        customId: `sonora:game:${s1.id}:rematch`,
        user: { id: 'u2' },
        member: { roles: [] },
        reply: rematchReply,
        update: rematchUpdate
      } as never);
      expect(rematchUpdate).toHaveBeenCalledTimes(1);
      expect(s1.status).toBe('active');
      expect((s1.state as ReturnType<typeof createTicTacToeState>).roundNumber).toBe(2);

      // Verify render disables buttons once expired and every rendered game has unique custom_ids
      await manager.expireSession(s1.id);
      expect(s1.status).toBe('expired');
      expect(editSpy).toHaveBeenCalledTimes(1);
      const renderedExpired = renderGameMessage(s1);
      expect(renderedExpired.embeds[0]?.data.footer?.text).toContain('Timed out');

      const sampleStates = [
        createTicTacToeState('u1', 'u2'),
        createRpsState('u1'),
        createConnect4State('u1', 'u2'),
        createGuessNumberState('u1'),
        createTriviaState('u1', 3),
        createHangmanState('u1', 'SONORA'),
        createWordChainState('u1', 'SONORA'),
        createCoinFlipState('u1'),
        createDiceRollState('u1', 2, 6, '2d6')
      ];
      for (const sample of sampleStates) {
        const renderedSample = renderGameMessage({
          id: 'sample',
          guildId: 'g1',
          channelId: 'c1',
          messageId: null,
          ownerId: 'u1',
          allowedPlayerIds: ['u1', 'u2'],
          status: 'active',
          createdAtMs: Date.now(),
          updatedAtMs: Date.now(),
          expiresAtMs: Date.now() + 60_000,
          state: sample
        });
        const ids = renderedSample.components.flatMap((row) =>
          ((row.toJSON() as { components?: Array<{ custom_id?: string }> }).components ?? [])
            .map((c) => c.custom_id)
            .filter((v): v is string => Boolean(v))
        );
        expect(new Set(ids).size, `Duplicate custom_ids in ${sample.kind}`).toBe(ids.length);
      }

      // Deleted message cleans up remaining session immediately
      expect(manager.handleMessageDeleted('msg-2')).toBe(true);
      expect(manager.getSession(s2.id)).toBeNull();
    } finally {
      manager.destroyAll();
    }
  });
});
