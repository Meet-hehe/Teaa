import crypto from 'node:crypto';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  type MessageActionRowComponentBuilder
} from 'discord.js';
import type { EmbedBrandContext } from '../embeds.js';
import type {
  CoinFlipState,
  Connect4State,
  DiceRollState,
  GameSession,
  GameState,
  GuessDifficulty,
  GuessNumberState,
  HangmanState,
  RenderedGameMessage,
  RpsState,
  TicTacToeState,
  TriviaDifficulty,
  TriviaState,
  WordChainState
} from './types.js';
import { HANGMAN_WORDS, TRIVIA_BANK } from './word-banks.js';

const ACCENT_COLOR = 0xb9a1d6;
const SURFACE_COLOR = 0x121218;
const SECONDARY_COLOR = 0x191920;

export function pickRandomItem<T>(items: readonly T[]): T {
  return items[crypto.randomInt(0, items.length)]!;
}

export function shuffleCopy<T>(items: readonly T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

export function parseDiceNotation(raw: string): { count: number; sides: number; notation: string } | null {
  const normalized = raw.trim().toLowerCase() || '1d6';
  const match = normalized.match(/^(\d{0,2})d(\d{1,4})$/);
  if (!match) return null;
  const count = match[1] ? Number.parseInt(match[1], 10) : 1;
  const sides = Number.parseInt(match[2]!, 10);
  if (!Number.isInteger(count) || count < 1 || count > 20) return null;
  if (!Number.isInteger(sides) || sides < 2 || sides > 1000) return null;
  return { count, sides, notation: `${count}d${sides}` };
}

export function rollDiceValues(count: number, sides: number): number[] {
  const rolls: number[] = [];
  for (let i = 0; i < count; i += 1) {
    rolls.push(crypto.randomInt(1, sides + 1));
  }
  return rolls;
}

export function getGuessConfigForDifficulty(difficulty: GuessDifficulty): {
  maxNumber: number;
  maxAttempts: number;
  multiplier: number;
  label: string;
} {
  switch (difficulty) {
    case 'easy':
      return { maxNumber: 50, maxAttempts: 7, multiplier: 1, label: 'Easy (1–50)' };
    case 'hard':
      return { maxNumber: 500, maxAttempts: 10, multiplier: 3, label: 'Hard (1–500)' };
    default:
      return { maxNumber: 100, maxAttempts: 8, multiplier: 2, label: 'Normal (1–100)' };
  }
}

// ── State Constructors ──────────────────────────────────────────────────────

export function createTicTacToeState(
  playerXId: string,
  playerOId: string,
  prev?: Pick<TicTacToeState, 'scoreX' | 'scoreO' | 'draws' | 'roundNumber'>
): TicTacToeState {
  const nextRound = (prev?.roundNumber ?? 0) + 1;
  return {
    kind: 'tictactoe',
    playerXId,
    playerOId,
    board: Array<null>(9).fill(null),
    turn: nextRound % 2 === 1 ? 'X' : 'O',
    winner: null,
    scoreX: prev?.scoreX ?? 0,
    scoreO: prev?.scoreO ?? 0,
    draws: prev?.draws ?? 0,
    roundNumber: nextRound
  };
}

export function createRpsState(playerId: string): RpsState {
  return {
    kind: 'rps',
    playerId,
    roundsPlayed: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    streak: 0,
    bestStreak: 0,
    lastUserPick: null,
    lastBotPick: null,
    lastOutcome: null
  };
}

export function createConnect4State(
  player1Id: string,
  player2Id: string,
  prev?: Pick<Connect4State, 'score1' | 'score2' | 'draws' | 'roundNumber'>
): Connect4State {
  const nextRound = (prev?.roundNumber ?? 0) + 1;
  return {
    kind: 'connect4',
    player1Id,
    player2Id,
    grid: Array.from({ length: 6 }, () => Array<0 | 1 | 2>(7).fill(0)),
    turn: nextRound % 2 === 1 ? 1 : 2,
    winner: null,
    score1: prev?.score1 ?? 0,
    score2: prev?.score2 ?? 0,
    draws: prev?.draws ?? 0,
    roundNumber: nextRound
  };
}

export function createGuessNumberState(
  playerId: string,
  maxNumber?: number,
  explicitSecret?: number,
  difficulty: GuessDifficulty = 'normal'
): GuessNumberState {
  const cfg = getGuessConfigForDifficulty(difficulty);
  const safeMax =
    typeof maxNumber === 'number'
      ? Math.max(10, Math.min(1000, Math.floor(maxNumber)))
      : cfg.maxNumber;
  const maxAttempts =
    typeof maxNumber === 'number'
      ? Math.max(6, Math.ceil(Math.log2(safeMax)) + 2)
      : cfg.maxAttempts;
  const secret =
    typeof explicitSecret === 'number'
      ? Math.max(1, Math.min(safeMax, explicitSecret))
      : crypto.randomInt(1, safeMax + 1);

  return {
    kind: 'guess',
    playerId,
    difficulty,
    maxNumber: safeMax,
    secret,
    attempts: 0,
    maxAttempts,
    lastGuess: null,
    lastHint: `Target range: **1–${safeMax}**. Submit your first guess.`,
    score: 0,
    won: false
  };
}

export function createTriviaState(
  playerId: string,
  rounds = 5,
  difficulty: TriviaDifficulty = 'mixed'
): TriviaState {
  const safeRounds = Math.max(1, Math.min(10, Math.floor(rounds)));
  const pool =
    difficulty === 'mixed'
      ? TRIVIA_BANK
      : TRIVIA_BANK.filter((q) => q.difficulty === difficulty);
  const effectivePool = pool.length >= 1 ? pool : TRIVIA_BANK;

  return {
    kind: 'trivia',
    playerId,
    difficulty,
    questions: shuffleCopy(effectivePool).slice(0, Math.min(safeRounds, effectivePool.length)),
    currentIndex: 0,
    score: 0,
    streak: 0,
    bestStreak: 0,
    answeredCurrent: false,
    lastPickedIndex: null,
    lastWasCorrect: null
  };
}

export function createHangmanState(
  playerId: string,
  explicitWord?: string,
  explicitCategory?: string
): HangmanState {
  const chosen = explicitWord
    ? { word: explicitWord.toUpperCase(), category: explicitCategory ?? 'Custom Word' }
    : pickRandomItem(HANGMAN_WORDS);
  return {
    kind: 'hangman',
    playerId,
    category: chosen.category,
    word: chosen.word.toUpperCase(),
    guessedLetters: [],
    wrongLetters: [],
    maxWrong: 6,
    page: 0,
    won: false,
    lost: false
  };
}

export function createWordChainState(hostId: string, startWord = 'TEAA'): WordChainState {
  const normalized = startWord.trim().toUpperCase().replace(/[^A-Z]/g, '') || 'TEAA';
  return {
    kind: 'wordchain',
    hostId,
    currentWord: normalized,
    usedWords: [normalized],
    participants: [hostId],
    lastPlayerId: null,
    scores: {},
    lastAcceptedBy: null,
    lastNotice: `Chain opened with **${normalized}**. Submit a word starting with **${normalized.at(-1)}**.`
  };
}

export function createCoinFlipState(playerId: string): CoinFlipState {
  const isHeads = crypto.randomInt(0, 2) === 0;
  return {
    kind: 'coinflip',
    playerId,
    lastCall: null,
    lastResult: isHeads ? 'Heads' : 'Tails',
    lastMatched: null,
    headsCount: isHeads ? 1 : 0,
    tailsCount: isHeads ? 0 : 1,
    totalFlips: 1,
    correctCalls: 0,
    streak: 0,
    bestStreak: 0
  };
}

export function createDiceRollState(
  playerId: string,
  count: number,
  sides: number,
  notation: string
): DiceRollState {
  const rolls = rollDiceValues(count, sides);
  return {
    kind: 'dice',
    playerId,
    notation,
    count,
    sides,
    rolls,
    total: rolls.reduce((a, b) => a + b, 0),
    rollNumber: 1
  };
}

// ── State Transitions ───────────────────────────────────────────────────────

const TTT_LINES: readonly [number, number, number][] = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6]
];

export function applyTicTacToeMove(
  state: TicTacToeState,
  userId: string,
  cellIndex: number
): { ok: true; finished: boolean } | { ok: false; error: string } {
  if (state.winner) return { ok: false, error: 'This Tic-Tac-Toe round is already finished.' };
  const expectedPlayerId = state.turn === 'X' ? state.playerXId : state.playerOId;
  if (userId !== expectedPlayerId) {
    return { ok: false, error: `Wait for <@${expectedPlayerId}> (${state.turn}) to play.` };
  }
  if (cellIndex < 0 || cellIndex > 8 || state.board[cellIndex] !== null) {
    return { ok: false, error: 'That square is already occupied.' };
  }

  state.board[cellIndex] = state.turn;
  for (const [a, b, c] of TTT_LINES) {
    if (state.board[a] && state.board[a] === state.board[b] && state.board[a] === state.board[c]) {
      state.winner = state.board[a];
      if (state.winner === 'X') state.scoreX += 1;
      else state.scoreO += 1;
      return { ok: true, finished: true };
    }
  }
  if (state.board.every((cell) => cell !== null)) {
    state.winner = 'draw';
    state.draws += 1;
    return { ok: true, finished: true };
  }
  state.turn = state.turn === 'X' ? 'O' : 'X';
  return { ok: true, finished: false };
}

export function applyRpsRound(
  state: RpsState,
  pick: 'rock' | 'paper' | 'scissors',
  forcedBotPick?: 'rock' | 'paper' | 'scissors'
): void {
  const options: readonly ['rock', 'paper', 'scissors'] = ['rock', 'paper', 'scissors'];
  const botPick = forcedBotPick ?? pickRandomItem(options);
  state.roundsPlayed += 1;
  state.lastUserPick = pick;
  state.lastBotPick = botPick;

  if (pick === botPick) {
    state.draws += 1;
    state.lastOutcome = 'draw';
  } else if (
    (pick === 'rock' && botPick === 'scissors') ||
    (pick === 'paper' && botPick === 'rock') ||
    (pick === 'scissors' && botPick === 'paper')
  ) {
    state.wins += 1;
    state.streak += 1;
    if (state.streak > state.bestStreak) state.bestStreak = state.streak;
    state.lastOutcome = 'win';
  } else {
    state.losses += 1;
    state.streak = 0;
    state.lastOutcome = 'loss';
  }
}

export function applyConnect4Move(
  state: Connect4State,
  userId: string,
  col: number
): { ok: true; finished: boolean } | { ok: false; error: string } {
  if (state.winner) return { ok: false, error: 'This Connect Four round has already finished.' };
  const expectedPlayerId = state.turn === 1 ? state.player1Id : state.player2Id;
  if (userId !== expectedPlayerId) {
    return { ok: false, error: `It is currently <@${expectedPlayerId}>'s turn.` };
  }
  if (col < 0 || col >= 7) return { ok: false, error: 'Invalid column.' };

  let placedRow = -1;
  for (let r = 5; r >= 0; r -= 1) {
    if (state.grid[r]![col] === 0) {
      state.grid[r]![col] = state.turn;
      placedRow = r;
      break;
    }
  }
  if (placedRow === -1) {
    return { ok: false, error: `Column ${col + 1} is already full.` };
  }

  const player = state.turn;
  const dirs: readonly [number, number][] = [
    [0, 1],
    [1, 0],
    [1, 1],
    [1, -1]
  ];
  for (const [dr, dc] of dirs) {
    let count = 1;
    for (const sign of [1, -1]) {
      let nr = placedRow + dr * sign;
      let nc = col + dc * sign;
      while (nr >= 0 && nr < 6 && nc >= 0 && nc < 7 && state.grid[nr]![nc] === player) {
        count += 1;
        nr += dr * sign;
        nc += dc * sign;
      }
    }
    if (count >= 4) {
      state.winner = player;
      if (player === 1) state.score1 += 1;
      else state.score2 += 1;
      return { ok: true, finished: true };
    }
  }

  if (state.grid[0]!.every((cell) => cell !== 0)) {
    state.winner = 'draw';
    state.draws += 1;
    return { ok: true, finished: true };
  }

  state.turn = state.turn === 1 ? 2 : 1;
  return { ok: true, finished: false };
}

export function applyGuessNumberAttempt(
  state: GuessNumberState,
  guess: number
): { ok: true; finished: boolean } | { ok: false; error: string } {
  if (state.won || state.attempts >= state.maxAttempts) {
    return { ok: false, error: 'This guessing round is already complete.' };
  }
  if (!Number.isInteger(guess) || guess < 1 || guess > state.maxNumber) {
    return { ok: false, error: `Enter a whole number between \`1\` and \`${state.maxNumber}\`.` };
  }

  state.attempts += 1;
  state.lastGuess = guess;
  if (guess === state.secret) {
    state.won = true;
    const cfg = getGuessConfigForDifficulty(state.difficulty);
    const remaining = Math.max(1, state.maxAttempts - state.attempts + 1);
    state.score = remaining * 25 * cfg.multiplier;
    state.lastHint = `Exact match! **${guess}** was the secret number (**+${state.score} pts**).`;
    return { ok: true, finished: true };
  }

  const diff = Math.abs(guess - state.secret);
  const direction = guess < state.secret ? 'Too low' : 'Too high';
  const proximity =
    diff <= 3
      ? ' · Boiling hot!'
      : diff <= 10
        ? ' · Very warm'
        : diff <= 25
          ? ' · Warm'
          : ' · Cold';
  if (state.attempts >= state.maxAttempts) {
    state.lastHint = `${direction}. Out of attempts — the secret number was **${state.secret}**.`;
    return { ok: true, finished: true };
  }

  state.lastHint = `${direction} (**${guess}**)${proximity}`;
  return { ok: true, finished: false };
}

export function applyTriviaAnswer(
  state: TriviaState,
  pickedIndex: number
): { ok: true; finished: boolean } | { ok: false; error: string } {
  const question = state.questions[state.currentIndex];
  if (!question) return { ok: false, error: 'No active trivia question.' };
  if (state.answeredCurrent) {
    return { ok: false, error: 'This question has already been answered.' };
  }
  state.answeredCurrent = true;
  state.lastPickedIndex = pickedIndex;
  state.lastWasCorrect = pickedIndex === question.correctIndex;
  if (state.lastWasCorrect) {
    state.streak += 1;
    if (state.streak > state.bestStreak) state.bestStreak = state.streak;
    state.score += 1;
  } else {
    state.streak = 0;
  }
  const isLast = state.currentIndex >= state.questions.length - 1;
  return { ok: true, finished: isLast };
}

export function advanceTriviaQuestion(state: TriviaState): boolean {
  if (state.currentIndex >= state.questions.length - 1) return false;
  state.currentIndex += 1;
  state.answeredCurrent = false;
  state.lastPickedIndex = null;
  state.lastWasCorrect = null;
  return true;
}

export function applyHangmanGuess(
  state: HangmanState,
  rawLetter: string
): { ok: true; finished: boolean } | { ok: false; error: string } {
  if (state.won || state.lost) {
    return { ok: false, error: 'This Hangman round is already finished.' };
  }
  const letter = rawLetter.trim().toUpperCase();
  if (!/^[A-Z]$/.test(letter)) {
    return { ok: false, error: 'Invalid letter.' };
  }
  if (state.guessedLetters.includes(letter)) {
    return { ok: false, error: `Letter **${letter}** was already guessed.` };
  }

  state.guessedLetters.push(letter);
  if (!state.word.includes(letter)) {
    state.wrongLetters.push(letter);
    if (state.wrongLetters.length >= state.maxWrong) {
      state.lost = true;
      return { ok: true, finished: true };
    }
    return { ok: true, finished: false };
  }

  const allRevealed = [...state.word].every((ch) => state.guessedLetters.includes(ch));
  if (allRevealed) {
    state.won = true;
    return { ok: true, finished: true };
  }
  return { ok: true, finished: false };
}

export function applyWordChainSubmission(
  state: WordChainState,
  userId: string,
  rawWord: string
): { ok: true } | { ok: false; error: string } {
  const normalized = rawWord.trim().toUpperCase();
  if (!/^[A-Z]{2,24}$/.test(normalized)) {
    return {
      ok: false,
      error: 'Enter a single alphabetic word (2–24 letters, A–Z only).'
    };
  }
  const expectedStart = state.currentWord.at(-1)!;
  if (!normalized.startsWith(expectedStart)) {
    return {
      ok: false,
      error: `Your word must start with **${expectedStart}** (following **${state.currentWord}**).`
    };
  }
  if (state.usedWords.includes(normalized)) {
    return {
      ok: false,
      error: `**${normalized}** has already been played in this chain.`
    };
  }
  if (state.participants.length >= 2 && state.lastPlayerId === userId) {
    return {
      ok: false,
      error: 'Wait for another participant before your next turn.'
    };
  }

  if (!state.participants.includes(userId)) {
    state.participants.push(userId);
  }
  state.currentWord = normalized;
  state.usedWords.push(normalized);
  state.lastPlayerId = userId;
  state.lastAcceptedBy = userId;
  state.scores[userId] = (state.scores[userId] ?? 0) + 1;
  state.lastNotice = `<@${userId}> played **${normalized}** · Next letter: **${normalized.at(-1)}**`;
  return { ok: true };
}

export function applyCoinFlipCall(
  state: CoinFlipState,
  call: 'Heads' | 'Tails',
  forcedOutcome?: 'Heads' | 'Tails'
): void {
  const outcome: 'Heads' | 'Tails' =
    forcedOutcome ?? (crypto.randomInt(0, 2) === 0 ? 'Heads' : 'Tails');
  state.lastCall = call;
  state.lastResult = outcome;
  state.totalFlips += 1;
  if (outcome === 'Heads') state.headsCount += 1;
  else state.tailsCount += 1;

  if (call === outcome) {
    state.lastMatched = true;
    state.correctCalls += 1;
    state.streak += 1;
    if (state.streak > state.bestStreak) state.bestStreak = state.streak;
  } else {
    state.lastMatched = false;
    state.streak = 0;
  }
}

// ── Rendering Helpers ───────────────────────────────────────────────────────

function footerForSession(
  session: GameSession,
  brand?: EmbedBrandContext
): { text: string; iconURL?: string } {
  const statusLabel =
    session.status === 'expired'
      ? 'Timed out'
      : session.status === 'finished'
        ? 'Completed'
        : 'Live session';
  return {
    text: `Teaa~ · Games · ${statusLabel}`,
    iconURL: brand?.botAvatarUrl || undefined
  };
}

function renderHangmanAscii(wrongCount: number): string {
  const stages = [
    '  +---+\n  |   |\n      |\n      |\n      |\n=========',
    '  +---+\n  |   |\n  O   |\n      |\n      |\n=========',
    '  +---+\n  |   |\n  O   |\n  |   |\n      |\n=========',
    '  +---+\n  |   |\n  O   |\n /|   |\n      |\n=========',
    '  +---+\n  |   |\n  O   |\n /|\\  |\n      |\n=========',
    '  +---+\n  |   |\n  O   |\n /|\\  |\n /    |\n=========',
    '  +---+\n  |   |\n  O   |\n /|\\  |\n / \\  |\n========='
  ];
  return stages[Math.min(stages.length - 1, Math.max(0, wrongCount))]!;
}

export function renderGameMessage(
  session: GameSession,
  brand?: EmbedBrandContext
): RenderedGameMessage {
  const expired = session.status === 'expired';
  const state: GameState = session.state;

  switch (state.kind) {
    case 'tictactoe': {
      const turnUserId = state.turn === 'X' ? state.playerXId : state.playerOId;
      let statusLine = `Turn: <@${turnUserId}> (**${state.turn}**)`;
      if (state.forfeitedById) {
        const winnerId =
          state.forfeitedById === state.playerXId ? state.playerOId : state.playerXId;
        statusLine = `<@${state.forfeitedById}> forfeited — **<@${winnerId}> wins!**`;
      } else if (state.winner === 'draw') {
        statusLine = 'Round ended in a **Draw**.';
      } else if (state.winner === 'X' || state.winner === 'O') {
        const winnerId = state.winner === 'X' ? state.playerXId : state.playerOId;
        statusLine = `**<@${winnerId}> (${state.winner}) wins Round ${state.roundNumber}!**`;
      } else if (expired) {
        statusLine = '_Session timed out due to inactivity._';
      }

      const embed = new EmbedBuilder()
        .setColor(state.winner ? ACCENT_COLOR : expired ? SECONDARY_COLOR : SURFACE_COLOR)
        .setAuthor({
          name: `Teaa~ · Tic-Tac-Toe · Round ${state.roundNumber}`,
          iconURL: brand?.botAvatarUrl || undefined
        })
        .setDescription(
          `**X** <@${state.playerXId}> (\`${state.scoreX}\`)  vs  **O** <@${state.playerOId}> (\`${state.scoreO}\`) · Draws \`${state.draws}\`\n\n${statusLine}`
        )
        .setTimestamp()
        .setFooter(footerForSession(session, brand));

      const roundDone = Boolean(state.winner) || expired;
      const rows: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];
      for (let r = 0; r < 3; r += 1) {
        const row = new ActionRowBuilder<ButtonBuilder>();
        for (let c = 0; c < 3; c += 1) {
          const idx = r * 3 + c;
          const cell = state.board[idx];
          row.addComponents(
            new ButtonBuilder()
              .setCustomId(`sonora:game:${session.id}:move:${idx}`)
              .setLabel(cell ?? '·')
              .setStyle(
                cell === 'X'
                  ? ButtonStyle.Primary
                  : cell === 'O'
                    ? ButtonStyle.Danger
                    : ButtonStyle.Secondary
              )
              .setDisabled(roundDone || cell !== null)
          );
        }
        rows.push(row as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>);
      }

      const controlRow = new ActionRowBuilder<ButtonBuilder>();
      if (state.winner && !expired) {
        controlRow.addComponents(
          new ButtonBuilder()
            .setCustomId(`sonora:game:${session.id}:rematch`)
            .setLabel('Rematch')
            .setStyle(ButtonStyle.Primary),
          new ButtonBuilder()
            .setCustomId(`sonora:game:${session.id}:stop`)
            .setLabel('Close Match')
            .setStyle(ButtonStyle.Secondary)
        );
      } else {
        controlRow.addComponents(
          new ButtonBuilder()
            .setCustomId(`sonora:game:${session.id}:forfeit`)
            .setLabel('Forfeit Match')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(roundDone)
        );
      }
      rows.push(controlRow as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>);

      return { embeds: [embed], components: rows };
    }

    case 'rps': {
      const outcomeText =
        state.lastOutcome === 'win'
          ? 'Victory — you took this round.'
          : state.lastOutcome === 'loss'
            ? 'Teaa~ wins this round.'
            : state.lastOutcome === 'draw'
              ? 'Draw — matched move.'
              : 'Pick **Rock**, **Paper**, or **Scissors** to challenge Teaa~.';

      const embed = new EmbedBuilder()
        .setColor(state.lastOutcome === 'win' ? ACCENT_COLOR : SURFACE_COLOR)
        .setAuthor({ name: 'Teaa~ · Rock Paper Scissors', iconURL: brand?.botAvatarUrl || undefined })
        .setDescription(
          state.lastUserPick
            ? `You picked **${state.lastUserPick.toUpperCase()}** · Teaa~ picked **${state.lastBotPick!.toUpperCase()}**\n${outcomeText}`
            : outcomeText
        )
        .addFields(
          {
            name: 'Scoreboard',
            value: `Wins **${state.wins}** · Losses **${state.losses}** · Draws **${state.draws}**`,
            inline: true
          },
          {
            name: 'Streak',
            value: `Current **${state.streak}** · Best **${state.bestStreak}**`,
            inline: true
          }
        )
        .setTimestamp()
        .setFooter(footerForSession(session, brand));

      const finished = expired || session.status === 'finished';
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`sonora:game:${session.id}:pick:rock`)
          .setLabel('Rock')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(finished),
        new ButtonBuilder()
          .setCustomId(`sonora:game:${session.id}:pick:paper`)
          .setLabel('Paper')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(finished),
        new ButtonBuilder()
          .setCustomId(`sonora:game:${session.id}:pick:scissors`)
          .setLabel('Scissors')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(finished),
        new ButtonBuilder()
          .setCustomId(`sonora:game:${session.id}:rematch`)
          .setLabel('Play Again')
          .setStyle(ButtonStyle.Primary)
          .setDisabled(expired),
        new ButtonBuilder()
          .setCustomId(`sonora:game:${session.id}:stop`)
          .setLabel('End')
          .setStyle(ButtonStyle.Danger)
          .setDisabled(finished)
      );

      return {
        embeds: [embed],
        components: [row as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>]
      };
    }

    case 'connect4': {
      const boardStr = state.grid
        .map((row) =>
          row.map((cell) => (cell === 1 ? '🟣' : cell === 2 ? '⚪' : '⚫')).join(' ')
        )
        .join('\n');
      const headerRow = '1️⃣ 2️⃣ 3️⃣ 4️⃣ 5️⃣ 6️⃣ 7️⃣';
      const turnUserId = state.turn === 1 ? state.player1Id : state.player2Id;

      let statusLine = `Turn: <@${turnUserId}> (${state.turn === 1 ? '🟣' : '⚪'})`;
      if (state.forfeitedById) {
        const winnerId =
          state.forfeitedById === state.player1Id ? state.player2Id : state.player1Id;
        statusLine = `<@${state.forfeitedById}> forfeited — **<@${winnerId}> wins!**`;
      } else if (state.winner === 'draw') {
        statusLine = 'Board full — **Draw**!';
      } else if (state.winner === 1 || state.winner === 2) {
        const winnerId = state.winner === 1 ? state.player1Id : state.player2Id;
        statusLine = `**<@${winnerId}> (${state.winner === 1 ? '🟣' : '⚪'}) connected four!**`;
      } else if (expired) {
        statusLine = '_Session timed out due to inactivity._';
      }

      const embed = new EmbedBuilder()
        .setColor(state.winner ? ACCENT_COLOR : SURFACE_COLOR)
        .setAuthor({
          name: `Teaa~ · Connect Four · Round ${state.roundNumber}`,
          iconURL: brand?.botAvatarUrl || undefined
        })
        .setDescription(
          `🟣 <@${state.player1Id}> (\`${state.score1}\`)  vs  ⚪ <@${state.player2Id}> (\`${state.score2}\`) · Draws \`${state.draws}\`\n${statusLine}\n\n${headerRow}\n${boardStr}`
        )
        .setTimestamp()
        .setFooter(footerForSession(session, brand));

      const roundDone = Boolean(state.winner) || expired;
      const row1 = new ActionRowBuilder<ButtonBuilder>();
      const row2 = new ActionRowBuilder<ButtonBuilder>();
      for (let col = 0; col < 7; col += 1) {
        const full = state.grid[0]![col] !== 0;
        const btn = new ButtonBuilder()
          .setCustomId(`sonora:game:${session.id}:col:${col}`)
          .setLabel(`${col + 1}`)
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(roundDone || full);
        if (col < 4) row1.addComponents(btn);
        else row2.addComponents(btn);
      }

      if (state.winner && !expired) {
        row2.addComponents(
          new ButtonBuilder()
            .setCustomId(`sonora:game:${session.id}:rematch`)
            .setLabel('Rematch')
            .setStyle(ButtonStyle.Primary)
        );
      } else {
        row2.addComponents(
          new ButtonBuilder()
            .setCustomId(`sonora:game:${session.id}:forfeit`)
            .setLabel('Forfeit')
            .setStyle(ButtonStyle.Danger)
            .setDisabled(roundDone)
        );
      }

      return {
        embeds: [embed],
        components: [
          row1 as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>,
          row2 as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>
        ]
      };
    }

    case 'guess': {
      const done = state.won || state.attempts >= state.maxAttempts || expired;
      const diffCfg = getGuessConfigForDifficulty(state.difficulty);
      const embed = new EmbedBuilder()
        .setColor(state.won ? ACCENT_COLOR : SURFACE_COLOR)
        .setAuthor({ name: 'Teaa~ · Guess the Number', iconURL: brand?.botAvatarUrl || undefined })
        .setDescription(
          `${state.lastHint}\n\nClick **Submit Guess** or reply to this message with a number.`
        )
        .addFields(
          { name: 'Difficulty', value: diffCfg.label, inline: true },
          { name: 'Attempts', value: `${state.attempts} / ${state.maxAttempts}`, inline: true },
          {
            name: 'Score / Last',
            value: `${state.score} pts · ${state.lastGuess !== null ? state.lastGuess : '—'}`,
            inline: true
          }
        )
        .setTimestamp()
        .setFooter(footerForSession(session, brand));

      const row1 = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`sonora:game:${session.id}:modal`)
          .setLabel('Submit Guess')
          .setStyle(ButtonStyle.Primary)
          .setDisabled(done),
        new ButtonBuilder()
          .setCustomId(`sonora:game:${session.id}:rematch`)
          .setLabel('Play Again')
          .setStyle(state.won || state.attempts >= state.maxAttempts ? ButtonStyle.Primary : ButtonStyle.Secondary)
          .setDisabled(expired),
        new ButtonBuilder()
          .setCustomId(`sonora:game:${session.id}:stop`)
          .setLabel('End')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(done)
      );

      const diffRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`sonora:game:${session.id}:diff:easy`)
          .setLabel('Easy (1–50)')
          .setStyle(state.difficulty === 'easy' ? ButtonStyle.Primary : ButtonStyle.Secondary)
          .setDisabled(expired || state.attempts > 0 && !done),
        new ButtonBuilder()
          .setCustomId(`sonora:game:${session.id}:diff:normal`)
          .setLabel('Normal (1–100)')
          .setStyle(state.difficulty === 'normal' ? ButtonStyle.Primary : ButtonStyle.Secondary)
          .setDisabled(expired || state.attempts > 0 && !done),
        new ButtonBuilder()
          .setCustomId(`sonora:game:${session.id}:diff:hard`)
          .setLabel('Hard (1–500)')
          .setStyle(state.difficulty === 'hard' ? ButtonStyle.Primary : ButtonStyle.Secondary)
          .setDisabled(expired || state.attempts > 0 && !done)
      );

      return {
        embeds: [embed],
        components: [
          row1 as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>,
          diffRow as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>
        ]
      };
    }

    case 'trivia': {
      const finished = session.status === 'finished';
      const q = state.questions[state.currentIndex];
      if (finished || !q) {
        const pct = Math.round((state.score / Math.max(1, state.questions.length)) * 100);
        const embed = new EmbedBuilder()
          .setColor(ACCENT_COLOR)
          .setAuthor({ name: 'Teaa~ · Trivia Complete', iconURL: brand?.botAvatarUrl || undefined })
          .setTitle(`Score: ${state.score} / ${state.questions.length} (${pct}%)`)
          .setDescription(
            `<@${state.playerId}> completed **${state.difficulty.toUpperCase()}** trivia.`
          )
          .addFields(
            { name: 'Correct Answers', value: `${state.score}`, inline: true },
            { name: 'Best Streak', value: `${state.bestStreak}`, inline: true },
            { name: 'Difficulty', value: state.difficulty, inline: true }
          )
          .setTimestamp()
          .setFooter(footerForSession(session, brand));

        const replayRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(`sonora:game:${session.id}:rematch`)
            .setLabel('Play Again')
            .setStyle(ButtonStyle.Primary)
            .setDisabled(expired)
        );
        return {
          embeds: [embed],
          components: [replayRow as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>]
        };
      }

      const labels = ['A', 'B', 'C', 'D'] as const;
      const choiceLines = q.choices
        .map((c, idx) => {
          const marker = state.answeredCurrent
            ? idx === q.correctIndex
              ? '✓ '
              : idx === state.lastPickedIndex
                ? '✕ '
                : '  '
            : '';
          return `\`${labels[idx]}\` ${marker}${c}`;
        })
        .join('\n');

      const feedback = state.answeredCurrent
        ? state.lastWasCorrect
          ? `\n\n**Correct!** Streak: **${state.streak}**`
          : `\n\nIncorrect — correct answer was **${labels[q.correctIndex]}**.`
        : '';

      const timeoutUnix = Math.floor(session.expiresAtMs / 1000);

      const embed = new EmbedBuilder()
        .setColor(state.answeredCurrent ? ACCENT_COLOR : SURFACE_COLOR)
        .setAuthor({
          name: `Teaa~ · Trivia (${state.currentIndex + 1}/${state.questions.length}) · ${q.category} [${q.difficulty.toUpperCase()}]`,
          iconURL: brand?.botAvatarUrl || undefined
        })
        .setTitle(q.question)
        .setDescription(`${choiceLines}${feedback}`)
        .addFields(
          { name: 'Score', value: `${state.score} pts`, inline: true },
          { name: 'Streak', value: `${state.streak} (Best ${state.bestStreak})`, inline: true },
          { name: 'Timeout', value: `<t:${timeoutUnix}:R>`, inline: true }
        )
        .setTimestamp()
        .setFooter(footerForSession(session, brand));

      const row1 = new ActionRowBuilder<ButtonBuilder>();
      for (let i = 0; i < 4; i += 1) {
        let style = ButtonStyle.Secondary;
        if (state.answeredCurrent) {
          if (i === q.correctIndex) style = ButtonStyle.Success;
          else if (i === state.lastPickedIndex) style = ButtonStyle.Danger;
        }
        row1.addComponents(
          new ButtonBuilder()
            .setCustomId(`sonora:game:${session.id}:ans:${i}`)
            .setLabel(labels[i]!)
            .setStyle(style)
            .setDisabled(state.answeredCurrent || expired)
        );
      }

      const rows: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [
        row1 as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>
      ];

      if (state.answeredCurrent && state.currentIndex < state.questions.length - 1 && !expired) {
        rows.push(
          new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
              .setCustomId(`sonora:game:${session.id}:next`)
              .setLabel('Next Question')
              .setStyle(ButtonStyle.Primary)
          ) as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>
        );
      } else if (!state.answeredCurrent && state.currentIndex === 0 && !expired) {
        const diffRow = new ActionRowBuilder<ButtonBuilder>();
        for (const d of ['easy', 'medium', 'hard', 'mixed'] as TriviaDifficulty[]) {
          diffRow.addComponents(
            new ButtonBuilder()
              .setCustomId(`sonora:game:${session.id}:tdiff:${d}`)
              .setLabel(d[0]!.toUpperCase() + d.slice(1))
              .setStyle(state.difficulty === d ? ButtonStyle.Primary : ButtonStyle.Secondary)
          );
        }
        rows.push(diffRow as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>);
      }

      return { embeds: [embed], components: rows };
    }

    case 'hangman': {
      const done = state.won || state.lost || expired;
      const remaining = Math.max(0, state.maxWrong - state.wrongLetters.length);
      const heartsBar = `${'●'.repeat(remaining)}${'○'.repeat(state.maxWrong - remaining)}  (${remaining}/${state.maxWrong})`;
      const masked = [...state.word]
        .map((ch) => (state.guessedLetters.includes(ch) || state.lost ? ch : '_'))
        .join(' ');
      const statusText = state.won
        ? `Solved! You found **${state.word}**.`
        : state.lost
          ? `Out of attempts — the word was **${state.word}**.`
          : expired
            ? `_Session expired — word was **${state.word}**._`
            : 'Choose a letter below to uncover the hidden word.';

      const embed = new EmbedBuilder()
        .setColor(state.won ? ACCENT_COLOR : SURFACE_COLOR)
        .setAuthor({
          name: `Teaa~ · Hangman · ${state.category}`,
          iconURL: brand?.botAvatarUrl || undefined
        })
        .setDescription(
          `\`\`\`\n${renderHangmanAscii(state.wrongLetters.length)}\n\`\`\`\n**Word:** \`${masked}\`\n**Attempts Left:** ${heartsBar}\n**Wrong:** ${state.wrongLetters.length ? state.wrongLetters.join(', ') : 'None'}\n\n${statusText}`
        )
        .setTimestamp()
        .setFooter(footerForSession(session, brand));

      const alphabetPage0 = 'ABCDEFGHIJKLMNO'.split('');
      const alphabetPage1 = 'PQRSTUVWXYZ'.split('');
      const letters = state.page === 0 ? alphabetPage0 : alphabetPage1;

      const rows: ActionRowBuilder<MessageActionRowComponentBuilder>[] = [];
      for (let i = 0; i < letters.length; i += 5) {
        const chunk = letters.slice(i, i + 5);
        const row = new ActionRowBuilder<ButtonBuilder>();
        for (const letter of chunk) {
          const guessed = state.guessedLetters.includes(letter);
          const style = !guessed
            ? ButtonStyle.Secondary
            : state.word.includes(letter)
              ? ButtonStyle.Success
              : ButtonStyle.Danger;
          row.addComponents(
            new ButtonBuilder()
              .setCustomId(`sonora:game:${session.id}:ltr:${letter}`)
              .setLabel(letter)
              .setStyle(style)
              .setDisabled(done || guessed)
          );
        }
        rows.push(row as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>);
      }

      const navRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`sonora:game:${session.id}:page:${state.page === 0 ? 1 : 0}`)
          .setLabel(state.page === 0 ? 'Letters P–Z' : 'Letters A–O')
          .setStyle(ButtonStyle.Primary)
          .setDisabled(done)
      );
      if (state.won || state.lost) {
        navRow.addComponents(
          new ButtonBuilder()
            .setCustomId(`sonora:game:${session.id}:rematch`)
            .setLabel('Play Again')
            .setStyle(ButtonStyle.Primary)
            .setDisabled(expired)
        );
      } else {
        navRow.addComponents(
          new ButtonBuilder()
            .setCustomId(`sonora:game:${session.id}:forfeit`)
            .setLabel('Reveal & End')
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(done)
        );
      }
      rows.push(navRow as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>);

      return { embeds: [embed], components: rows };
    }

    case 'wordchain': {
      const finished = session.status !== 'active';
      const leaderboard = Object.entries(state.scores)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([uid, pts]) => `<@${uid}>: **${pts}**`)
        .join(' · ');

      const recentWords = state.usedWords.slice(-8).join(' → ');
      const turnHint =
        state.participants.length >= 2 && state.lastPlayerId
          ? `Anyone except <@${state.lastPlayerId}>`
          : 'Open turn';
      const timeoutUnix = Math.floor(session.expiresAtMs / 1000);

      const embed = new EmbedBuilder()
        .setColor(finished ? SECONDARY_COLOR : ACCENT_COLOR)
        .setAuthor({ name: 'Teaa~ · Word Chain', iconURL: brand?.botAvatarUrl || undefined })
        .setDescription(
          `${state.lastNotice}\n\n**Chain History:** \`${recentWords}\``
        )
        .addFields(
          { name: 'Chain Length', value: `${state.usedWords.length} words`, inline: true },
          { name: 'Next Letter', value: `**${state.currentWord.at(-1)!}**`, inline: true },
          { name: 'Next Turn', value: finished ? 'Closed' : `${turnHint} (<t:${timeoutUnix}:R>)`, inline: true },
          { name: 'Scores', value: leaderboard || 'Waiting for first link', inline: false }
        )
        .setTimestamp()
        .setFooter(footerForSession(session, brand));

      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`sonora:game:${session.id}:modal`)
          .setLabel('Submit Word')
          .setStyle(ButtonStyle.Primary)
          .setDisabled(finished),
        ...(session.status === 'finished'
          ? [
              new ButtonBuilder()
                .setCustomId(`sonora:game:${session.id}:rematch`)
                .setLabel('New Chain')
                .setStyle(ButtonStyle.Primary)
            ]
          : [
              new ButtonBuilder()
                .setCustomId(`sonora:game:${session.id}:stop`)
                .setLabel('End Chain')
                .setStyle(ButtonStyle.Secondary)
                .setDisabled(finished)
            ])
      );

      return {
        embeds: [embed],
        components: [row as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>]
      };
    }

    case 'coinflip': {
      const outcomeBanner = state.lastCall
        ? state.lastMatched
          ? `Called **${state.lastCall}** — landed **${state.lastResult}**! Streak **${state.streak}**.`
          : `Called **${state.lastCall}** — landed **${state.lastResult}**. Streak reset.`
        : `<@${state.playerId}> flipped **${state.lastResult}**. Call **Heads** or **Tails** below to build a streak!`;

      const embed = new EmbedBuilder()
        .setColor(state.lastMatched ? ACCENT_COLOR : SURFACE_COLOR)
        .setAuthor({ name: 'Teaa~ · Coin Flip', iconURL: brand?.botAvatarUrl || undefined })
        .setTitle(`Result: ${state.lastResult}`)
        .setDescription(outcomeBanner)
        .addFields(
          {
            name: 'Flip Tally',
            value: `Heads **${state.headsCount}** · Tails **${state.tailsCount}** (${state.totalFlips} total)`,
            inline: true
          },
          {
            name: 'Prediction Streak',
            value: `Current **${state.streak}** · Best **${state.bestStreak}** (${state.correctCalls} hits)`,
            inline: true
          }
        )
        .setTimestamp()
        .setFooter(footerForSession(session, brand));

      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`sonora:game:${session.id}:pick:Heads`)
          .setLabel('Call Heads')
          .setStyle(ButtonStyle.Primary)
          .setDisabled(expired),
        new ButtonBuilder()
          .setCustomId(`sonora:game:${session.id}:pick:Tails`)
          .setLabel('Call Tails')
          .setStyle(ButtonStyle.Primary)
          .setDisabled(expired),
        new ButtonBuilder()
          .setCustomId(`sonora:game:${session.id}:stop`)
          .setLabel('Finish')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(expired)
      );

      return {
        embeds: [embed],
        components: [row as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>]
      };
    }

    case 'dice': {
      const maxDie = Math.max(...state.rolls);
      const minDie = Math.min(...state.rolls);
      const avgDie = (state.total / Math.max(1, state.rolls.length)).toFixed(1);

      const embed = new EmbedBuilder()
        .setColor(ACCENT_COLOR)
        .setAuthor({ name: 'Teaa~ · Dice Roll', iconURL: brand?.botAvatarUrl || undefined })
        .setTitle(`Total: ${state.total} (${state.notation})`)
        .setDescription(
          `<@${state.playerId}> rolled \`${state.notation}\` · Dice: \`[${state.rolls.join(', ')}]\``
        )
        .addFields(
          { name: 'Total', value: `**${state.total}**`, inline: true },
          { name: 'High / Low', value: `\`${maxDie}\` / \`${minDie}\``, inline: true },
          { name: 'Average / Roll #', value: `\`${avgDie}\` · #${state.rollNumber}`, inline: true }
        )
        .setTimestamp()
        .setFooter(footerForSession(session, brand));

      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
          .setCustomId(`sonora:game:${session.id}:reroll`)
          .setLabel(`Reroll ${state.notation}`)
          .setStyle(ButtonStyle.Primary)
          .setDisabled(expired),
        new ButtonBuilder()
          .setCustomId(`sonora:game:${session.id}:preset:1d20`)
          .setLabel('Roll 1d20')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(expired),
        new ButtonBuilder()
          .setCustomId(`sonora:game:${session.id}:preset:2d6`)
          .setLabel('Roll 2d6')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(expired),
        new ButtonBuilder()
          .setCustomId(`sonora:game:${session.id}:dice_modal`)
          .setLabel('Custom Dice')
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(expired)
      );

      return {
        embeds: [embed],
        components: [row as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>]
      };
    }
  }
}

export function buildGuessModal(sessionId: string, maxNumber: number): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(`sonora:game:${sessionId}:guess_submit`)
    .setTitle('Guess the Number')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('guess_value')
          .setLabel(`Enter a number between 1 and ${maxNumber}`)
          .setStyle(TextInputStyle.Short)
          .setPlaceholder('42')
          .setRequired(true)
          .setMaxLength(6)
      )
    );
}

export function buildWordChainModal(sessionId: string, expectedLetter: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(`sonora:game:${sessionId}:wc_submit`)
    .setTitle('Word Chain')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('word_value')
          .setLabel(`Enter a word starting with "${expectedLetter}"`)
          .setStyle(TextInputStyle.Short)
          .setPlaceholder(`${expectedLetter}...`)
          .setRequired(true)
          .setMinLength(2)
          .setMaxLength(24)
      )
    );
}

export function buildDiceModal(sessionId: string): ModalBuilder {
  return new ModalBuilder()
    .setCustomId(`sonora:game:${sessionId}:dice_submit`)
    .setTitle('Custom Dice Notation')
    .addComponents(
      new ActionRowBuilder<TextInputBuilder>().addComponents(
        new TextInputBuilder()
          .setCustomId('dice_value')
          .setLabel('Enter dice expression (e.g. 4d6, 1d20, 3d12)')
          .setStyle(TextInputStyle.Short)
          .setPlaceholder('4d6')
          .setRequired(true)
          .setMinLength(2)
          .setMaxLength(16)
      )
    );
}
