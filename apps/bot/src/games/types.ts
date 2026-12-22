import type {
  ActionRowBuilder,
  EmbedBuilder,
  MessageActionRowComponentBuilder,
  ModalBuilder
} from 'discord.js';

export type GameType =
  | 'tictactoe'
  | 'rps'
  | 'connect4'
  | 'guess'
  | 'trivia'
  | 'hangman'
  | 'wordchain'
  | 'coinflip'
  | 'dice';

export type GameStatus = 'active' | 'finished' | 'expired';

export type GuessDifficulty = 'easy' | 'normal' | 'hard';
export type TriviaDifficulty = 'easy' | 'medium' | 'hard' | 'mixed';

export interface TriviaQuestion {
  category: string;
  difficulty: 'easy' | 'medium' | 'hard';
  question: string;
  choices: [string, string, string, string];
  correctIndex: 0 | 1 | 2 | 3;
}

export interface TicTacToeState {
  kind: 'tictactoe';
  playerXId: string;
  playerOId: string;
  board: Array<'X' | 'O' | null>;
  turn: 'X' | 'O';
  winner: 'X' | 'O' | 'draw' | null;
  forfeitedById?: string;
  scoreX: number;
  scoreO: number;
  draws: number;
  roundNumber: number;
}

export interface RpsState {
  kind: 'rps';
  playerId: string;
  roundsPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  streak: number;
  bestStreak: number;
  lastUserPick: 'rock' | 'paper' | 'scissors' | null;
  lastBotPick: 'rock' | 'paper' | 'scissors' | null;
  lastOutcome: 'win' | 'loss' | 'draw' | null;
}

export interface Connect4State {
  kind: 'connect4';
  player1Id: string;
  player2Id: string;
  /** 6 rows x 7 columns (row 0 = top, row 5 = bottom). */
  grid: Array<Array<0 | 1 | 2>>;
  turn: 1 | 2;
  winner: 1 | 2 | 'draw' | null;
  forfeitedById?: string;
  score1: number;
  score2: number;
  draws: number;
  roundNumber: number;
}

export interface GuessNumberState {
  kind: 'guess';
  playerId: string;
  difficulty: GuessDifficulty;
  maxNumber: number;
  secret: number;
  attempts: number;
  maxAttempts: number;
  lastGuess: number | null;
  lastHint: string;
  score: number;
  won: boolean;
}

export interface TriviaState {
  kind: 'trivia';
  playerId: string;
  difficulty: TriviaDifficulty;
  questions: TriviaQuestion[];
  currentIndex: number;
  score: number;
  streak: number;
  bestStreak: number;
  answeredCurrent: boolean;
  lastPickedIndex: number | null;
  lastWasCorrect: boolean | null;
}

export interface HangmanState {
  kind: 'hangman';
  playerId: string;
  category: string;
  word: string;
  guessedLetters: string[];
  wrongLetters: string[];
  maxWrong: number;
  page: 0 | 1;
  won: boolean;
  lost: boolean;
}

export interface WordChainState {
  kind: 'wordchain';
  hostId: string;
  currentWord: string;
  usedWords: string[];
  participants: string[];
  lastPlayerId: string | null;
  scores: Record<string, number>;
  lastAcceptedBy: string | null;
  lastNotice: string;
}

export interface CoinFlipState {
  kind: 'coinflip';
  playerId: string;
  lastCall: 'Heads' | 'Tails' | null;
  lastResult: 'Heads' | 'Tails';
  lastMatched: boolean | null;
  headsCount: number;
  tailsCount: number;
  totalFlips: number;
  correctCalls: number;
  streak: number;
  bestStreak: number;
}

export interface DiceRollState {
  kind: 'dice';
  playerId: string;
  notation: string;
  count: number;
  sides: number;
  rolls: number[];
  total: number;
  rollNumber: number;
}

export type GameState =
  | TicTacToeState
  | RpsState
  | Connect4State
  | GuessNumberState
  | TriviaState
  | HangmanState
  | WordChainState
  | CoinFlipState
  | DiceRollState;

export interface GameSession {
  id: string;
  guildId: string;
  channelId: string;
  messageId: string | null;
  ownerId: string;
  /** Authorized human participant IDs; empty means open to channel approved users (Word Chain). */
  allowedPlayerIds: string[];
  status: GameStatus;
  createdAtMs: number;
  updatedAtMs: number;
  expiresAtMs: number;
  state: GameState;
}

export interface RenderedGameMessage {
  embeds: EmbedBuilder[];
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
  modal?: ModalBuilder;
}
