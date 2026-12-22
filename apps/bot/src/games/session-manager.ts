import crypto from 'node:crypto';
import {
  MessageFlags,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Message,
  type ModalSubmitInteraction,
  type User
} from 'discord.js';
import { evaluatePlaybackPermission } from '@sonora/music-core';
import type { SonoraConfig } from '@sonora/shared';
import { resolveDiscordUserByArg, tokenizeCommandArgs } from '../arg-parser.js';
import { buildErrorEmbed, type EmbedBrandContext } from '../embeds.js';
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
  buildDiceModal,
  buildGuessModal,
  buildWordChainModal,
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
  renderGameMessage,
  rollDiceValues
} from './engines.js';
import type {
  GameSession,
  GameState,
  GameType,
  GuessDifficulty,
  TriviaDifficulty
} from './types.js';

export const GAME_IDLE_TTL_MS = 10 * 60 * 1000;

export interface GameMessageEditor {
  editMessage(
    channelId: string,
    messageId: string,
    payload: { embeds: ReturnType<typeof renderGameMessage>['embeds']; components: ReturnType<typeof renderGameMessage>['components'] }
  ): Promise<void>;
}

/**
 * Shared multi-session game registry enforcing private allowlists, participant isolation,
 * idle timeouts, deleted-message cleanup, and Discord component routing (`sonora:game:*`).
 */
export class GameSessionManager {
  private readonly sessions = new Map<string, GameSession>();
  private readonly timeoutTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly inFlightSessions = new Set<string>();

  constructor(
    private readonly config: SonoraConfig,
    private readonly getBrand: () => EmbedBrandContext | undefined,
    private readonly getDjRoleId?: (guildId: string) => string | null,
    private readonly editor?: GameMessageEditor,
    private readonly getAllowedUserIds?: (guildId: string) => string[]
  ) {}

  getSession(sessionId: string): GameSession | null {
    return this.sessions.get(sessionId) ?? null;
  }

  getActiveSessionCount(): number {
    let count = 0;
    for (const s of this.sessions.values()) {
      if (s.status === 'active') count += 1;
    }
    return count;
  }

  createSession(params: {
    guildId: string;
    channelId: string;
    ownerId: string;
    allowedPlayerIds: string[];
    state: GameState;
    ttlMs?: number;
  }): GameSession {
    const now = Date.now();
    const id = crypto.randomBytes(5).toString('hex');
    const ttl = params.ttlMs ?? GAME_IDLE_TTL_MS;
    const session: GameSession = {
      id,
      guildId: params.guildId,
      channelId: params.channelId,
      messageId: null,
      ownerId: params.ownerId,
      allowedPlayerIds: params.allowedPlayerIds,
      status: 'active',
      createdAtMs: now,
      updatedAtMs: now,
      expiresAtMs: now + ttl,
      state: params.state
    };
    this.sessions.set(id, session);
    this.armTimer(id, ttl);
    return session;
  }

  attachMessageId(sessionId: string, messageId: string): void {
    const session = this.sessions.get(sessionId);
    if (session) {
      session.messageId = messageId;
    }
  }

  handleMessageDeleted(messageId: string): boolean {
    for (const [id, session] of this.sessions.entries()) {
      if (session.messageId === messageId) {
        this.destroySession(id);
        return true;
      }
    }
    return false;
  }

  handleGuildMemberLeft(guildId: string, userId: string): void {
    for (const [id, session] of this.sessions.entries()) {
      if (session.guildId !== guildId || session.status !== 'active') continue;
      if (
        (session.state.kind === 'tictactoe' || session.state.kind === 'connect4') &&
        session.allowedPlayerIds.includes(userId)
      ) {
        session.state.forfeitedById = userId;
        session.status = 'finished';
        this.clearTimer(id);
        if (session.messageId && this.editor) {
          const rendered = renderGameMessage(session, this.getBrand());
          void this.editor
            .editMessage(session.channelId, session.messageId, {
              embeds: rendered.embeds,
              components: rendered.components
            })
            .catch(() => {});
        }
      }
    }
  }

  destroySession(sessionId: string): void {
    this.clearTimer(sessionId);
    this.sessions.delete(sessionId);
  }

  destroyAll(): void {
    for (const id of [...this.timeoutTimers.keys()]) {
      this.clearTimer(id);
    }
    this.sessions.clear();
  }

  async expireSession(sessionId: string): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    this.clearTimer(sessionId);
    if (session.status === 'active') {
      session.status = 'expired';
      if (session.messageId && this.editor) {
        const rendered = renderGameMessage(session, this.getBrand());
        await this.editor
          .editMessage(session.channelId, session.messageId, {
            embeds: rendered.embeds,
            components: rendered.components
          })
          .catch(() => {});
      }
    }
    // Keep finished/expired metadata briefly or prune old sessions cleanly
    setTimeout(() => {
      const current = this.sessions.get(sessionId);
      if (current && current.status !== 'active') {
        this.sessions.delete(sessionId);
      }
    }, 60_000).unref?.();
  }

  authorizeUser(session: GameSession, userId: string, userRoleIds: string[] = []): string | null {
    const baseAccess = evaluatePlaybackPermission({
      userId,
      guildId: session.guildId,
      userRoleIds,
      ownerIds: this.config.discord.ownerIds,
      allowedUserIds: this.getAllowedUserIds?.(session.guildId) ?? this.config.discord.allowedUserIds,
      allowedGuildIds: this.config.discord.allowedGuildIds,
      djRoleId: this.getDjRoleId?.(session.guildId) ?? null
    });
    if (!baseAccess.allowed) {
      return baseAccess.reason;
    }

    if (session.allowedPlayerIds.length > 0 && !session.allowedPlayerIds.includes(userId)) {
      return 'You are not a participant in this active game session.';
    }
    return null;
  }

  async startGame(params: {
    guildId: string | null;
    channelId: string | null;
    userId: string;
    roleIds: string[];
    subcommand: GameType;
    opponent?: User | null;
    rpsPick?: 'rock' | 'paper' | 'scissors';
    guessDifficulty?: GuessDifficulty;
    guessMax?: number;
    triviaRounds?: number;
    triviaDifficulty?: TriviaDifficulty;
    wordchainStart?: string;
    coinCall?: 'Heads' | 'Tails';
    diceNotation?: string;
    send: (payload: {
      embeds: ReturnType<typeof renderGameMessage>['embeds'];
      components?: ReturnType<typeof renderGameMessage>['components'];
      ephemeral?: boolean;
    }) => Promise<string | null>;
  }): Promise<void> {
    const brand = this.getBrand();
    if (!params.guildId || !params.channelId) {
      await params.send({
        ephemeral: true,
        embeds: [
          buildErrorEmbed(
            'Server Required',
            'Games can only be started inside an approved Discord server channel.',
            brand
          )
        ]
      });
      return;
    }

    const access = evaluatePlaybackPermission({
      userId: params.userId,
      guildId: params.guildId,
      userRoleIds: params.roleIds,
      ownerIds: this.config.discord.ownerIds,
      allowedUserIds: this.getAllowedUserIds?.(params.guildId) ?? this.config.discord.allowedUserIds,
      allowedGuildIds: this.config.discord.allowedGuildIds,
      djRoleId: this.getDjRoleId?.(params.guildId) ?? null
    });

    if (!access.allowed) {
      await params.send({
        ephemeral: true,
        embeds: [buildErrorEmbed('Access Denied', access.reason, brand)]
      });
      return;
    }

    const sub = params.subcommand;
    let state: GameState;
    let allowedPlayerIds: string[] = [params.userId];

    if (sub === 'tictactoe' || sub === 'connect4') {
      const opponent = params.opponent;
      if (!opponent) {
        await params.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Opponent Required',
              `Mention a server member to challenge (e.g. \`game ${sub} @user\`).`,
              brand
            )
          ]
        });
        return;
      }
      if (opponent.bot) {
        await params.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Invalid Opponent',
              'Choose another human server member as your opponent (not a bot).',
              brand
            )
          ]
        });
        return;
      }
      if (opponent.id === params.userId) {
        await params.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Invalid Opponent',
              'You cannot challenge yourself in a two-player game.',
              brand
            )
          ]
        });
        return;
      }

      const oppAccess = evaluatePlaybackPermission({
        userId: opponent.id,
        guildId: params.guildId,
        userRoleIds: [],
        ownerIds: this.config.discord.ownerIds,
        allowedUserIds: this.getAllowedUserIds?.(params.guildId) ?? this.config.discord.allowedUserIds,
        allowedGuildIds: this.config.discord.allowedGuildIds
      });
      if (!oppAccess.allowed) {
        await params.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Opponent Not Authorized',
              oppAccess.reason,
              brand
            )
          ]
        });
        return;
      }

      allowedPlayerIds = [params.userId, opponent.id];
      state =
        sub === 'tictactoe'
          ? createTicTacToeState(params.userId, opponent.id)
          : createConnect4State(params.userId, opponent.id);
    } else if (sub === 'rps') {
      const rps = createRpsState(params.userId);
      if (params.rpsPick) {
        applyRpsRound(rps, params.rpsPick);
      }
      state = rps;
    } else if (sub === 'guess') {
      state = createGuessNumberState(
        params.userId,
        params.guessMax,
        undefined,
        params.guessDifficulty ?? 'normal'
      );
    } else if (sub === 'trivia') {
      state = createTriviaState(
        params.userId,
        params.triviaRounds ?? 5,
        params.triviaDifficulty ?? 'mixed'
      );
    } else if (sub === 'hangman') {
      state = createHangmanState(params.userId);
    } else if (sub === 'wordchain') {
      const startWord = params.wordchainStart ?? 'TEAA';
      if (!/^[a-zA-Z]{2,20}$/.test(startWord.trim())) {
        await params.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Invalid Start Word',
              'Starting word must be 2–20 alphabetic characters (A–Z).',
              brand
            )
          ]
        });
        return;
      }
      allowedPlayerIds = [];
      state = createWordChainState(params.userId, startWord);
    } else if (sub === 'coinflip') {
      const coin = createCoinFlipState(params.userId);
      if (params.coinCall) {
        applyCoinFlipCall(coin, params.coinCall);
      }
      state = coin;
    } else {
      const parsedDice = parseDiceNotation(params.diceNotation ?? '1d20');
      if (!parsedDice) {
        await params.send({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Invalid Dice Notation',
              'Use `NdS` format such as `d20`, `2d6`, or `4d8` (max `20d1000`).',
              brand
            )
          ]
        });
        return;
      }
      state = createDiceRollState(
        params.userId,
        parsedDice.count,
        parsedDice.sides,
        parsedDice.notation
      );
    }

    const session = this.createSession({
      guildId: params.guildId,
      channelId: params.channelId,
      ownerId: params.userId,
      allowedPlayerIds,
      state
    });

    const rendered = renderGameMessage(session, brand);
    const messageId = await params.send({
      embeds: rendered.embeds,
      components: rendered.components
    });
    if (messageId) {
      this.attachMessageId(session.id, messageId);
    }
  }

  async handleSlashCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    const roleIds =
      interaction.member && 'roles' in interaction.member && Array.isArray(interaction.member.roles)
        ? interaction.member.roles
        : interaction.member && 'roles' in interaction.member && 'cache' in interaction.member.roles
          ? [...interaction.member.roles.cache.keys()]
          : [];

    const sub = interaction.options.getSubcommand(true) as GameType;
    await this.startGame({
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      userId: interaction.user.id,
      roleIds,
      subcommand: sub,
      opponent:
        sub === 'tictactoe' || sub === 'connect4'
          ? interaction.options.getUser('opponent', true)
          : undefined,
      guessDifficulty:
        sub === 'guess'
          ? ((interaction.options.getString('difficulty') ?? 'normal') as GuessDifficulty)
          : undefined,
      guessMax: sub === 'guess' ? interaction.options.getInteger('max') ?? undefined : undefined,
      triviaRounds: sub === 'trivia' ? interaction.options.getInteger('rounds') ?? 5 : undefined,
      triviaDifficulty:
        sub === 'trivia'
          ? ((interaction.options.getString('difficulty') ?? 'mixed') as TriviaDifficulty)
          : undefined,
      wordchainStart:
        sub === 'wordchain' ? interaction.options.getString('start_word') ?? 'TEAA' : undefined,
      diceNotation:
        sub === 'dice' ? interaction.options.getString('notation') ?? '1d20' : undefined,
      send: async (payload) => {
        await interaction.reply({
          embeds: payload.embeds,
          components: payload.components,
          flags: payload.ephemeral ? MessageFlags.Ephemeral : undefined
        });
        try {
          const fetched = await interaction.fetchReply();
          return fetched.id;
        } catch {
          return null;
        }
      }
    });
  }

  async handlePrefixCommand(message: Message, rawArgs: string, prefix: string): Promise<void> {
    if (!message.guild) return;
    const brand = this.getBrand();
    const tokens = tokenizeCommandArgs(rawArgs);
    const rawSub = tokens[0]?.toLowerCase() ?? '';
    const aliasMap: Record<string, GameType> = {
      tictactoe: 'tictactoe',
      ttt: 'tictactoe',
      rps: 'rps',
      connect4: 'connect4',
      c4: 'connect4',
      guess: 'guess',
      trivia: 'trivia',
      hangman: 'hangman',
      wordchain: 'wordchain',
      wc: 'wordchain',
      coinflip: 'coinflip',
      coin: 'coinflip',
      flip: 'coinflip',
      dice: 'dice',
      roll: 'dice'
    };
    const sub = aliasMap[rawSub];
    if (!sub) {
      await message.reply({
        embeds: [
          buildErrorEmbed(
            'Choose a Game',
            [
              `Specify one of Teaa~'s nine games with \`${prefix}game <name>\`:`,
              `• \`${prefix}game tictactoe @user\` · \`${prefix}game connect4 @user\``,
              `• \`${prefix}game rps\` · \`${prefix}game guess\` · \`${prefix}game trivia\``,
              `• \`${prefix}game hangman\` · \`${prefix}game wordchain\``,
              `• \`${prefix}game coinflip heads\` · \`${prefix}game dice 2d6\``
            ].join('\n'),
            brand
          )
        ]
      });
      return;
    }

    const rest = tokens.slice(1);
    const roleIds = message.member ? [...message.member.roles.cache.keys()] : [];

    let opponent: User | null | undefined;
    let rpsPick: 'rock' | 'paper' | 'scissors' | undefined;
    let guessDifficulty: GuessDifficulty | undefined;
    let guessMax: number | undefined;
    let triviaRounds: number | undefined;
    let triviaDifficulty: TriviaDifficulty | undefined;
    let wordchainStart: string | undefined;
    let coinCall: 'Heads' | 'Tails' | undefined;
    let diceNotation: string | undefined;

    if (sub === 'tictactoe' || sub === 'connect4') {
      opponent = await resolveDiscordUserByArg(message.guild, rest[0]);
    } else if (sub === 'rps') {
      const pick = rest[0]?.toLowerCase();
      if (pick === 'rock' || pick === 'paper' || pick === 'scissors') rpsPick = pick;
    } else if (sub === 'guess') {
      for (const tok of rest) {
        const lower = tok.toLowerCase();
        if (lower === 'easy' || lower === 'normal' || lower === 'hard') {
          guessDifficulty = lower;
        } else if (/^\d+$/.test(tok)) {
          guessMax = Math.max(10, Math.min(1000, Number.parseInt(tok, 10)));
        }
      }
    } else if (sub === 'trivia') {
      for (const tok of rest) {
        const lower = tok.toLowerCase();
        if (lower === 'easy' || lower === 'medium' || lower === 'hard' || lower === 'mixed') {
          triviaDifficulty = lower;
        } else if (/^\d+$/.test(tok)) {
          triviaRounds = Math.max(1, Math.min(10, Number.parseInt(tok, 10)));
        }
      }
    } else if (sub === 'wordchain') {
      if (rest[0]) wordchainStart = rest[0];
    } else if (sub === 'coinflip') {
      const c = rest[0]?.toLowerCase();
      if (c === 'heads' || c === 'h') coinCall = 'Heads';
      else if (c === 'tails' || c === 't') coinCall = 'Tails';
    } else if (sub === 'dice') {
      if (rest[0]) diceNotation = rest[0];
    }

    await this.startGame({
      guildId: message.guild.id,
      channelId: message.channelId,
      userId: message.author.id,
      roleIds,
      subcommand: sub,
      opponent,
      rpsPick,
      guessDifficulty,
      guessMax,
      triviaRounds,
      triviaDifficulty,
      wordchainStart,
      coinCall,
      diceNotation,
      send: async (payload) => {
        const sent = await message.reply({
          embeds: payload.embeds,
          components: payload.components
        });
        return sent.id;
      }
    });
  }

  async handleButtonInteraction(interaction: ButtonInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith('sonora:game:')) return false;

    const parts = interaction.customId.split(':');
    // Format: sonora:game:<sessionId>:<action>[:arg]
    const sessionId = parts[2];
    const action = parts[3];
    const arg = parts[4];
    const brand = this.getBrand();

    const session = sessionId ? this.sessions.get(sessionId) : undefined;
    if (!session) {
      await interaction.reply({
        ephemeral: true,
        embeds: [
          buildErrorEmbed(
            'Game Session Ended',
            'This game session has expired or was cleaned up. Start a fresh one with `/game`.',
            brand
          )
        ]
      });
      return true;
    }

    const canRematch = action === 'rematch' && session.status === 'finished';
    if (session.status !== 'active' && !canRematch) {
      await interaction.reply({
        ephemeral: true,
        embeds: [
          buildErrorEmbed(
            'Session Closed',
            session.status === 'expired'
              ? 'This game session timed out due to inactivity.'
              : 'This game has already finished.',
            brand
          )
        ]
      });
      return true;
    }

    const roleIds =
      interaction.member && 'roles' in interaction.member && Array.isArray(interaction.member.roles)
        ? interaction.member.roles
        : interaction.member && 'roles' in interaction.member && 'cache' in interaction.member.roles
          ? [...interaction.member.roles.cache.keys()]
          : [];

    const authErr = this.authorizeUser(session, interaction.user.id, roleIds);
    if (authErr) {
      await interaction.reply({
        ephemeral: true,
        embeds: [buildErrorEmbed('Game Access Restricted', authErr, brand)]
      });
      return true;
    }

    if (this.inFlightSessions.has(session.id)) {
      await interaction.reply({
        ephemeral: true,
        embeds: [
          buildErrorEmbed(
            'Move In Progress',
            'Please wait a moment for the current game action to finish updating.',
            brand
          )
        ]
      });
      return true;
    }

    // Modal triggers must reply with showModal before mutating/deferring
    if (action === 'modal' || action === 'dice_modal') {
      this.touchSession(session.id);
      if (session.state.kind === 'guess') {
        await interaction.showModal(buildGuessModal(session.id, session.state.maxNumber));
        return true;
      }
      if (session.state.kind === 'wordchain') {
        await interaction.showModal(
          buildWordChainModal(session.id, session.state.currentWord.at(-1)!)
        );
        return true;
      }
      if (session.state.kind === 'dice') {
        await interaction.showModal(buildDiceModal(session.id));
        return true;
      }
    }

    this.inFlightSessions.add(session.id);
    try {
      session.status = 'active';
      this.touchSession(session.id);
      const state = session.state;

      if (action === 'stop' || action === 'forfeit') {
        if (
          state.kind === 'wordchain' &&
          interaction.user.id !== state.hostId &&
          !this.config.discord.ownerIds.includes(interaction.user.id)
        ) {
          await interaction.reply({
            ephemeral: true,
            embeds: [
              buildErrorEmbed(
                'Host Only',
                'Only the Word Chain host or an owner can end the chain.',
                brand
              )
            ]
          });
          return true;
        }
        if (state.kind === 'tictactoe' || state.kind === 'connect4') {
          state.forfeitedById = interaction.user.id;
        } else if (state.kind === 'hangman') {
          state.lost = true;
        } else if (state.kind === 'wordchain') {
          state.lastNotice = `Word chain closed by <@${interaction.user.id}> after **${state.usedWords.length}** words.`;
        }
        session.status = 'finished';
        this.clearTimer(session.id);
        const rendered = renderGameMessage(session, brand);
        await interaction.update({ embeds: rendered.embeds, components: rendered.components });
        return true;
      }

      let errorMessage: string | null = null;

      switch (state.kind) {
        case 'tictactoe': {
          if (action === 'rematch') {
            session.state = createTicTacToeState(state.playerXId, state.playerOId, {
              scoreX: state.scoreX,
              scoreO: state.scoreO,
              draws: state.draws,
              roundNumber: state.roundNumber
            });
          } else if (action === 'move') {
            const idx = Number.parseInt(arg ?? '', 10);
            const res = applyTicTacToeMove(state, interaction.user.id, idx);
            if (!res.ok) errorMessage = res.error;
            else if (res.finished) {
              session.status = 'finished';
              this.clearTimer(session.id);
            }
          }
          break;
        }

        case 'rps': {
          if (action === 'rematch') {
            session.state = createRpsState(state.playerId);
          } else if (
            action === 'pick' &&
            (arg === 'rock' || arg === 'paper' || arg === 'scissors')
          ) {
            applyRpsRound(state, arg);
          }
          break;
        }

        case 'connect4': {
          if (action === 'rematch') {
            session.state = createConnect4State(state.player1Id, state.player2Id, {
              score1: state.score1,
              score2: state.score2,
              draws: state.draws,
              roundNumber: state.roundNumber
            });
          } else if (action === 'col') {
            const col = Number.parseInt(arg ?? '', 10);
            const res = applyConnect4Move(state, interaction.user.id, col);
            if (!res.ok) errorMessage = res.error;
            else if (res.finished) {
              session.status = 'finished';
              this.clearTimer(session.id);
            }
          }
          break;
        }

        case 'guess': {
          if (action === 'rematch') {
            session.state = createGuessNumberState(
              state.playerId,
              undefined,
              undefined,
              state.difficulty
            );
          } else if (
            action === 'diff' &&
            (arg === 'easy' || arg === 'normal' || arg === 'hard')
          ) {
            session.state = createGuessNumberState(state.playerId, undefined, undefined, arg);
          }
          break;
        }

        case 'trivia': {
          if (action === 'rematch') {
            session.state = createTriviaState(
              state.playerId,
              state.questions.length,
              state.difficulty
            );
          } else if (
            action === 'tdiff' &&
            (arg === 'easy' || arg === 'medium' || arg === 'hard' || arg === 'mixed') &&
            state.currentIndex === 0 &&
            !state.answeredCurrent
          ) {
            session.state = createTriviaState(state.playerId, state.questions.length, arg);
          } else if (action === 'ans') {
            const idx = Number.parseInt(arg ?? '', 10);
            const res = applyTriviaAnswer(state, idx);
            if (!res.ok) {
              errorMessage = res.error;
            } else if (res.finished) {
              session.status = 'finished';
              this.clearTimer(session.id);
            }
          } else if (action === 'next') {
            advanceTriviaQuestion(state);
          }
          break;
        }

        case 'hangman': {
          if (action === 'rematch') {
            session.state = createHangmanState(state.playerId);
          } else if (action === 'page') {
            state.page = arg === '1' ? 1 : 0;
          } else if (action === 'ltr' && arg) {
            const res = applyHangmanGuess(state, arg);
            if (!res.ok) errorMessage = res.error;
            else if (res.finished) {
              session.status = 'finished';
              this.clearTimer(session.id);
            }
          }
          break;
        }

        case 'wordchain': {
          if (action === 'rematch') {
            session.state = createWordChainState(state.hostId);
          }
          break;
        }

        case 'coinflip': {
          if (action === 'pick' && (arg === 'Heads' || arg === 'Tails')) {
            applyCoinFlipCall(state, arg);
          } else if (action === 'flip') {
            const nextCall = state.lastResult === 'Heads' ? 'Heads' : 'Tails';
            applyCoinFlipCall(state, nextCall);
          }
          break;
        }

        case 'dice': {
          if (action === 'reroll') {
            state.rolls = rollDiceValues(state.count, state.sides);
            state.total = state.rolls.reduce((a, b) => a + b, 0);
            state.rollNumber += 1;
          } else if (action === 'preset' && arg) {
            const parsedPreset = parseDiceNotation(arg);
            if (parsedPreset) {
              const rolls = rollDiceValues(parsedPreset.count, parsedPreset.sides);
              session.state = {
                kind: 'dice',
                playerId: state.playerId,
                notation: parsedPreset.notation,
                count: parsedPreset.count,
                sides: parsedPreset.sides,
                rolls,
                total: rolls.reduce((a, b) => a + b, 0),
                rollNumber: state.rollNumber + 1
              };
            }
          }
          break;
        }
      }

      if (errorMessage) {
        await interaction.reply({
          ephemeral: true,
          embeds: [buildErrorEmbed('Move Rejected', errorMessage, brand)]
        });
        return true;
      }

      const rendered = renderGameMessage(session, brand);
      await interaction.update({ embeds: rendered.embeds, components: rendered.components });
      return true;
    } finally {
      this.inFlightSessions.delete(session.id);
    }
  }

  async handleModalSubmit(interaction: ModalSubmitInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith('sonora:game:')) return false;

    const parts = interaction.customId.split(':');
    const sessionId = parts[2];
    const action = parts[3];
    const brand = this.getBrand();
    const session = sessionId ? this.sessions.get(sessionId) : undefined;

    if (!session || session.status !== 'active') {
      await interaction.reply({
        ephemeral: true,
        embeds: [
          buildErrorEmbed('Session Closed', 'That game session is no longer active.', brand)
        ]
      });
      return true;
    }

    const authErr = this.authorizeUser(session, interaction.user.id);
    if (authErr) {
      await interaction.reply({
        ephemeral: true,
        embeds: [buildErrorEmbed('Game Access Restricted', authErr, brand)]
      });
      return true;
    }

    this.touchSession(session.id);

    if (action === 'guess_submit' && session.state.kind === 'guess') {
      const raw = interaction.fields.getTextInputValue('guess_value').trim();
      if (!/^\d+$/.test(raw)) {
        await interaction.reply({
          ephemeral: true,
          embeds: [buildErrorEmbed('Invalid Number', 'Enter digits only (e.g. `42`).', brand)]
        });
        return true;
      }
      const res = applyGuessNumberAttempt(session.state, Number.parseInt(raw, 10));
      if (!res.ok) {
        await interaction.reply({
          ephemeral: true,
          embeds: [buildErrorEmbed('Guess Rejected', res.error, brand)]
        });
        return true;
      }
      if (res.finished) {
        session.status = 'finished';
        this.clearTimer(session.id);
      }
      const rendered = renderGameMessage(session, brand);
      if (interaction.isFromMessage()) {
        await interaction.update({ embeds: rendered.embeds, components: rendered.components });
      } else {
        await interaction.reply({ embeds: rendered.embeds, components: rendered.components });
      }
      return true;
    }

    if (action === 'wc_submit' && session.state.kind === 'wordchain') {
      const word = interaction.fields.getTextInputValue('word_value');
      const res = applyWordChainSubmission(session.state, interaction.user.id, word);
      if (!res.ok) {
        await interaction.reply({
          ephemeral: true,
          embeds: [buildErrorEmbed('Invalid Word', res.error, brand)]
        });
        return true;
      }
      const rendered = renderGameMessage(session, brand);
      if (interaction.isFromMessage()) {
        await interaction.update({ embeds: rendered.embeds, components: rendered.components });
      } else {
        await interaction.reply({ embeds: rendered.embeds, components: rendered.components });
      }
      return true;
    }

    if (action === 'dice_submit' && session.state.kind === 'dice') {
      const raw = interaction.fields.getTextInputValue('dice_value');
      const parsed = parseDiceNotation(raw);
      if (!parsed) {
        await interaction.reply({
          ephemeral: true,
          embeds: [
            buildErrorEmbed(
              'Invalid Dice Notation',
              'Use `NdS` format such as `2d6`, `d20`, or `4d12` (max `20d1000`).',
              brand
            )
          ]
        });
        return true;
      }
      const rolls = rollDiceValues(parsed.count, parsed.sides);
      session.state = {
        kind: 'dice',
        playerId: session.state.playerId,
        notation: parsed.notation,
        count: parsed.count,
        sides: parsed.sides,
        rolls,
        total: rolls.reduce((a, b) => a + b, 0),
        rollNumber: session.state.rollNumber + 1
      };
      const rendered = renderGameMessage(session, brand);
      if (interaction.isFromMessage()) {
        await interaction.update({ embeds: rendered.embeds, components: rendered.components });
      } else {
        await interaction.reply({ embeds: rendered.embeds, components: rendered.components });
      }
      return true;
    }

    return false;
  }

  /**
   * Optional message-reply integration for Guess the Number and Word Chain when a user
   * directly replies to the active game message. Ordinary chat messages are never touched.
   */
  async handleReplyMessage(message: Message): Promise<boolean> {
    if (message.author.bot || !message.guildId) return false;
    const replyTargetId = message.reference?.messageId;
    if (!replyTargetId) return false;

    const session = [...this.sessions.values()].find(
      (s) => s.status === 'active' && s.messageId === replyTargetId
    );
    if (!session) return false;

    const authErr = this.authorizeUser(session, message.author.id);
    if (authErr) return false;

    const brand = this.getBrand();
    const content = message.content.trim();

    if (session.state.kind === 'guess' && /^\d+$/.test(content)) {
      this.touchSession(session.id);
      const res = applyGuessNumberAttempt(session.state, Number.parseInt(content, 10));
      if (!res.ok) {
        await message.reply({ embeds: [buildErrorEmbed('Guess Rejected', res.error, brand)] });
        return true;
      }
      if (res.finished) {
        session.status = 'finished';
        this.clearTimer(session.id);
      }
      if (session.messageId && this.editor) {
        const rendered = renderGameMessage(session, brand);
        await this.editor
          .editMessage(session.channelId, session.messageId, {
            embeds: rendered.embeds,
            components: rendered.components
          })
          .catch(() => {});
      }
      return true;
    }

    if (session.state.kind === 'wordchain' && /^[a-zA-Z]{2,24}$/.test(content)) {
      this.touchSession(session.id);
      const res = applyWordChainSubmission(session.state, message.author.id, content);
      if (!res.ok) {
        await message.reply({ embeds: [buildErrorEmbed('Invalid Word', res.error, brand)] });
        return true;
      }
      if (session.messageId && this.editor) {
        const rendered = renderGameMessage(session, brand);
        await this.editor
          .editMessage(session.channelId, session.messageId, {
            embeds: rendered.embeds,
            components: rendered.components
          })
          .catch(() => {});
      }
      return true;
    }

    return false;
  }

  private armTimer(sessionId: string, ttlMs: number): void {
    this.clearTimer(sessionId);
    const timer = setTimeout(() => {
      void this.expireSession(sessionId);
    }, ttlMs);
    timer.unref?.();
    this.timeoutTimers.set(sessionId, timer);
  }

  private touchSession(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session || session.status !== 'active') return;
    const now = Date.now();
    session.updatedAtMs = now;
    session.expiresAtMs = now + GAME_IDLE_TTL_MS;
    this.armTimer(sessionId, GAME_IDLE_TTL_MS);
  }

  private clearTimer(sessionId: string): void {
    const timer = this.timeoutTimers.get(sessionId);
    if (timer) {
      clearTimeout(timer);
      this.timeoutTimers.delete(sessionId);
    }
  }
}
