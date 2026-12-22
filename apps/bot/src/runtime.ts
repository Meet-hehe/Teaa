import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  Client,
  type VoiceState,
  EmbedBuilder,
  GatewayIntentBits,
  GuildMember,
  MessageFlags,
  ModalBuilder,
  Partials,
  PermissionFlagsBits,
  TextChannel,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
  type Interaction,
  type Message,
  type MessageActionRowComponentBuilder,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
  type TextBasedChannel,
  type VoiceBasedChannel
} from 'discord.js';
import { LavalinkManager, type LavalinkNode, type SearchPlatform } from 'lavalink-client';
import {
  EQ_PRESETS,
  PERMISSION_ERRORS,
  computeEqHeadroomFactor,
  evaluateAdminPermission,
  evaluatePlaybackPermission,
  nextRepeatMode,
  parseEqPreset
} from '@sonora/music-core';
import { SpotifyMetadataResolver } from '@sonora/providers';
import {
  BRAND_NAME,
  BRAND_TAGLINE,
  sanitizeErrorMessage,
  type BotStatusSnapshot,
  type PlaybackSessionState,
  type ProviderId,
  type SonoraConfig,
  type Track
} from '@sonora/shared';
import {
  handleAccessPrefixCommand,
  handleAccessSlashCommand,
  handleAdminManagementPrefixCommand,
  handleNoPrefixPrefixCommand,
  handleNoPrefixSlashCommand,
  handlePrefixButtonInteraction,
  handleSettingsPrefixCommand,
  handleSettingsSlashCommand
} from './access-and-prefix.js';
import {
  handleNotificationsButtonInteraction,
  handleNotificationsPrefixCommand,
  handleNotificationsSlashCommand
} from './dm/notification-commands.js';
import {
  DmDeliveryScheduler,
  DmNotificationService
} from './dm/notification-service.js';
import { GuildAudioCoordinator, type ManagedLavalinkPlayer } from './audio-coordinator.js';
import { ApiBridgeClient } from './bridge-client.js';
import { SONORA_COMMAND_CATALOG, registerSlashCommands } from './commands.js';
import {
  isExpiredDiscordInteractionError,
  processControlButtonInteraction
} from './controls.js';
import {
  buildErrorEmbed,
  buildNowPlayingComponents,
  buildNowPlayingEmbed,
  buildPingEmbed,
  buildQueueComponents,
  buildQueueEmbed,
  buildQueuedTrackEmbed,
  buildStatusEmbed,
  computeEstimatedWaitMs,
  resolveBannerPresentation,
  type EmbedBrandContext
} from './embeds.js';
import { safeMessageReply } from './safe-reply.js';
import { buildSuggestionButtons, buildSuggestionEmbed, sanitizeConfessionContent } from './community/community-service.js';
import { createApiCommunityPrefixRepo } from './community/api-community-repo.js';
import { registerServerLogListeners } from './community/server-log-events.js';
import { GameSessionManager } from './games/session-manager.js';
import {
  DmCooldownTracker,
  PollRegistry,
  ReminderScheduler,
  handleAvatarBannerButtonInteraction,
  handleGeneralPrefixCommand,
  handleGeneralSlashCommand,
  handlePollButtonInteraction,
  type GeneralTelemetrySnapshot
} from './general-commands.js';
import {
  MentionCooldownTracker,
  handleMentionWelcomeMessage,
  handleWelcomeCardButtonInteraction,
  isDirectWelcomeMention
} from './welcome-card.js';
import {
  buildHelpCenterPayload,
  buildHelpSearchPayload,
  extractHelpCallerAccess,
  handleHelpComponentInteraction
} from './help-center.js';
import {
  AutomodEngine,
  handleAutomodPrefixCommand,
  handleAutomodSlashCommand,
  runAutomodOnMessage
} from './expansion/automod.js';
import {
  FunInteractionStore,
  handleFunButtonInteraction,
  handleFunPrefixCommand,
  handleFunSlashCommand
} from './expansion/fun.js';
import {
  handleLevelingPrefixCommand,
  handleLevelingSlashCommand,
  processMessageXp
} from './expansion/leveling.js';
import {
  handleModerationPrefixCommand,
  handleModerationSlashCommand
} from './expansion/moderation.js';
import { ProfileWatcherService } from './expansion/profile-watcher.js';
import {
  handleReactionRoleButtonInteraction,
  handleReactionRolePrefixCommand,
  handleReactionRoleSlashCommand
} from './expansion/reaction-roles.js';
import {
  expandGuildCustomAlias,
  handleCustomizationPrefixCommand,
  handleCustomizationSlashCommand
} from './expansion/server-config.js';
import { TempVoiceManager } from './expansion/temp-vc.js';
import {
  GiveawayScheduler,
  SnipeStore,
  handleAfkMessageHook,
  handleGiveawayButtonInteraction,
  handleUtilityPrefixCommand,
  handleUtilitySlashCommand,
  syncGiveawayMessageOnDiscord
} from './expansion/utilities.js';
import {
  dispatchMemberGreeting,
  handleWelcomePrefixCommand,
  handleWelcomeSlashCommand
} from './expansion/welcome.js';
import {
  buildAutoplayMixUrl,
  buildLavalinkQueryForTrack,
  classifyPlayQuery,
  formatLavalinkLoadError,
  isProviderEnabledOnNode,
  mapLavalinkTrackToSonora,
  pickRelatedAutoplayTrack,
  selectBestYouTubeMusicTrack,
  type AnyLavaTrack
} from './lavalink-mapper.js';
import { handleLibraryPrefixCommand, handleLibrarySlashCommand } from './library-commands.js';
import { processTextCommand, type PrefixPlayOutcome } from './prefix-commands.js';
import { DiscordPresenceController } from './presence.js';
import { LavalinkConnectionSupervisor } from './lavalink-supervisor.js';
import { setupServerLogs2Categories } from './server-logs-2.js';
import {
  handleBotOwnerPrefixCommand,
  handleServerOwnerPrefixCommand,
  handleServerOwnerSlashCommand
} from './expansion/owner-server-commands.js';
import {
  handleTempVcButtonInteraction,
  handleTempVcModalSubmit,
  handleTempVcSelectInteraction
} from './expansion/temp-vc-controls.js';
import {
  MAX_PLAYLIST_IMPORT_TRACKS,
  buildPlaylistImportEmbed,
  matchSpotifyResourceToYouTubeMusic
} from './spotify-import.js';
import {
  handleTokenComponentInteraction,
  handleTokenPrefixCommand,
  handleTokenSlashCommand
} from './token-commands.js';
import {
  VoiceChannelStatusController,
  createDiscordRestVoiceStatusTransport
} from './voice-status.js';
import {
  StickyNowPlayingController,
  type StickyMessageHandle,
  type StickyPanelBuildResult
} from './sticky-now-playing.js';
import {
  handleVoiceUtilityPrefixCommand,
  handleVoiceUtilitySlashCommand
} from './voice-utils.js';

const MAX_CACHED_LAVA_TRACKS = 200;

/**
 * Orchestrates the Discord.js client, Lavalink v4 node/player lifecycle,
 * and bidirectional synchronization with apps/api's shared PlaybackManager.
 */
export class SonoraBotRuntime {
  private readonly client: Client;
  private readonly lavalink: LavalinkManager;
  private readonly lavalinkSupervisor: LavalinkConnectionSupervisor;
  private readonly bridge: ApiBridgeClient;
  private readonly lavaTrackCache = new Map<string, AnyLavaTrack>();
  private readonly lastSessions = new Map<string, PlaybackSessionState>();
  private readonly sticky: StickyNowPlayingController;
  private readonly voiceServerReadyGuilds = new Set<string>();
  private readonly audioCoordinator = new GuildAudioCoordinator();
  private readonly unexpectedPauseRecoveryAt = new Map<string, number>();
  private readonly pendingInitialNowPlayingReply = new Set<string>();
  private readonly initialReplyFallbackTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private missingIntentWarned = false;
  private readonly startedAtMs = Date.now();
  private readonly voiceStatus: VoiceChannelStatusController;
  private readonly presence: DiscordPresenceController;
  private readonly spotify: SpotifyMetadataResolver;
  private readonly trackPlayTracker = new Map<
    string,
    {
      sessionPlayKey: string;
      userId: string;
      username?: string;
      trackId: string;
      trackTitle: string;
      durationMs: number;
      startedAtMs: number;
      pausedAccumMs: number;
      pausedAtMs: number | null;
      rewarded: boolean;
    }
  >();
  private readonly games: GameSessionManager;
  private readonly polls = new PollRegistry();
  private readonly dmRateLimiter = new DmCooldownTracker();
  private readonly reminderScheduler: ReminderScheduler;
  private readonly automod = new AutomodEngine();
  private readonly funStore = new FunInteractionStore();
  private readonly snipes = new SnipeStore();
  private readonly mentionCooldowns = new MentionCooldownTracker();
  private readonly giveawayScheduler: GiveawayScheduler;
  private readonly tempVc: TempVoiceManager;
  private readonly dmService: DmNotificationService;
  private readonly dmScheduler: DmDeliveryScheduler;
  private enabledSources: string[] = [];
  private lavalinkConnected = false;
  private lavalinkNodeId: string | null = null;
  private shuttingDown = false;
  private restarting = false;
  private restartHandler?: () => Promise<void> | void;

  public setRestartHandler(handler?: () => Promise<void> | void): void {
    this.restartHandler = handler;
  }

  public isRestarting(): boolean {
    return this.restarting;
  }

  public async requestRestart(): Promise<void> {
    if (this.restarting) return;
    this.restarting = true;
    console.log('[SONORA BOT] Restart requested by owner. Initiating graceful restart sequence...');

    try {
      const signalPath = path.resolve(process.cwd(), 'logs/bot-restart.signal');
      try {
        fs.mkdirSync(path.dirname(signalPath), { recursive: true });
        fs.writeFileSync(signalPath, new Date().toISOString(), 'utf8');
      } catch {}

      if (this.restartHandler) {
        await this.restartHandler();
      } else {
        await this.shutdown(0);
        process.exit(0);
      }
    } catch (error) {
      this.restarting = false;
      console.error(`[SONORA BOT] Restart failed: ${sanitizeErrorMessage(error)}`);
      throw error;
    }
  }

  constructor(private readonly config: SonoraConfig) {
    this.client = new Client({
      intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMembers,
        GatewayIntentBits.GuildVoiceStates,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildInvites,
        GatewayIntentBits.GuildEmojisAndStickers,
        GatewayIntentBits.GuildModeration,
        GatewayIntentBits.GuildScheduledEvents
      ],
      partials: [
        Partials.Message,
        Partials.Channel,
        Partials.Reaction,
        Partials.GuildMember,
        Partials.User
      ]
    });

    this.lavalink = new LavalinkManager({
      nodes: [],
      sendToShard: (guildId, payload) => {
        this.client.guilds.cache.get(guildId)?.shard?.send(payload);
      },
      autoSkip: false,
      catchLifeCycleRejections: true,
      playerOptions: {
        clientBasedPositionUpdateInterval: 2500,
        defaultSearchPlatform: 'ytmsearch',
        onDisconnect: {
          autoReconnect: false,
          destroyPlayer: true
        }
      }
    });

    this.lavalinkSupervisor = new LavalinkConnectionSupervisor(
      config,
      {
        isConnected: () => this.lavalinkConnected && this.lavalink.useable,
        ensureNodeAndConnect: () => this.ensureLavalinkNodeConnected()
      },
      (msg) => console.log(`[SONORA LAVALINK] ${msg}`),
      (msg) => console.warn(`[SONORA LAVALINK] ${msg}`)
    );

    this.bridge = new ApiBridgeClient(
      config,
      (reason) => {
        console.error(`[SONORA BOT] Exclusive host/bridge conflict: ${reason}`);
        void this.shutdown(2);
      },
      (msg) => console.log(`[SONORA BOT] ${msg}`),
      (msg) => console.warn(`[SONORA BOT] ${msg}`)
    );

    this.voiceStatus = new VoiceChannelStatusController(
      createDiscordRestVoiceStatusTransport(this.client),
      (msg) => console.warn(`[ANU BOT] ${msg}`)
    );

    this.presence = new DiscordPresenceController(this.client);
    this.spotify = new SpotifyMetadataResolver({
      clientId: config.spotify.clientId,
      clientSecret: config.spotify.clientSecret
    });

    this.games = new GameSessionManager(
      config,
      () => this.getBrandContext(),
      (guildId) => this.bridge.getGuildDjRoleId(guildId),
      {
        editMessage: async (channelId, messageId, payload) => {
          const channel = await this.client.channels.fetch(channelId).catch(() => null);
          if (!channel || !channel.isTextBased()) return;
          const msg = await (channel as TextBasedChannel).messages.fetch(messageId).catch(() => null);
          if (!msg) return;
          await msg.edit({
            embeds: payload.embeds,
            components: payload.components as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>[]
          });
        }
      },
      (guildId) => this.bridge.getEffectiveAllowedUserIds(guildId)
    );

    this.dmService = new DmNotificationService(
      this.client,
      this.bridge,
      () => this.getBrandContext(),
      () => null,
      (msg) => console.warn(`[Teaa~ DM] ${msg}`)
    );

    this.dmScheduler = new DmDeliveryScheduler(
      this.bridge,
      this.dmService,
      (msg) => console.warn(`[Teaa~ DM] ${msg}`)
    );

    this.bridge.onDmDispatch((notification) => {
      void this.dmScheduler.dispatchSingle(notification);
    });

    this.bridge.onReconnected(() => {
      void this.dmScheduler.tick();
    });

    this.reminderScheduler = new ReminderScheduler(
      this.bridge,
      async (reminder) => {
        const guild = reminder.guildId
          ? this.client.guilds.cache.get(reminder.guildId)
          : undefined;
        const dmOutcome = await this.dmService.sendImmediateDm({
          userId: reminder.userId,
          guildId: reminder.guildId,
          category: 'community',
          eventType: 'reminder_due',
          mandatory: false,
          dedupeKey: `reminder_due:${reminder.id}`,
          payload: {
            guildName: guild?.name ?? 'your Discord server',
            channelId: reminder.channelId,
            message: reminder.message,
            dueAt: reminder.dueAt
          }
        });
        if (dmOutcome.status === 'sent') {
          return true;
        }

        const channel = await this.client.channels.fetch(reminder.channelId).catch(() => null);
        if (!channel || !channel.isTextBased() || !('send' in channel)) {
          return false;
        }
        const brand = this.getBrandContext();
        const dueEmbed = new EmbedBuilder()
          .setColor(0xb9a1d6)
          .setAuthor({ name: 'Teaa~ · Reminder', iconURL: brand.botAvatarUrl || undefined })
          .setDescription(`<@${reminder.userId}> — ${reminder.message}`)
          .setFooter({
            text: `Scheduled <t:${Math.floor(new Date(reminder.createdAt).getTime() / 1000)}:R>`,
            iconURL: brand.botAvatarUrl || undefined
          });
        await channel.send({
          content: `<@${reminder.userId}>`,
          embeds: [dueEmbed]
        });
        return true;
      },
      (msg) => console.warn(`[SONORA BOT] ${msg}`)
    );

    this.tempVc = new TempVoiceManager(
      this.bridge,
      (msg) => console.warn(`[ANU TEMPVC] ${msg}`)
    );

    this.giveawayScheduler = new GiveawayScheduler(
      this.bridge,
      async (giveaway) => {
        await syncGiveawayMessageOnDiscord(
          this.client,
          giveaway,
          this.getBrandContext(),
          true,
          this.dmService
        );
      },
      (msg) => console.warn(`[Teaa~ GIVEAWAY] ${msg}`)
    );

    this.sticky = new StickyNowPlayingController({
      logWarn: (msg) => console.warn(`[Teaa~ STICKY] ${msg}`)
    });

    this.bindEvents();
  }

  async start(): Promise<void> {
    if (!this.config.discord.configured) {
      console.log(
        `[SONORA BOT] Runtime ready (${SONORA_COMMAND_CATALOG.length} commands). ` +
          'DISCORD_TOKEN and DISCORD_CLIENT_ID are not set in .env yet; skipping Discord login.'
      );
      return;
    }

    if (!this.config.lavalink.configured) {
      console.warn(
        '[SONORA BOT] LAVALINK_PASSWORD is still set to default CHANGE_ME. ' +
          'Voice audio playback requires a running Lavalink v4 server with a matching password.'
      );
    }

    // 1. Connect to apps/api bridge first to guarantee single-active-host exclusivity
    await this.bridge.connectInitial();

    // 2. Log into Discord
    await this.client.login(this.config.discord.token);

    // 3. Start persistent SQLite reminder, giveaway & durable DM notification loops
    this.reminderScheduler.start(15_000);
    this.giveawayScheduler.start(10_000);
    this.dmScheduler.start(15_000);
  }

  async shutdown(exitCode = 0): Promise<void> {
    if (this.shuttingDown) return;
    this.shuttingDown = true;
    console.log('[SONORA BOT] Shutting down gracefully...');
    this.lavalinkSupervisor.stop();
    this.reminderScheduler.stop();
    this.giveawayScheduler.stop();
    this.dmScheduler.stop();
    this.audioCoordinator.clearAllRefreshTimers();
    this.sticky.shutdown();
    this.games.destroyAll();

    try {
      for (const guildId of this.lastSessions.keys()) {
        await this.voiceStatus.clearGuildChannel(guildId).catch(() => undefined);
      }
      for (const player of this.lavalink.players.values()) {
        await player.destroy('Bot shutting down').catch(() => undefined);
      }
      this.bridge.close();
      await this.client.destroy();
    } catch (error) {
      console.error(`[SONORA BOT] Error during shutdown: ${sanitizeErrorMessage(error)}`);
    }

    if (exitCode !== 0) {
      process.exit(exitCode);
    }
  }

  private bindEvents(): void {
    this.bridge.setServerLogsSetupHandler(async (guildId, existingMappings) => {
      const guild = this.client.guilds.cache.get(guildId) ?? await this.client.guilds.fetch(guildId).catch(() => null);
      if (!guild) {
        return { ok: false, error: `Bot is not a member of guild ${guildId}.` };
      }
      return setupServerLogs2Categories(guild, existingMappings);
    });

    this.client.on('raw', (data) => {
      void this.handleRawGatewayPacket(data);
    });

    this.client.once('clientReady', (readyClient) => {
      void this.handleClientReady(readyClient);
    });

    this.client.on('guildCreate', (guild) => {
      this.publishStatus();
      if (this.config.discord.allowedGuildIds.includes(guild.id)) {
        void registerSlashCommands(
          this.config,
          (msg) => console.log(`[SONORA BOT] ${msg}`),
          (msg) => console.warn(`[SONORA BOT] ${msg}`),
          {
            memberGuildIds: new Set(this.client.guilds.cache.keys()),
            overrideGuildIds: [guild.id]
          }
        );
      }
    });

    this.client.on('guildDelete', () => {
      this.publishStatus();
    });

    this.client.on('voiceStateUpdate', (oldState, newState) => {
      const guild = newState.guild || oldState.guild;
      const botId = this.client.user?.id;
      if (!guild || !botId) return;
      if (oldState.member?.id === botId || newState.member?.id === botId) {
        const leftChannel = Boolean(oldState.channelId && !newState.channelId);
        if (leftChannel) {
          console.warn(`[Teaa~ VOICE] Left voice channel in guild ${guild.id} (${guild.name}).`);
          this.publishVoiceSnapshot(guild, null);
          void this.handleGuildAudioDisconnect(guild.id, 'Disconnected from Discord voice channel');
        } else {
          this.publishVoiceSnapshot(guild, newState.channel ?? null);
          if (oldState.channelId && newState.channelId && oldState.channelId !== newState.channelId) {
            console.log(
              `[Teaa~ VOICE] Moved voice channel in guild ${guild.id}: ${oldState.channelId} -> ${newState.channelId}`
            );
          }
        }
      } else {
        const player = this.lavalink.getPlayer(guild.id);
        if (player?.voiceChannelId) {
          const channel = guild.channels.cache.get(player.voiceChannelId) as VoiceBasedChannel | undefined;
          this.publishVoiceSnapshot(guild, channel ?? null);
        }
        void this.tempVc.handleVoiceStateUpdate(oldState, newState).catch((err) => {
          console.warn(`[Teaa~ TEMPVC] voiceStateUpdate error: ${sanitizeErrorMessage(err)}`);
        });
      }
    });

    registerServerLogListeners(this.client, () =>
      createApiCommunityPrefixRepo(
        `http://${this.config.apiHost}:${this.config.apiPort}`,
        this.config.dashboard.sessionSecret,
        {
          userId: this.config.discord.ownerIds[0] ?? 'bot-system',
          isServerAdmin: true
        }
      )
    );

    this.client.on('interactionCreate', (interaction) => {
      void this.handleInteraction(interaction).catch((err) => {
        console.warn(`[Teaa~ INTERACTION] Unhandled error: ${sanitizeErrorMessage(err)}`);
      });
    });

    this.client.on('messageCreate', (message) => {
      void this.handleMessageCreate(message).catch((err) => {
        console.warn(`[Teaa~ MESSAGE] Unhandled error: ${sanitizeErrorMessage(err)}`);
      });
    });

    this.client.on('messageDelete', (deleted) => {
      this.games.handleMessageDeleted(deleted.id);
      if (deleted.guild && deleted.author && !deleted.author.bot) {
        this.snipes.recordDeleted({
          channelId: deleted.channelId,
          guildId: deleted.guild.id,
          authorId: deleted.author.id,
          authorName: deleted.author.username,
          authorAvatarUrl: deleted.author.displayAvatarURL({ size: 128 }),
          content: deleted.content || '',
          attachmentCount: deleted.attachments?.size ?? 0
        });
      }
    });

    this.client.on('messageUpdate', (oldMsg, newMsg) => {
      if (oldMsg.guild && oldMsg.author && !oldMsg.author.bot && oldMsg.content && newMsg.content) {
        this.snipes.recordEdited({
          channelId: oldMsg.channelId,
          guildId: oldMsg.guild.id,
          authorId: oldMsg.author.id,
          authorName: oldMsg.author.username,
          authorAvatarUrl: oldMsg.author.displayAvatarURL({ size: 128 }),
          beforeContent: oldMsg.content,
          afterContent: newMsg.content
        });
      }
      if (newMsg.guild && newMsg.content && newMsg.author && !newMsg.author.bot) {
        void this.handleMessageCreate(newMsg as Message).catch((err) => {
          console.warn(`[Teaa~ MESSAGE EDIT] Unhandled error: ${sanitizeErrorMessage(err)}`);
        });
      }
    });

    this.client.on('guildMemberAdd', (member) => {
      void dispatchMemberGreeting({
        kind: 'welcome',
        member,
        bridge: this.bridge,
        brand: this.getBrandContext()
      }).catch((err) => {
        console.warn(`[Teaa~ WELCOME] Greeting error: ${sanitizeErrorMessage(err)}`);
      });
    });

    this.client.on('guildMemberRemove', (member) => {
      this.games.handleGuildMemberLeft(member.guild.id, member.id);
      if (!member.partial) {
        void dispatchMemberGreeting({
          kind: 'goodbye',
          member,
          bridge: this.bridge,
          brand: this.getBrandContext()
        }).catch((err) => {
          console.warn(`[Teaa~ GOODBYE] Farewell error: ${sanitizeErrorMessage(err)}`);
        });
      }
    });

    this.client.on('error', (error) => {
      console.error(`[SONORA BOT] Discord client error: ${sanitizeErrorMessage(error)}`);
    });

    // Lavalink Node lifecycle
    this.lavalink.nodeManager.on('connect', (node) => {
      void this.handleNodeConnected(node);
    });

    this.lavalink.nodeManager.on('reconnecting', (node) => {
      console.warn(`[ANU LAVALINK] Reconnecting to node "${node.id}"...`);
      this.syncGlobalPresence();
    });

    this.lavalink.nodeManager.on('disconnect', (node, reason) => {
      console.warn(
        `[ANU LAVALINK] Disconnected from node "${node.id}" (${reason.code ?? 'n/a'}: ${reason.reason ?? 'unknown'})`
      );
      this.lavalinkConnected = false;
      this.lavalinkSupervisor.notifyDisconnected();
      this.publishStatus();
      this.syncGlobalPresence();
    });

    this.lavalink.nodeManager.on('destroy', (node, destroyReason) => {
      console.warn(
        `[ANU LAVALINK] Node "${node.id}" destroyed (${destroyReason ?? 'unknown'}); supervisor will reconnect when Lavalink is ready.`
      );
      this.lavalinkConnected = false;
      this.lavalinkSupervisor.notifyDisconnected();
      this.publishStatus();
      this.syncGlobalPresence();
    });

    this.lavalink.nodeManager.on('error', (node, error) => {
      const msg = sanitizeErrorMessage(error);
      if (/401|403|Unauthorized/i.test(msg)) {
        console.error(
          `[ANU LAVALINK] Authentication failed on node "${node.id}". Verify LAVALINK_PASSWORD in .env matches infrastructure/lavalink/application.yml.`
        );
        return;
      }
      console.error(`[ANU LAVALINK] Node "${node.id}" error: ${msg}`);
    });

    // Lavalink Player lifecycle -> shared API PlaybackManager
    this.lavalink.on('trackStart', (player, track) => {
      if (!player.voiceChannelId) {
        return;
      }
      const targetVol = this.audioCoordinator.getVolume(
        player.guildId,
        this.lastSessions.get(player.guildId)
      );
      if (player.volume !== targetVol || player.lavalinkVolume !== targetVol) {
        void this.audioCoordinator
          .applyVolumeToPlayer(player as unknown as ManagedLavalinkPlayer, targetVol)
          .catch(() => undefined);
      }
      const cachedSession = this.lastSessions.get(player.guildId);
      if (cachedSession?.status !== 'paused') {
        this.audioCoordinator.setDesiredPaused(player.guildId, false, 'track_start');
        if (player.paused) {
          console.warn(
            `[Teaa~ AUDIO] Player started paused unexpectedly in guild ${player.guildId}; resuming.`
          );
          void player.resume().catch(() => undefined);
        }
      }
      console.log(
        `[Teaa~ LAVALINK] Audio playback started in guild ${player.guildId}: ${track?.info?.title || 'Unknown'} (connected=${Boolean(player.connected)}, vol=${player.volume}%, muted=${Boolean(player.voiceState?.serverMute)})`
      );
      const cached = cachedSession?.currentTrack;
      const trackDurMs = Number(track?.info?.duration ?? cached?.durationMs ?? 0);
      const reqId = cached?.requesterId || (track?.requester as { id?: string } | undefined)?.id;
      if (reqId && reqId !== 'dashboard' && reqId !== 'autoplay') {
        this.trackPlayTracker.set(player.guildId, {
          sessionPlayKey: crypto.randomUUID(),
          userId: reqId,
          username: cached?.requesterName,
          trackId: cached?.id ?? String(track?.info?.identifier ?? 'track'),
          trackTitle: cached?.title ?? String(track?.info?.title ?? 'Unknown Track'),
          durationMs: trackDurMs,
          startedAtMs: Date.now(),
          pausedAccumMs: 0,
          pausedAtMs: null,
          rewarded: false
        });
      } else {
        this.trackPlayTracker.delete(player.guildId);
      }

      if (player.voiceState?.serverMute || player.voiceState?.suppress) {
        void this.sendTextNotice(
          player.textChannelId,
          buildErrorEmbed(
            'Bot Audio Muted / Suppressed',
            player.voiceState.serverMute
              ? `${BRAND_NAME} is server-muted in this voice channel. Unmute the bot so audio can be heard.`
              : `${BRAND_NAME} is suppressed in this Stage channel. Invite ${BRAND_NAME} to speak so audio can be heard.`,
            this.getBrandContext()
          )
        );
      }
      void this.handleTrackStartCardSync(player.guildId, player.textChannelId);
    });

    this.lavalink.on('playerPaused', (player) => {
      if (this.shuttingDown) return;
      if (this.audioCoordinator.isDesiredPaused(player.guildId)) {
        console.log(
          `[Teaa~ AUDIO] Confirmed user pause in guild ${player.guildId} (reason=${this.audioCoordinator.getLastPauseReason(player.guildId) ?? 'user'})`
        );
        return;
      }
      // Never leave an active connected session stuck in an unrequested Lavalink pause
      const now = Date.now();
      const lastAttempt = this.unexpectedPauseRecoveryAt.get(player.guildId) ?? 0;
      if ((player.connected || player.voiceChannelId) && now - lastAttempt > 2000) {
        this.unexpectedPauseRecoveryAt.set(player.guildId, now);
        console.warn(
          `[Teaa~ AUDIO] Unexpected Lavalink pause detected in guild ${player.guildId} while voice connected; resuming playback.`
        );
        void player.resume().catch((err) => {
          console.warn(
            `[Teaa~ AUDIO] Could not auto-clear unexpected pause in guild ${player.guildId}: ${sanitizeErrorMessage(err)}`
          );
        });
      }
    });

    this.lavalink.on('playerResumed', (player) => {
      console.log(`[Teaa~ AUDIO] Playback resumed in guild ${player.guildId}.`);
      this.syncGlobalPresence();
      void this.refreshTrackedNowPlayingMessage(player.guildId, undefined, 80);
    });

    this.lavalink.on('playerSocketClosed', (player, payload) => {
      const guildId = player.guildId;
      console.warn(
        `[Teaa~ VOICE] WebSocketClosedEvent in guild ${guildId} (code=${payload.code}, byRemote=${String(
          payload.byRemote
        )}, reason=${payload.reason || 'none'})`
      );
      void this.audioCoordinator.recoverVoicePlayback({
        guildId,
        reason: payload.reason || `WebSocket closed (${payload.code})`,
        code: payload.code,
        byRemote: payload.byRemote,
        isVoiceChannelStillJoined: () => {
          const guild = this.client.guilds.cache.get(guildId);
          return Boolean(guild?.members.me?.voice?.channelId);
        },
        getPlayer: () =>
          this.lavalink.getPlayer(guildId) as unknown as ManagedLavalinkPlayer | undefined,
        getSession: () => this.lastSessions.get(guildId),
        reconnectVoice: async (managed) => {
          await managed.connect();
        },
        resumeTrack: async (managed, session, targetVolume) => {
          await this.audioCoordinator.applyVolumeToPlayer(managed, targetVolume).catch(() => undefined);
          if (managed.paused) {
            await managed.resume().catch(() => undefined);
            return;
          }
          if (!managed.playing && session.currentTrack) {
            const cachedLava = this.lavaTrackCache.get(session.currentTrack.id);
            if (cachedLava) {
              await managed.play({
                clientTrack: cachedLava,
                position: Math.max(0, Math.floor(session.positionMs || 0)),
                volume: targetVolume
              });
            }
          }
        },
        onPermanentDisconnect: async (reason) => {
          const guild = this.client.guilds.cache.get(guildId);
          if (guild) this.publishVoiceSnapshot(guild, null);
          await this.handleGuildAudioDisconnect(guildId, reason);
        },
        logInfo: (msg) => console.log(msg),
        logWarn: (msg) => console.warn(msg)
      });
    });

    this.lavalink.on('playerUpdate', (_oldJson, newPlayer) => {
      if (newPlayer.playing && !newPlayer.paused) {
        this.bridge.sendPositionUpdate(newPlayer.guildId, newPlayer.position);
      }
    });

    this.lavalink.on('trackEnd', (player, _track, payload) => {
      console.log(
        `[ANU LAVALINK] Track ended in guild ${player.guildId} (reason=${payload.reason})`
      );
      const tracked = this.trackPlayTracker.get(player.guildId);
      this.trackPlayTracker.delete(player.guildId);
      if (
        tracked &&
        !tracked.rewarded &&
        payload.reason === 'finished' &&
        Boolean(player.connected || player.voiceChannelId) &&
        this.bridge.isConnected()
      ) {
        tracked.rewarded = true;
        const pausedNow = tracked.pausedAtMs ? Date.now() - tracked.pausedAtMs : 0;
        const listenedMs = Math.max(0, Date.now() - tracked.startedAtMs - tracked.pausedAccumMs - pausedNow);
        void this.bridge
          .tokenOp({
            action: 'listening_reward',
            guildId: player.guildId,
            userId: tracked.userId,
            username: tracked.username ?? null,
            trackId: tracked.trackId,
            trackTitle: tracked.trackTitle.slice(0, 200),
            trackDurationMs: tracked.durationMs,
            listenedMs,
            sessionPlayKey: tracked.sessionPlayKey
          })
          .catch(() => undefined);
      }

      this.bridge.sendTrackEnded(player.guildId, payload.reason);
      if (
        payload.reason !== 'replaced' &&
        payload.reason !== 'stopped' &&
        payload.reason !== 'cleanup'
      ) {
        void this.refreshTrackedNowPlayingMessage(player.guildId, undefined, 150);
      }
    });

    this.lavalink.on('trackError', (player, track, payload) => {
      this.trackPlayTracker.delete(player.guildId);
      const formatted = formatLavalinkLoadError(payload.exception, track?.info?.title);
      console.error(
        `[ANU LAVALINK] Track error in guild ${player.guildId} (${track?.info?.title || 'unknown'}): ${sanitizeErrorMessage(payload.exception?.message || formatted)}`
      );
      this.bridge.sendTrackError(player.guildId, formatted);
      void this.sendTextNotice(
        player.textChannelId,
        buildErrorEmbed('Playback Error', formatted, this.getBrandContext())
      );
      void this.refreshTrackedNowPlayingMessage(player.guildId, undefined, 150);
    });

    this.lavalink.on('trackStuck', (player, track, payload) => {
      this.trackPlayTracker.delete(player.guildId);
      const msg = `Audio stream stalled after ${payload.thresholdMs}ms while playing "${track?.info?.title || 'track'}".`;
      console.warn(`[ANU LAVALINK] Track stuck in guild ${player.guildId}: ${msg}`);
      this.bridge.sendTrackError(player.guildId, msg);
      void this.sendTextNotice(
        player.textChannelId,
        buildErrorEmbed('Playback Stalled', msg, this.getBrandContext())
      );
      void this.refreshTrackedNowPlayingMessage(player.guildId, undefined, 150);
    });

    this.lavalink.on('playerDisconnect', (player) => {
      const guildId = player.guildId;
      const channelId = player.voiceChannelId ?? null;
      const guild = this.client.guilds.cache.get(guildId);
      if (guild) {
        this.publishVoiceSnapshot(guild, null);
      }
      void this.voiceStatus.clearGuildChannel(guildId, channelId);
      void this.handleGuildAudioDisconnect(guildId, 'Player disconnected from voice');
    });

    this.lavalink.on('playerReconnect', (player, voiceChannelId) => {
      const guild = this.client.guilds.cache.get(player.guildId);
      if (guild) {
        const channel = guild.channels.cache.get(voiceChannelId) as VoiceBasedChannel | undefined;
        this.publishVoiceSnapshot(guild, channel ?? null);
      }
    });

    // Directives pushed from Dashboard via apps/api
    this.bridge.onDirective(async (directive) => {
      await this.handleAudioDirective(directive);
    });

    this.bridge.onSearchRequest(async ({ query, provider, limit }) => {
      return this.searchViaLavalink(query, provider, limit);
    });

    this.bridge.onAutoplayRequest(async (payload) => {
      return this.findAutoplayTrackViaLavalink(payload);
    });

    this.bridge.onConnected(() => {
      this.publishStatus();
    });

    this.bridge.onReconnected(() => {
      this.publishStatus();
      for (const player of this.lavalink.players.values()) {
        const guild = this.client.guilds.cache.get(player.guildId);
        if (guild && player.voiceChannelId) {
          const channel = guild.channels.cache.get(player.voiceChannelId) as VoiceBasedChannel | undefined;
          this.publishVoiceSnapshot(guild, channel ?? null);
        }
      }
    });

    const statusHeartbeatTimer = setInterval(() => {
      if (!this.shuttingDown) {
        this.publishStatus();
      }
    }, 15_000);
    statusHeartbeatTimer.unref?.();
  }

  private async ensureLavalinkNodeConnected(): Promise<void> {
    if (!this.client.isReady()) return;

    const nodeId = 'sonora-primary';
    let node = this.lavalink.nodeManager.nodes.get(nodeId);
    if (!node) {
      node = this.lavalink.nodeManager.createNode({
        id: nodeId,
        host: this.config.lavalink.host,
        port: this.config.lavalink.port,
        authorization: this.config.lavalink.password,
        secure: this.config.lavalink.secure,
        retryAmount: 20,
        retryDelay: 5000
      });
    }

    if (!this.lavalink.initiated) {
      await this.lavalink.init({
        id: this.client.user.id,
        username: this.client.user.username
      });
      return;
    }

    if (!node.connected) {
      node.connect();
    }
  }

  private async handleClientReady(readyClient: Client<true>): Promise<void> {
    console.log(
      `[SONORA BOT] Logged into Discord as ${readyClient.user.tag} (${readyClient.guilds.cache.size} guild(s))`
    );

    this.lavalinkSupervisor.start();

    try {
      await registerSlashCommands(
        this.config,
        (msg) => console.log(`[SONORA BOT] ${msg}`),
        (msg) => console.warn(`[SONORA BOT] ${msg}`),
        { memberGuildIds: new Set(readyClient.guilds.cache.keys()) }
      );
    } catch (error) {
      console.error(
        `[SONORA BOT] Slash command registration failed: ${sanitizeErrorMessage(error)}`
      );
    }

    this.publishStatus();
    this.syncGlobalPresence();
    void this.tempVc.reconcileOnStartup(readyClient);
  }

  private async handleNodeConnected(node: LavalinkNode): Promise<void> {
    this.lavalinkConnected = true;
    this.lavalinkNodeId = node.id;
    try {
      const info = await node.fetchInfo();
      this.enabledSources = info.sourceManagers ?? [];
      console.log(
        `[ANU LAVALINK] Connected to "${node.id}" (sources: ${this.enabledSources.join(', ') || 'none'})`
      );
    } catch {
      this.enabledSources = node.info?.sourceManagers ?? [];
    }
    this.publishStatus();
    this.syncGlobalPresence();
  }

  private syncGlobalPresence(): void {
    this.presence.update(this.lastSessions.values(), {
      connecting: this.config.lavalink.configured && !this.lavalinkConnected
    });
  }

  private buildStatusSnapshot(): BotStatusSnapshot {
    const guilds = this.client.guilds.cache.map((guild) => ({
      guildId: guild.id,
      guildName: guild.name
    }));

    const isClientReady = this.client.isReady() || Boolean(this.client.user?.id);
    const anyNodeConnected = Array.from(this.lavalink.nodeManager.nodes.values()).some((n) => n.connected);
    const isLavalinkConnected = (this.lavalinkConnected || anyNodeConnected) && (this.lavalink.useable || anyNodeConnected);

    return {
      discordConnected: isClientReady,
      discordTag: this.client.user?.tag ?? null,
      lavalinkConnected: isLavalinkConnected,
      lavalinkNodeId: this.lavalinkNodeId ?? Array.from(this.lavalink.nodeManager.nodes.keys())[0] ?? null,
      enabledSources: this.enabledSources,
      guilds
    };
  }

  private publishStatus(): void {
    this.bridge.updateStatus(this.buildStatusSnapshot());
  }

  private publishVoiceSnapshot(guild: Guild, channel: VoiceBasedChannel | null): void {
    const listenerCount = channel
      ? channel.members.filter((member) => !member.user.bot).size
      : 0;

    this.bridge.sendVoiceUpdate(guild.id, guild.name, {
      connected: Boolean(channel),
      guildId: guild.id,
      guildName: guild.name,
      channelId: channel?.id,
      channelName: channel?.name,
      listenerCount
    });
  }

  private async handleRawGatewayPacket(data: unknown): Promise<void> {
    try {
      await this.lavalink.sendRawData(data as Parameters<LavalinkManager['sendRawData']>[0]);
    } catch (error) {
      console.warn(`[SONORA LAVALINK] Failed forwarding raw voice packet: ${sanitizeErrorMessage(error)}`);
    }
    const rawPayload = data as {
      t?: string;
      d?: { guild_id?: string; token?: string; endpoint?: string };
    };
    if (
      rawPayload?.t === 'VOICE_SERVER_UPDATE' &&
      rawPayload.d?.guild_id &&
      rawPayload.d.token &&
      rawPayload.d.endpoint
    ) {
      this.voiceServerReadyGuilds.add(rawPayload.d.guild_id);
    }
  }

  private async sendTextNotice(textChannelId: string | null | undefined, embed: EmbedBuilder): Promise<void> {
    if (!textChannelId) return;
    const channel = this.client.channels.cache.get(textChannelId) ?? await this.client.channels.fetch(textChannelId).catch(() => null);
    if (!channel || !channel.isTextBased() || !('send' in channel)) return;
    await (channel as { send: (opts: { embeds: EmbedBuilder[] }) => Promise<unknown> })
      .send({ embeds: [embed] })
      .catch(() => undefined);
  }

  private async waitForVoiceConnectionReady(guildId: string, timeoutMs = 4000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() <= deadline) {
      const player = this.lavalink.getPlayer(guildId);
      if (!player || !player.voiceChannelId) return false;
      if (player.connected) return true;
      if (player.voice?.sessionId && this.voiceServerReadyGuilds.has(guildId)) {
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const latest = this.lavalink.getPlayer(guildId);
    return Boolean(latest && latest.voiceChannelId && (latest.connected || latest.voice?.sessionId));
  }

  private async handleAudioDirective(
    directive: Parameters<Parameters<ApiBridgeClient['onDirective']>[0]>[0]
  ): Promise<void> {
    const player = this.lavalink.getPlayer(directive.guildId);

    switch (directive.directive) {
      case 'play_track': {
        const epochAtArrival = this.audioCoordinator.getEpoch(directive.guildId);
        const voiceReady = await this.waitForVoiceConnectionReady(directive.guildId);
        if (
          this.audioCoordinator.getEpoch(directive.guildId) !== epochAtArrival ||
          !player ||
          !player.voiceChannelId ||
          !voiceReady
        ) {
          if (this.audioCoordinator.getEpoch(directive.guildId) === epochAtArrival) {
            this.bridge.sendTrackError(
              directive.guildId,
              'Teaa~ is not connected to a Discord voice channel in this server. Run /play in Discord first.'
            );
          }
          return;
        }

        let lavaTrack = this.lavaTrackCache.get(directive.track.id);
        if (!lavaTrack) {
          const sourceCheck = isProviderEnabledOnNode(directive.track.provider, this.enabledSources);
          if (!sourceCheck.enabled) {
            this.bridge.sendTrackError(
              directive.guildId,
              sourceCheck.reason || `Provider "${directive.track.provider}" is unavailable.`
            );
            return;
          }
          const searchSpec = buildLavalinkQueryForTrack(directive.track);
          const result = await player.search(
            { query: searchSpec.query, source: searchSpec.source },
            { id: directive.track.requesterId || 'dashboard' }
          );
          if (result.loadType === 'error' || result.tracks.length === 0) {
            this.bridge.sendTrackError(
              directive.guildId,
              result.loadType === 'error'
                ? formatLavalinkLoadError(result.exception, directive.track.title)
                : `Unable to load "${directive.track.title}" via Lavalink.`
            );
            return;
          }
          lavaTrack = result.tracks[0];
        }

        if (!lavaTrack) return;
        if (this.audioCoordinator.getEpoch(directive.guildId) !== epochAtArrival) {
          return;
        }
        const activePlayer = this.lavalink.getPlayer(directive.guildId);
        if (!activePlayer || !activePlayer.voiceChannelId) {
          return;
        }
        const targetVolume = this.audioCoordinator.getVolume(
          directive.guildId,
          this.lastSessions.get(directive.guildId)
        );
        await this.audioCoordinator
          .applyVolumeToPlayer(activePlayer as unknown as ManagedLavalinkPlayer, targetVolume)
          .catch(() => undefined);
        if (this.audioCoordinator.getEpoch(directive.guildId) !== epochAtArrival) {
          return;
        }
        this.audioCoordinator.setDesiredPaused(directive.guildId, false, 'play_track');
        await activePlayer.play({
          clientTrack: lavaTrack,
          volume: targetVolume,
          paused: false
        });
        if (activePlayer.paused) {
          await activePlayer.resume().catch(() => undefined);
        }
        break;
      }

      case 'set_paused': {
        this.audioCoordinator.setDesiredPaused(
          directive.guildId,
          directive.paused,
          directive.paused ? 'user_pause' : 'user_resume'
        );
        console.log(
          `[Teaa~ AUDIO] Guild ${directive.guildId} set_paused=${String(directive.paused)} (reason=user_or_dashboard)`
        );
        if (!player || !player.voiceChannelId) return;
        const tracked = this.trackPlayTracker.get(directive.guildId);
        if (directive.paused) {
          if (tracked && tracked.pausedAtMs === null) tracked.pausedAtMs = Date.now();
          if (!player.paused) {
            await player.pause().catch((err) => {
              console.warn(
                `[Teaa~ AUDIO] Pause sync warning in guild ${directive.guildId}: ${sanitizeErrorMessage(err)}`
              );
            });
          }
        } else {
          if (tracked && tracked.pausedAtMs !== null) {
            tracked.pausedAccumMs += Date.now() - tracked.pausedAtMs;
            tracked.pausedAtMs = null;
          }
          if (player.paused) {
            await player.resume().catch((err) => {
              console.warn(
                `[Teaa~ AUDIO] Resume sync warning in guild ${directive.guildId}: ${sanitizeErrorMessage(err)}`
              );
            });
          }
        }
        this.syncGlobalPresence();
        void this.refreshTrackedNowPlayingMessage(directive.guildId, undefined, 80);
        break;
      }

      case 'seek': {
        if (!player || !player.voiceChannelId) return;
        await player.seek(directive.positionMs);
        break;
      }

      case 'set_volume': {
        this.audioCoordinator.syncSessionVolume(directive.guildId, directive.volume);
        const cachedSession = this.lastSessions.get(directive.guildId);
        if (cachedSession) {
          this.lastSessions.set(directive.guildId, { ...cachedSession, volume: directive.volume });
        }
        if (!player) return;
        await player.setVolume(directive.volume);
        void this.refreshTrackedNowPlayingMessage(directive.guildId, undefined, 80);
        break;
      }

      case 'set_eq': {
        const preset = parseEqPreset(directive.preset) ?? 'studio';
        const bands = EQ_PRESETS[preset];
        const headroom = computeEqHeadroomFactor(bands);

        const cachedSession = this.lastSessions.get(directive.guildId);
        if (cachedSession) {
          this.lastSessions.set(directive.guildId, { ...cachedSession, eqPreset: preset });
        }

        if (player) {
          try {
            if (preset === 'flat' || preset === 'studio') {
              if (typeof (player as any).filterManager?.clearEQ === 'function') {
                (player as any).filterManager.clearEQ();
              } else if (typeof (player as any).filterManager?.setEqualizer === 'function') {
                (player as any).filterManager.setEqualizer(bands);
              }
            } else if (typeof (player as any).filterManager?.setEqualizer === 'function') {
              (player as any).filterManager.setEqualizer(bands);
            }

            if (player.volume) {
              const baseVol = cachedSession?.volume ?? 80;
              const adjustedVol = Math.round(baseVol * headroom);
              await player.setVolume(adjustedVol).catch(() => undefined);
            }
          } catch (err) {
            console.warn(`[Teaa~ AUDIO] Failed to apply EQ preset "${preset}" in guild ${directive.guildId}: ${sanitizeErrorMessage(err)}`);
          }
        }
        void this.refreshTrackedNowPlayingMessage(directive.guildId, undefined, 80);
        break;
      }

      case 'stop': {
        this.audioCoordinator.bumpEpoch(directive.guildId);
        this.audioCoordinator.setDesiredPaused(directive.guildId, false, 'stopped');
        this.audioCoordinator.clearRefreshTimer(directive.guildId);
        this.trackPlayTracker.delete(directive.guildId);
        if (player) {
          this.audioCoordinator.clearPlayerQueue(player as unknown as ManagedLavalinkPlayer);
          await player.stopPlaying(true, false).catch(() => undefined);
          void this.voiceStatus.clearGuildChannel(directive.guildId, player.voiceChannelId);
        }
        console.log(`[Teaa~ AUDIO] Playback stopped and queue cleared in guild ${directive.guildId}.`);
        const stoppedBase = this.lastSessions.get(directive.guildId);
        if (stoppedBase) {
          this.lastSessions.set(directive.guildId, {
            ...stoppedBase,
            status: 'idle',
            currentTrack: null,
            queue: [],
            positionMs: 0,
            provider: null
          });
        }
        this.syncGlobalPresence();
        await this.disableAndClearTrackedCard(directive.guildId);
        break;
      }

      case 'disconnect': {
        const guild = this.client.guilds.cache.get(directive.guildId);
        await this.handleGuildAudioDisconnect(
          directive.guildId,
          directive.reason || `Disconnected by ${BRAND_NAME}`
        );
        if (guild) {
          this.publishVoiceSnapshot(guild, null);
        }
        break;
      }
    }
  }

  private getBrandContext(): EmbedBrandContext {
    return {
      botAvatarUrl: this.client.user?.displayAvatarURL({ size: 256 }) ?? null,
      bannerUrl: this.config.discord.bannerUrl || null
    };
  }

  private async searchViaLavalink(
    query: string,
    _provider?: ProviderId,
    limit = 10
  ): Promise<Track[]> {
    const node = this.lavalink.nodeManager.leastUsedNodes('memory')[0];
    if (!node || !node.connected) {
      throw new Error('No connected Lavalink node available.');
    }

    const sourceCheck = isProviderEnabledOnNode('youtube', this.enabledSources);
    if (!sourceCheck.enabled) {
      throw new Error(sourceCheck.reason || 'YouTube Music source is not active on Lavalink.');
    }

    const classified = classifyPlayQuery(query);
    if (classified.kind === 'rejected') {
      throw new Error(classified.reason);
    }

    if (classified.kind === 'spotify') {
      const resolved = await this.spotify.resolve(classified.canonicalUrl, 10);
      if (resolved.tracks.length === 0) {
        return [];
      }
      const mappedTracks: Track[] = [];
      for (const spTrack of resolved.tracks.slice(0, limit)) {
        const res = await node.search(
          { query: spTrack.searchQuery, source: 'ytmsearch' },
          { id: 'dashboard' }
        );
        const first = res.tracks[0];
        if (first) {
          mappedTracks.push(mapLavalinkTrackToSonora(first));
        }
      }
      return mappedTracks;
    }

    const result = await node.search(
      { query: classified.query, source: classified.source },
      { id: 'dashboard' }
    );
    if (result.loadType === 'error') {
      throw new Error(formatLavalinkLoadError(result.exception, query));
    }

    return result.tracks.slice(0, limit).map((item) => mapLavalinkTrackToSonora(item));
  }

  private async findAutoplayTrackViaLavalink(payload: {
    guildId: string;
    seedTrack: Track;
    excludedIds: string[];
    excludedSignatures: string[];
  }): Promise<Track | null> {
    const node = this.lavalink.nodeManager.leastUsedNodes('memory')[0];
    if (!node || !node.connected || !this.enabledSources.includes('youtube')) {
      return null;
    }

    const mixUrl = buildAutoplayMixUrl(payload.seedTrack);
    let candidateLavaTrack: AnyLavaTrack | null = null;

    if (mixUrl) {
      const mixResult = await node
        .search({ query: mixUrl, source: 'link' }, { id: 'autoplay' })
        .catch(() => null);
      if (mixResult && mixResult.tracks.length > 0) {
        candidateLavaTrack = pickRelatedAutoplayTrack(
          mixResult.tracks,
          payload.seedTrack,
          payload.excludedIds,
          payload.excludedSignatures
        );
      }
    }

    if (!candidateLavaTrack && payload.seedTrack.artist) {
      const artistSearch = await node
        .search(
          { query: payload.seedTrack.artist, source: 'ytmsearch' },
          { id: 'autoplay' }
        )
        .catch(() => null);
      if (artistSearch && artistSearch.tracks.length > 0) {
        candidateLavaTrack = pickRelatedAutoplayTrack(
          artistSearch.tracks,
          payload.seedTrack,
          payload.excludedIds,
          payload.excludedSignatures
        );
      }
    }

    if (!candidateLavaTrack && payload.seedTrack.title) {
      const titleSearch = await node
        .search(
          { query: `${payload.seedTrack.title} music`, source: 'ytmsearch' },
          { id: 'autoplay' }
        )
        .catch(() => null);
      if (titleSearch && titleSearch.tracks.length > 0) {
        candidateLavaTrack = pickRelatedAutoplayTrack(
          titleSearch.tracks,
          payload.seedTrack,
          payload.excludedIds,
          payload.excludedSignatures
        );
      }
    }

    if (!candidateLavaTrack) {
      return null;
    }

    const mapped = mapLavalinkTrackToSonora(candidateLavaTrack, {
      requesterName: 'Autoplay · YouTube Music',
      requesterAvatarUrl: this.getBrandContext().botAvatarUrl ?? undefined
    });
    this.cacheLavaTrack(mapped.id, candidateLavaTrack);
    return mapped;
  }

  private buildGeneralTelemetry(guildId?: string): GeneralTelemetrySnapshot {
    const primaryNode = this.lavalink.nodeManager.leastUsedNodes('memory')[0];
    const player = guildId ? this.lavalink.getPlayer(guildId) : undefined;
    const session = guildId ? this.lastSessions.get(guildId) : undefined;
    const musicSummary =
      session?.status === 'playing' && session.currentTrack
        ? `Playing · ${session.currentTrack.title}`
        : session?.status === 'paused' && session.currentTrack
          ? `Paused · ${session.currentTrack.title}`
          : this.lavalinkConnected && this.lavalink.useable
            ? 'Ready · Idle'
            : 'Audio Reconnecting';
    return {
      wsPingMs: this.client.ws.ping,
      bridgeConnected: this.bridge.isConnected(),
      lavalinkConnected: this.lavalinkConnected && this.lavalink.useable,
      lavalinkNodeId: this.lavalinkNodeId,
      lavalinkPingMs: player?.ping?.lavalink ?? (primaryNode ? this.client.ws.ping : null),
      activeGameSessions: this.games.getActiveSessionCount(),
      startedAtMs: this.startedAtMs,
      guildCount: this.client.guilds.cache.size,
      musicSummary
    };
  }

  private async handleMessageCreate(message: Message): Promise<void> {
    if (message.author.bot || message.webhookId || !message.guild) return;
    if (this.client.user?.id && message.author.id === this.client.user.id) return;

    if (
      !message.content &&
      message.embeds.length === 0 &&
      message.attachments.size === 0 &&
      !this.missingIntentWarned
    ) {
      this.missingIntentWarned = true;
      console.warn(
        '[Teaa~ BOT] Received an empty guild message payload. Enable "Message Content Intent" in Discord Developer Portal -> Bot.'
      );
    }

    const handledGameReply = await this.games.handleReplyMessage(message);
    if (handledGameReply) return;

    const guild = message.guild;
    const member = message.member ?? (await guild.members.fetch(message.author.id).catch(() => null));
    const userVoiceChannelId = member?.voice.channelId ?? null;
    const botVoiceChannelId =
      this.lavalink.getPlayer(guild.id)?.voiceChannelId ?? guild.members.me?.voice.channelId ?? null;
    const brand = this.getBrandContext();

    // AutoModeration check before any command or XP processing
    const blockedByAutomod = await runAutomodOnMessage({
      message,
      engine: this.automod,
      config: this.config,
      bridge: this.bridge,
      dmService: this.dmService,
      brand
    });
    if (blockedByAutomod) return;

    const activePrefix = this.bridge.getGuildPrefix(guild.id);
    await handleAfkMessageHook(message, this.bridge, brand, activePrefix);

    if (isDirectWelcomeMention(message.content, this.client.user?.id)) {
      const guildExpansion = this.bridge.getGuildExpansionSettings(guild.id);
      const sentWelcome = await handleMentionWelcomeMessage(message, {
        botUserId: this.client.user?.id,
        activePrefix,
        config: this.config,
        cooldowns: this.mentionCooldowns,
        brand,
        welcomeGifUrl: guildExpansion?.welcomeGifUrl ?? null,
        welcomeGifEnabled: guildExpansion?.welcomeGifEnabled ?? true,
        forceMatch: true
      });
      if (sentWelcome) return;
    }

    const expandedContent = expandGuildCustomAlias(
      message.content,
      activePrefix,
      this.bridge.getGuildAliases(guild.id)
    );
    let postedNewNowPlaying = false;

    const handledCommand = await processTextCommand(
      {
        content: expandedContent,
        authorBot: message.author.bot,
        userId: message.author.id,
        username: message.author.username,
        userTag: message.author.tag,
        channelId: message.channelId,
        avatarUrl: message.author.displayAvatarURL({ size: 128 }),
        guild,
        guildId: guild.id,
        guildName: guild.name,
        userRoleIds: member ? Array.from(member.roles.cache.keys()) : [],
        isServerAdmin: this.isMemberServerAdmin(member, guild.id),
        userVoiceChannelId,
        botVoiceChannelId,
        reply: (payload) => safeMessageReply(message, payload as unknown as Record<string, unknown>)
      },
      {
        communityRepo: createApiCommunityPrefixRepo(
          `http://${this.config.apiHost}:${this.config.apiPort}`,
          this.config.dashboard.sessionSecret,
          {
            userId: message.author.id,
            isServerAdmin: this.isMemberServerAdmin(member, guild.id)
          }
        ),
        getSession: async (guildId, guildName) => {
          const player = this.lavalink.getPlayer(guildId);
          const session = await this.bridge.getSession(guildId, guildName);
          if (player?.playing && !player.paused) {
            session.positionMs = Math.max(0, Math.floor(player.position));
          }
          this.lastSessions.set(guildId, session);
          return session;
        },
        sendCommand: async (command, actor) =>
          this.bridge.sendCommand({
            userId: actor.userId,
            guildId: actor.guildId,
            guildName: actor.guildName,
            userRoleIds: actor.userRoleIds,
            isServerAdmin: Boolean(actor.isServerAdmin),
            command
          }),
        joinVoice: async () => {
          const voiceChannel = member?.voice.channel;
          if (!voiceChannel) {
            throw new Error('You must join a Discord voice channel first.');
          }
          return this.joinVoiceChannel(guild, voiceChannel, message.channelId);
        },
        playFromQuery: async (ctx, rawQuery) => {
          const existingChannelId =
            this.lavalink.getPlayer(guild.id)?.voiceChannelId ??
            guild.members.me?.voice.channelId ??
            null;
          const existingChannel = existingChannelId
            ? (guild.channels.cache.get(existingChannelId) as VoiceBasedChannel | undefined)
            : undefined;
          const voiceChannel = existingChannel ?? member?.voice.channel;
          if (!voiceChannel) {
            throw new Error('Join a Discord voice channel before queuing music.');
          }
          let progressMsg: Message | null = null;
          return this.playYouTubeMusicQuery({
            guild,
            voiceChannel,
            textChannelId: message.channelId,
            userId: ctx.userId,
            username: ctx.username,
            avatarUrl: ctx.avatarUrl ?? undefined,
            userRoleIds: ctx.userRoleIds,
            rawQuery,
            onProgressEmbed: async (embed) => {
              if (!progressMsg) {
                progressMsg = (await message.reply({ embeds: [embed] }).catch(() => null)) as Message | null;
              } else {
                await progressMsg.edit({ embeds: [embed] }).catch(() => undefined);
              }
            }
          });
        },
        handleHelp: async (ctx, rawQuery) => {
          const callerAccess = extractHelpCallerAccess(member, ctx.userId, this.config);
          const helpPayload =
            rawQuery && rawQuery.trim()
              ? buildHelpSearchPayload({
                  query: rawQuery,
                  prefix: this.bridge.getGuildPrefix(guild.id),
                  callerAccess,
                  brand
                })
              : buildHelpCenterPayload({
                  page: 'home',
                  prefix: this.bridge.getGuildPrefix(guild.id),
                  brand,
                  bannerUrl: this.config.discord.bannerUrl,
                  callerAccess
                });
          await ctx.reply({
            embeds: helpPayload.embeds,
            components: helpPayload.components,
            files: helpPayload.files
          });
        },
        handleVc: async (_ctx, rawArgs, activePrefix) => {
          await handleVoiceUtilityPrefixCommand(
            message,
            rawArgs,
            activePrefix,
            {
              tempVc: this.tempVc,
              dmService: this.dmService
            },
            brand
          );
        },
        handleGame: async (_ctx, rawArgs, activePrefix) => {
          await this.games.handlePrefixCommand(message, rawArgs, activePrefix);
        },
        handleSettings: async (_ctx, rawArgs, activePrefix) => {
          await handleSettingsPrefixCommand(
            message,
            rawArgs,
            activePrefix,
            {
              config: this.config,
              store: this.bridge,
              getDjRoleId: (gId) => this.bridge.getGuildDjRoleId(gId)
            },
            brand
          );
        },
        handleAccess: async (_ctx, rawArgs, activePrefix) => {
          await handleAccessPrefixCommand(
            message,
            rawArgs,
            activePrefix,
            {
              config: this.config,
              store: this.bridge,
              getDjRoleId: (gId) => this.bridge.getGuildDjRoleId(gId)
            },
            brand
          );
        },
        handleNoPrefix: async (_ctx, rawArgs, activePrefix) => {
          await handleNoPrefixPrefixCommand(
            message,
            rawArgs,
            activePrefix,
            {
              config: this.config,
              store: this.bridge,
              getDjRoleId: (gId) => this.bridge.getGuildDjRoleId(gId)
            },
            brand
          );
        },
        isRestarting: () => this.isRestarting(),
        requestRestart: async () => this.requestRestart(),
        isEffectiveOwner: (uId) => this.bridge.isEffectiveOwner(uId),
        handleAdmin: async (_ctx, cmdName, rawArgs) => {
          await handleAdminManagementPrefixCommand(
            message,
            cmdName,
            rawArgs,
            {
              config: this.config,
              store: {
                addAdmin: async (uId: string, name?: string, addedBy?: string, note?: string) =>
                  this.bridge.addAdmin(uId, name, addedBy, note),
                removeAdmin: async (uId: string, removedBy?: string) => this.bridge.removeAdmin(uId, removedBy),
                listAdmins: async () => this.bridge.listAdmins()
              }
            },
            brand
          );
        },
        handleToken: async (_ctx, cmdName, rawArgs, activePrefix) => {
          await handleTokenPrefixCommand(
            message,
            cmdName,
            rawArgs,
            activePrefix,
            {
              config: this.config,
              tokenBridge: this.bridge,
              getDjRoleId: (gId) => this.bridge.getGuildDjRoleId(gId),
              getAllowedUserIds: (gId) => this.bridge.getEffectiveAllowedUserIds(gId)
            },
            brand
          );
        },
        handleLibrary: async (_ctx, cmdName, rawArgs, activePrefix) => {
          await handleLibraryPrefixCommand(
            message,
            cmdName,
            rawArgs,
            activePrefix,
            {
              config: this.config,
              bridge: this.bridge,
              getDjRoleId: (gId) => this.bridge.getGuildDjRoleId(gId),
              getAllowedUserIds: (gId) => this.bridge.getEffectiveAllowedUserIds(gId),
              onSessionLoaded: (gId, s) => {
                this.lastSessions.set(gId, s);
                void this.voiceStatus.syncSession(s);
                this.syncGlobalPresence();
              }
            },
            brand
          );
        },
        handleExtendedGeneral: async (ctx, cmdName, rawArgs) => {
          if (cmdName === 'status') {
            const ownerCheck = evaluateAdminPermission({
              userId: ctx.userId,
              guildId: guild.id,
              ownerIds: this.config.discord.ownerIds,
              allowedGuildIds: this.config.discord.allowedGuildIds
            });
            if (!ownerCheck.allowed) {
              await ctx.reply({
                embeds: [
                  buildErrorEmbed(
                    'Owner Only',
                    ownerCheck.reason,
                    brand
                  )
                ]
              });
              return;
            }
            await ctx.reply({
              embeds: [
                buildStatusEmbed(this.config, this.buildStatusSnapshot(), this.bridge.isConnected(), brand)
              ]
            });
            return;
          }
          await handleGeneralPrefixCommand(message, cmdName, rawArgs, {
            config: this.config,
            brand,
            polls: this.polls,
            reminderBridge: this.bridge,
            dmRateLimiter: this.dmRateLimiter,
            dmService: this.dmService,
            getDjRoleId: (gId) => this.bridge.getGuildDjRoleId(gId),
            getAllowedUserIds: (gId) => this.bridge.getEffectiveAllowedUserIds(gId),
            getTelemetry: () => this.buildGeneralTelemetry(guild.id)
          });
        },
        handleNotifications: async (_ctx, rawArgs, cmdPrefix) => {
          await handleNotificationsPrefixCommand(message, rawArgs, {
            prefix: cmdPrefix,
            bridge: this.bridge,
            brand
          });
        },
        handleModeration: async (_ctx, cmdName, rawArgs) => {
          await handleModerationPrefixCommand(
            message,
            cmdName,
            rawArgs,
            { config: this.config, bridge: this.bridge, dmService: this.dmService },
            brand
          );
        },
        handleFun: async (_ctx, cmdName, rawArgs) => {
          await handleFunPrefixCommand(
            message,
            cmdName,
            rawArgs,
            { store: this.funStore, bridge: this.bridge },
            brand
          );
        },
        handleUtility: async (_ctx, cmdName, rawArgs) => {
          await handleUtilityPrefixCommand(
            message,
            cmdName,
            rawArgs,
            {
              bridge: this.bridge,
              snipes: this.snipes,
              client: this.client,
              dmService: this.dmService
            },
            brand
          );
        },
        handleLeveling: async (_ctx, cmdName, rawArgs) => {
          await handleLevelingPrefixCommand(
            message,
            cmdName,
            rawArgs,
            this.bridge,
            brand,
            this.dmService
          );
        },
        handleWelcome: async (_ctx, cmdName, rawArgs) => {
          await handleWelcomePrefixCommand(message, cmdName, rawArgs, this.bridge, brand);
        },
        handleReactionRole: async (_ctx, rawArgs) => {
          await handleReactionRolePrefixCommand(message, rawArgs, this.bridge, brand);
        },
        handleAutomod: async (_ctx, rawArgs) => {
          await handleAutomodPrefixCommand(message, rawArgs, this.bridge, brand);
        },
        handleCustomization: async (_ctx, cmdName, rawArgs, cmdPrefix) => {
          await handleCustomizationPrefixCommand(
            message,
            cmdName,
            rawArgs,
            cmdPrefix,
            { config: this.config, store: this.bridge, bridge: this.bridge },
            brand
          );
        },
        onNowPlayingMessageSent: (guildId, sentMessage) => {
          postedNewNowPlaying = true;
          this.pendingInitialNowPlayingReply.delete(guildId);
          const sent = sentMessage as StickyMessageHandle | null;
          if (sent && typeof sent.edit === 'function' && typeof sent.delete === 'function') {
            const session = this.lastSessions.get(guildId);
            void this.sticky.registerPostedPanel({
              guildId,
              channelId: sent.channelId || message.channelId,
              message: sent,
              epoch: this.audioCoordinator.getEpoch(guildId),
              panelKey: session?.currentTrack?.queueItemId ?? session?.currentTrack?.id ?? null,
              triggerMessageId: message.id
            });
          }
        },
        onSessionUpdated: (guildId, session) => {
          this.audioCoordinator.syncSessionVolume(guildId, session.volume);
          this.lastSessions.set(guildId, session);
          void this.voiceStatus.syncSession(session);
          this.syncGlobalPresence();
        },
        getServerPrefix: (guildId) => this.bridge.getGuildPrefix(guildId),
        getAllowedUserIds: (guildId) => this.bridge.getEffectiveAllowedUserIds(guildId),
        getDjRoleId: (guildId) => this.bridge.getGuildDjRoleId(guildId),
        isGuildDjOnlyPlayback: (guildId) => this.bridge.isGuildDjOnlyPlayback(guildId),
        hasNoPrefixAccess: (guildId, userId) => this.bridge.hasNoPrefixAccess(guildId, userId),
        onNoPrefixDiagnostic: ({ outcome, userId, guildId, command, reason }) => {
          if (outcome === 'executed') {
            console.log(
              `[Teaa~ NO-PREFIX] Executed "${command}" for user ${userId} in guild ${guildId}`
            );
          } else {
            console.log(
              `[Teaa~ NO-PREFIX] Ignored "${command}" for user ${userId} in guild ${guildId} (${outcome}: ${reason})`
            );
          }
        },
        getTelemetry: () => {
          const t = this.buildGeneralTelemetry(guild.id);
          return {
            wsPingMs: t.wsPingMs,
            bridgeConnected: t.bridgeConnected,
            lavalinkConnected: t.lavalinkConnected,
            lavalinkNodeId: t.lavalinkNodeId,
            lavalinkPingMs: t.lavalinkPingMs
          };
        }
      },
      this.config,
      brand,
      { allowNoPrefix: true, botUserId: this.client.user?.id }
    );

    if (!handledCommand) {
      const guildExpansion = this.bridge.getGuildExpansionSettings(guild.id);
      const sentWelcome = await handleMentionWelcomeMessage(message, {
        botUserId: this.client.user?.id,
        activePrefix,
        config: this.config,
        cooldowns: this.mentionCooldowns,
        brand,
        welcomeGifUrl: guildExpansion?.welcomeGifUrl ?? null,
        welcomeGifEnabled: guildExpansion?.welcomeGifEnabled ?? true
      });
      if (!sentWelcome) {
        void processMessageXp({
          message,
          bridge: this.bridge,
          prefix: activePrefix,
          brand
        });
      }
    }

    if (!postedNewNowPlaying) {
      const settings = this.bridge.getGuildExpansionSettings(guild.id);
      const stickyEnabled = settings?.stickyNowPlaying ?? true;
      const latestSession = this.lastSessions.get(guild.id);
      if (stickyEnabled && latestSession?.currentTrack && latestSession.voice.connected) {
        this.sticky.scheduleRepostForHumanMessage({
          guildId: guild.id,
          channelId: message.channelId,
          messageId: message.id,
          isBotOrWebhook: Boolean(message.author.bot || message.webhookId),
          stickyEnabled,
          epoch: this.audioCoordinator.getEpoch(guild.id),
          panelKey: latestSession.currentTrack.queueItemId ?? latestSession.currentTrack.id,
          canRepostNow: () => {
            const s = this.lastSessions.get(guild.id);
            return Boolean(s?.currentTrack && s.voice.connected);
          },
          buildPayload: () => this.buildStickyNowPlayingPayload(guild.id),
          sendToChannel: (channelId, payload) => this.sendStickyPanelToChannel(channelId, payload)
        });
      }
    }
  }

  private async handleInteraction(interaction: Interaction): Promise<void> {
    try {
      if (interaction.isChatInputCommand()) {
        await this.handleSlashCommand(interaction);
      } else if (interaction.isButton()) {
        await this.handleButton(interaction);
      } else if (interaction.isStringSelectMenu()) {
        await this.handleSelectMenu(interaction);
      } else if (interaction.isModalSubmit()) {
        await this.handleModalSubmit(interaction);
      }
    } catch (error) {
      const msg = sanitizeErrorMessage(error);
      console.error(`[SONORA BOT] Unhandled interaction error: ${msg}`);
      if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
        await interaction
          .reply({
            embeds: [buildErrorEmbed('Interaction Failed', msg, this.getBrandContext())],
            flags: MessageFlags.Ephemeral
          })
          .catch(() => undefined);
      }
    }
  }

  private async handleSelectMenu(interaction: StringSelectMenuInteraction): Promise<void> {
    if (await handleTempVcSelectInteraction(interaction, this.getBrandContext())) {
      return;
    }
    await handleHelpComponentInteraction(
      interaction,
      this.config,
      this.getBrandContext(),
      (gId) => this.bridge.getGuildDjRoleId(gId),
      (gId) => this.bridge.getGuildPrefix(gId),
      undefined,
      (gId) => this.bridge.getEffectiveAllowedUserIds(gId)
    );
  }

  private async handleModalSubmit(interaction: ModalSubmitInteraction): Promise<void> {
    if (await handleTempVcModalSubmit(interaction, this.tempVc, this.getBrandContext())) {
      return;
    }
    if (interaction.customId === 'teaa:confess:modal_submit') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const rawText = interaction.fields.getTextInputValue('confession_text');
      const sanitized = sanitizeConfessionContent(rawText);
      if (!sanitized || sanitized.length < 5) {
        await interaction.editReply({ content: 'Confessions must be at least 5 characters long.' });
        return;
      }

      const repo = createApiCommunityPrefixRepo(
        `http://${this.config.apiHost}:${this.config.apiPort}`,
        this.config.dashboard.sessionSecret,
        { userId: interaction.user.id }
      );

      const pendingRecord = await Promise.resolve(
        repo.createPendingConfession({
          guildId: interaction.guildId ?? '',
          authorId: interaction.user.id,
          content: sanitized
        })
      ).catch(() => null);

      if (!pendingRecord) {
        await interaction.editReply({ content: 'Failed to submit confession. Please try again.' });
        return;
      }

      const guild = interaction.guild;
      let logChannel = guild?.channels.cache.find(
        (c): c is TextChannel => c.type === ChannelType.GuildText && c.name === 'confession-logs'
      );

      if (logChannel) {
        const modEmbed = new EmbedBuilder()
          .setColor(0xfee75c)
          .setTitle(`Pending Confession #${pendingRecord.id}`)
          .setDescription(sanitized)
          .addFields(
            { name: 'Author (Private Audit)', value: `<@${interaction.user.id}> (ID: \`${interaction.user.id}\`)`, inline: true },
            { name: 'Submitted At', value: `<t:${Math.floor(Date.now() / 1000)}:R>`, inline: true }
          )
          .setFooter({ text: 'Teaa~ Confession Moderation • Staff & Owner Only' });

        const modRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(`teaa:confess:approve:${pendingRecord.id}`)
            .setLabel('Approve & Publish')
            .setStyle(ButtonStyle.Success),
          new ButtonBuilder()
            .setCustomId(`teaa:confess:reject:${pendingRecord.id}`)
            .setLabel('Reject')
            .setStyle(ButtonStyle.Danger)
        );

        const logMsg = await logChannel.send({ embeds: [modEmbed], components: [modRow] }).catch(() => null);
        if (logMsg) {
          await Promise.resolve(
            repo.updateConfessionStatus({
              guildId: interaction.guildId ?? '',
              id: pendingRecord.id,
              status: 'pending',
              reviewedBy: '',
              logMessageId: logMsg.id
            })
          ).catch(() => undefined);
        }
      }

      await interaction.editReply({
        content: 'Your anonymous confession has been submitted for staff review! It will appear in #confessions once approved.'
      });
      return;
    }

    if (interaction.customId.startsWith('teaa:confess:reply_modal:')) {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const confessionId = Number(interaction.customId.split(':')[3]);
      const rawReply = interaction.fields.getTextInputValue('reply_text');
      const sanitized = sanitizeConfessionContent(rawReply);

      const repo = createApiCommunityPrefixRepo(
        `http://${this.config.apiHost}:${this.config.apiPort}`,
        this.config.dashboard.sessionSecret,
        { userId: interaction.user.id }
      );

      const updatedRecord = await Promise.resolve(
        repo.addConfessionReply({ confessionId, content: sanitized })
      ).catch(() => null);

      if (updatedRecord && updatedRecord.channelId && updatedRecord.messageId) {
        const pubChannel = interaction.guild?.channels.cache.get(updatedRecord.channelId) as TextChannel;
        if (pubChannel) {
          const pubMsg = await pubChannel.messages.fetch(updatedRecord.messageId).catch(() => null);
          if (pubMsg) {
            const existingEmbed = pubMsg.embeds[0];
            if (existingEmbed) {
              const newEmbed = EmbedBuilder.from(existingEmbed);
              const replyLines = (updatedRecord.replies ?? []).map((r: { content: string }, idx: number) => `**Reply #${idx + 1}:** ${r.content}`);
              const fields = newEmbed.data.fields?.filter((f) => !f.name.startsWith('Replies')) ?? [];
              fields.push({ name: `Replies (${replyLines.length})`, value: replyLines.join('\n\n').slice(0, 1024) });
              newEmbed.setFields(fields);
              await pubMsg.edit({ embeds: [newEmbed] }).catch(() => undefined);
            }
          }
        }
      }

      await interaction.editReply({
        content: `Your anonymous reply to Confession #${confessionId} has been published!`
      });
      return;
    }

    if (interaction.customId === 'teaa:suggest:modal_submit') {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const rawText = interaction.fields.getTextInputValue('suggestion_text');
      const sanitized = sanitizeConfessionContent(rawText);

      const repo = createApiCommunityPrefixRepo(
        `http://${this.config.apiHost}:${this.config.apiPort}`,
        this.config.dashboard.sessionSecret,
        { userId: interaction.user.id }
      );

      const suggestion = await Promise.resolve(
        repo.createSuggestion({
          guildId: interaction.guildId ?? '',
          authorId: interaction.user.id,
          content: sanitized,
          channelId: interaction.channelId
        })
      ).catch(() => null);

      if (!suggestion) {
        await interaction.editReply({ content: 'Failed to create suggestion.' });
        return;
      }

      const embed = buildSuggestionEmbed(suggestion);
      const buttons = buildSuggestionButtons(suggestion.id);
      const ch = interaction.channel as TextChannel;
      if (ch) {
        await ch.send({ embeds: [embed], components: [buttons] }).catch(() => undefined);
      }

      await interaction.editReply({ content: `Suggestion #${suggestion.id} published!` });
      return;
    }

    await this.games.handleModalSubmit(interaction);
  }

  private extractRoleIds(interaction: Interaction): string[] {
    const member = interaction.member;
    if (!member) return [];
    if (member instanceof GuildMember) {
      return Array.from(member.roles.cache.keys());
    }
    return Array.isArray(member.roles) ? member.roles : [];
  }

  private isMemberServerAdmin(member: GuildMember | null | undefined, guildId: string): boolean {
    if (!member) return false;
    if (member.guild?.ownerId && member.id === member.guild.ownerId) return true;
    return (
      member.permissions.has(PermissionFlagsBits.Administrator) ||
      member.permissions.has(PermissionFlagsBits.ManageGuild)
    );
  }

  private extractIsServerAdmin(interaction: Interaction): boolean {
    const member = interaction.member;
    if (!member) return false;
    if (member instanceof GuildMember) {
      return this.isMemberServerAdmin(member, interaction.guildId ?? '');
    }
    const rawPerms = (member as { permissions?: string | { has?: (flag: bigint) => boolean } }).permissions;
    if (typeof rawPerms === 'string') {
      try {
        const bits = BigInt(rawPerms);
        return (
          (bits & PermissionFlagsBits.Administrator) !== 0n ||
          (bits & PermissionFlagsBits.ManageGuild) !== 0n
        );
      } catch {
        return false;
      }
    }
    return false;
  }

  private checkBasePermission(
    interaction: Interaction,
    options?: { djOnlyPlayback?: boolean }
  ): { allowed: boolean; reason: string } {
    const guildId = interaction.guildId ?? undefined;
    if (!guildId) {
      return {
        allowed: false,
        reason: 'Teaa~ commands can only be used inside an approved Discord server.'
      };
    }

    return evaluatePlaybackPermission({
      userId: interaction.user.id,
      guildId,
      userRoleIds: this.extractRoleIds(interaction),
      ownerIds: this.bridge.getEffectiveOwnerIds(),
      allowedUserIds: this.bridge.getEffectiveAllowedUserIds(guildId),
      allowedGuildIds: this.config.discord.allowedGuildIds,
      djRoleId: this.bridge.getGuildDjRoleId(guildId),
      djOnlyPlayback: Boolean(options?.djOnlyPlayback),
      isServerAdmin: this.extractIsServerAdmin(interaction)
    });
  }

  private async ensureSlashPlaybackAccess(
    interaction: ChatInputCommandInteraction,
    guild: Guild,
    brand?: EmbedBrandContext
  ): Promise<boolean> {
    const djOnly = this.bridge.isGuildDjOnlyPlayback(guild.id);
    if (!djOnly) return true;
    const perm = this.checkBasePermission(interaction, { djOnlyPlayback: true });
    if (!perm.allowed) {
      await interaction.reply({
        embeds: [buildErrorEmbed('Access Denied', perm.reason, brand)],
        flags: MessageFlags.Ephemeral
      });
      return false;
    }
    return true;
  }

  private async handleSlashCommand(interaction: ChatInputCommandInteraction): Promise<void> {
    const perm = this.checkBasePermission(interaction);
    const brand = this.getBrandContext();
    if (!perm.allowed) {
      await interaction.reply({
        embeds: [buildErrorEmbed('Access Denied', perm.reason, brand)],
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    const guild = interaction.guild;
    if (!guild) return;

    const mutatingMusicSlash = new Set([
      'join',
      'play',
      'pause',
      'resume',
      'skip',
      'previous',
      'stop',
      'volume',
      'shuffle',
      'loop',
      'autoplay',
      'eq',
      'remove',
      'clear',
      'leave',
      'disconnect'
    ]);
    if (mutatingMusicSlash.has(interaction.commandName)) {
      const ok = await this.ensureSlashPlaybackAccess(interaction, guild, brand);
      if (!ok) return;
    }

    try {
      switch (interaction.commandName) {
        case 'restart': {
          if (!this.bridge.isEffectiveOwner(interaction.user.id)) {
            await interaction.reply({
              content: 'Only the configured Teaa~ bot owner may execute $restart.',
              flags: MessageFlags.Ephemeral
            });
            break;
          }
          if (this.isRestarting()) {
            await interaction.reply({
              content: 'A bot restart is already in progress. Please wait…',
              flags: MessageFlags.Ephemeral
            });
            break;
          }
          await interaction.reply({
            content: 'Restarting Teaa~ bot…',
            flags: MessageFlags.Ephemeral
          });
          void this.requestRestart();
          break;
        }
        case 'join':
          await this.cmdJoin(interaction, guild);
          break;
        case 'play':
          await this.cmdPlay(interaction, guild);
          break;
        case 'pause':
          await this.cmdSimpleControl(interaction, guild, { action: 'pause' }, 'Paused playback.');
          break;
        case 'resume':
          await this.cmdSimpleControl(interaction, guild, { action: 'resume' }, 'Resumed playback.');
          break;
        case 'skip':
          await this.cmdSimpleControl(interaction, guild, { action: 'skip' }, 'Skipped to next track.');
          break;
        case 'previous':
          await this.cmdSimpleControl(interaction, guild, { action: 'previous' }, 'Returned to previous track.');
          break;
        case 'stop':
          await this.cmdSimpleControl(
            interaction,
            guild,
            { action: 'stop' },
            'Stopped music and cleared the queue. Staying connected in voice.'
          );
          break;
        case 'volume': {
          const level = interaction.options.getInteger('level', true);
          await this.cmdSimpleControl(
            interaction,
            guild,
            { action: 'volume', volume: level },
            `Playback volume set to **${level}%**.`
          );
          break;
        }
        case 'shuffle': {
          const current = await this.fetchGuildSession(guild, interaction);
          const next = !current.shuffle;
          await this.cmdSimpleControl(
            interaction,
            guild,
            { action: 'shuffle', enabled: next },
            `Queue shuffle is now **${next ? 'On' : 'Off'}**.`
          );
          break;
        }
        case 'eq': {
          const presetRaw = interaction.options.getString('preset', true);
          const preset = parseEqPreset(presetRaw) ?? 'studio';
          const nameCap = preset.charAt(0).toUpperCase() + preset.slice(1);
          await this.cmdSimpleControl(
            interaction,
            guild,
            { action: 'eq', preset },
            `Equalizer preset set to **${nameCap}** (${preset === 'studio' || preset === 'flat' ? 'Neutral 0 dB' : 'Calibrated Studio Filter'}).`
          );
          break;
        }
        case 'loop': {
          const current = await this.fetchGuildSession(guild, interaction);
          const nextMode = nextRepeatMode(current.repeatMode);
          const label = nextMode === 'track' ? 'Track' : nextMode === 'queue' ? 'Queue' : 'Off';
          await this.cmdSimpleControl(
            interaction,
            guild,
            { action: 'repeat', mode: nextMode },
            `Loop mode set to **${label}**.`
          );
          break;
        }
        case 'autoplay': {
          const explicit = interaction.options.getBoolean('enabled');
          const current = await this.fetchGuildSession(guild, interaction);
          const next = explicit ?? !current.autoplay;
          await this.cmdSimpleControl(
            interaction,
            guild,
            { action: 'autoplay', enabled: next },
            `YouTube Music Autoplay is now **${next ? 'On' : 'Off'}**.`
          );
          break;
        }
        case 'remove': {
          const pos = interaction.options.getInteger('position', true);
          await this.cmdSimpleControl(
            interaction,
            guild,
            { action: 'remove', index: pos - 1 },
            `Removed queued track **#${pos}**.`
          );
          break;
        }
        case 'clear':
          await this.cmdSimpleControl(
            interaction,
            guild,
            { action: 'clear' },
            'Cleared upcoming tracks from the queue.'
          );
          break;
        case 'leave':
        case 'disconnect':
          await this.cmdSimpleControl(
            interaction,
            guild,
            { action: 'disconnect', reason: `Disconnected by ${interaction.user.username}` },
            'Disconnected from the voice channel.'
          );
          break;
        case 'queue':
          await this.cmdQueue(interaction, guild);
          break;
        case 'nowplaying':
          await this.cmdNowPlaying(interaction, guild);
          break;
        case 'ping': {
          const banner = resolveBannerPresentation(this.config.discord.bannerUrl);
          const player = this.lavalink.getPlayer(guild.id);
          await interaction.reply({
            embeds: [
              buildPingEmbed({
                wsPingMs: this.client.ws.ping,
                bridgeConnected: this.bridge.isConnected(),
                lavalinkConnected: this.lavalinkConnected && this.lavalink.useable,
                lavalinkNodeId: this.lavalinkNodeId,
                lavalinkPingMs: player?.ping?.lavalink ?? null,
                config: this.config,
                brand,
                bannerImageUrl: banner.imageUrl
              })
            ],
            files: banner.files
          });
          break;
        }
        case 'status':
          {
            const ownerCheck = evaluateAdminPermission({
              userId: interaction.user.id,
              guildId: guild.id,
              ownerIds: this.config.discord.ownerIds,
              allowedGuildIds: this.config.discord.allowedGuildIds
            });
            if (!ownerCheck.allowed) {
              await interaction.reply({
                embeds: [
                  buildErrorEmbed(
                    'Owner Only',
                    PERMISSION_ERRORS.botOwnerRequired,
                    brand
                  )
                ],
                flags: MessageFlags.Ephemeral
              });
              break;
            }
          }
          await interaction.reply({
            embeds: [
              buildStatusEmbed(this.config, this.buildStatusSnapshot(), this.bridge.isConnected(), brand)
            ],
            flags: MessageFlags.Ephemeral
          });
          break;
        case 'help': {
          const query = interaction.options.getString('query');
          const callerMember =
            interaction.member instanceof GuildMember
              ? interaction.member
              : await guild.members.fetch(interaction.user.id).catch(() => null);
          const callerAccess = extractHelpCallerAccess(callerMember, interaction.user.id, this.config);
          const helpPayload = query?.trim()
            ? buildHelpSearchPayload({
                query,
                prefix: this.bridge.getGuildPrefix(guild.id),
                callerAccess,
                brand
              })
            : buildHelpCenterPayload({
                page: 'home',
                prefix: this.bridge.getGuildPrefix(guild.id),
                brand,
                bannerUrl: this.config.discord.bannerUrl,
                callerAccess
              });
          await interaction.reply({
            embeds: helpPayload.embeds,
            components: helpPayload.components,
            files: helpPayload.files,
            flags: MessageFlags.Ephemeral
          });
          break;
        }
        case 'vc':
          await handleVoiceUtilitySlashCommand(
            interaction,
            {
              tempVc: this.tempVc,
              dmService: this.dmService
            },
            brand
          );
          break;
        case 'mod':
        case 'nick':
        case 'nickreset':
          await handleModerationSlashCommand(
            interaction,
            { config: this.config, bridge: this.bridge, dmService: this.dmService },
            brand
          );
          break;
        case 'fun':
        case 'ship':
        case 'truth':
        case 'dare':
        case 'truthdare':
        case 'td':
        case 'wouldyourather':
        case 'wyr':
          await handleFunSlashCommand(
            interaction,
            { store: this.funStore, bridge: this.bridge },
            brand
          );
          break;
        case 'afk':
        case 'snipe':
        case 'editsnipe':
        case 'firstmessage':
        case 'serverstats':
        case 'giveaway':
          await handleUtilitySlashCommand(
            interaction,
            interaction.commandName,
            {
              bridge: this.bridge,
              snipes: this.snipes,
              client: this.client,
              dmService: this.dmService
            },
            brand
          );
          break;
        case 'rank':
        case 'rep':
          await handleLevelingSlashCommand(
            interaction,
            interaction.commandName,
            this.bridge,
            brand,
            this.dmService
          );
          break;
        case 'notifications':
          await handleNotificationsSlashCommand(interaction, {
            prefix: this.bridge.getGuildPrefix(guild.id),
            bridge: this.bridge,
            brand
          });
          break;
        case 'welcome':
        case 'goodbye':
          await handleWelcomeSlashCommand(
            interaction,
            interaction.commandName,
            this.bridge,
            brand
          );
          break;
        case 'reactionrole':
          await handleReactionRoleSlashCommand(interaction, this.bridge, brand);
          break;
        case 'automod':
          await handleAutomodSlashCommand(interaction, this.bridge, brand);
          break;
        case 'alias':
        case 'config':
          await handleCustomizationSlashCommand(
            interaction,
            interaction.commandName,
            {
              config: this.config,
              store: this.bridge,
              bridge: this.bridge,
              activePrefix: this.bridge.getGuildPrefix(guild.id)
            },
            brand
          );
          break;
        case 'serverlogs':
        case 'serverconfig':
          await handleServerOwnerSlashCommand(interaction, {
            config: this.config,
            bridge: this.bridge,
            communityRepo: createApiCommunityPrefixRepo(
              `http://${this.config.apiHost}:${this.config.apiPort}`,
              this.config.dashboard.sessionSecret,
              { userId: interaction.user.id, isServerAdmin: this.isMemberServerAdmin(interaction.member as GuildMember | null, guild.id) }
            ),
            brand
          });
          break;
        case 'game':
          await this.games.handleSlashCommand(interaction);
          break;
        case 'settings':
          await handleSettingsSlashCommand(
            interaction,
            {
              config: this.config,
              store: this.bridge,
              getDjRoleId: (gId) => this.bridge.getGuildDjRoleId(gId)
            },
            brand
          );
          break;
        case 'access':
          await handleAccessSlashCommand(
            interaction,
            {
              config: this.config,
              store: this.bridge,
              getDjRoleId: (gId) => this.bridge.getGuildDjRoleId(gId)
            },
            brand
          );
          break;
        case 'noprefix':
          await handleNoPrefixSlashCommand(
            interaction,
            {
              config: this.config,
              store: this.bridge,
              getDjRoleId: (gId) => this.bridge.getGuildDjRoleId(gId)
            },
            brand
          );
          break;
        case 'wallet':
        case 'daily':
        case 'rewards':
        case 'leaderboard':
        case 'claim':
        case 'token':
          await handleTokenSlashCommand(
            interaction,
            {
              config: this.config,
              tokenBridge: this.bridge,
              getDjRoleId: (gId) => this.bridge.getGuildDjRoleId(gId),
              getAllowedUserIds: (gId) => this.bridge.getEffectiveAllowedUserIds(gId)
            },
            this.bridge.getGuildPrefix(guild.id),
            brand
          );
          break;
        case 'favourite':
        case 'history':
        case 'playlist':
          await handleLibrarySlashCommand(
            interaction,
            this.bridge.getGuildPrefix(guild.id),
            {
              config: this.config,
              bridge: this.bridge,
              getDjRoleId: (gId) => this.bridge.getGuildDjRoleId(gId),
              getAllowedUserIds: (gId) => this.bridge.getEffectiveAllowedUserIds(gId),
              onSessionLoaded: (gId, s) => {
                this.lastSessions.set(gId, s);
                void this.voiceStatus.syncSession(s);
                this.syncGlobalPresence();
              }
            },
            brand
          );
          break;
        default: {
          await handleGeneralSlashCommand(interaction, {
            config: this.config,
            brand,
            polls: this.polls,
            reminderBridge: this.bridge,
            dmRateLimiter: this.dmRateLimiter,
            dmService: this.dmService,
            getDjRoleId: (gId) => this.bridge.getGuildDjRoleId(gId),
            getAllowedUserIds: (gId) => this.bridge.getEffectiveAllowedUserIds(gId),
            getTelemetry: () => this.buildGeneralTelemetry(guild.id)
          });
          break;
        }
      }
    } catch (error) {
      const msg = sanitizeErrorMessage(error);
      const replyPayload = {
        embeds: [buildErrorEmbed('Command Failed', msg)],
        flags: MessageFlags.Ephemeral
      } as const;

      if (interaction.deferred || interaction.replied) {
        await interaction.editReply({ embeds: [buildErrorEmbed('Command Failed', msg)] });
      } else {
        await interaction.reply(replyPayload);
      }
    }
  }

  private async joinVoiceChannel(
    guild: Guild,
    voiceChannel: VoiceBasedChannel,
    textChannelId: string
  ): Promise<{ channelId: string; channelName: string; session?: PlaybackSessionState }> {
    if (!this.lavalinkConnected || !this.lavalink.useable) {
      throw new Error(
        'Audio Engine Offline: Lavalink is not connected right now. Start Lavalink (.\\scripts\\lavalink.ps1) first.'
      );
    }

    await this.audioCoordinator.waitForPendingDisconnect(guild.id);

    // Fetch authoritative volume BEFORE creating/connecting player so restored sessions apply exact volume immediately
    let session: PlaybackSessionState | undefined;
    if (this.bridge.isConnected()) {
      session = await this.bridge.getSession(guild.id, guild.name).catch(() => undefined);
      if (session) {
        this.audioCoordinator.syncSessionVolume(guild.id, session.volume);
        this.lastSessions.set(guild.id, session);
      }
    }
    const targetVolume = this.audioCoordinator.getVolume(guild.id, session ?? this.lastSessions.get(guild.id));

    let existingPlayer = this.lavalink.getPlayer(guild.id);
    if (existingPlayer?.voiceChannelId && existingPlayer.voiceChannelId !== voiceChannel.id) {
      if (existingPlayer.connected || existingPlayer.playing || existingPlayer.paused) {
        throw new Error(
          `Teaa~ is currently active in <#${existingPlayer.voiceChannelId}>. Join that voice channel or use \`$leave\`.`
        );
      }
      await this.audioCoordinator.destroyPlayerSafely({
        guildId: guild.id,
        getPlayer: () => this.lavalink.getPlayer(guild.id) as unknown as ManagedLavalinkPlayer | undefined,
        reason: 'Replacing stale player before channel join'
      });
      existingPlayer = undefined;
    }

    if (existingPlayer && !existingPlayer.connected && !existingPlayer.playing && !existingPlayer.paused) {
      await this.audioCoordinator.destroyPlayerSafely({
        guildId: guild.id,
        getPlayer: () => this.lavalink.getPlayer(guild.id) as unknown as ManagedLavalinkPlayer | undefined,
        reason: 'Cleaning up disconnected idle player before rejoin'
      });
      existingPlayer = undefined;
    }

    const alreadyConnected = Boolean(
      existingPlayer &&
        existingPlayer.voiceChannelId === voiceChannel.id &&
        (existingPlayer.connected || existingPlayer.voice?.sessionId)
    );

    const player =
      existingPlayer ??
      this.lavalink.createPlayer({
        guildId: guild.id,
        voiceChannelId: voiceChannel.id,
        textChannelId,
        selfDeaf: true,
        volume: targetVolume
      });

    if (!alreadyConnected) {
      // Clear any residual lavalink-client queue only on fresh join / reconnect so
      // queuing behind active playback never clears the playing track.
      this.audioCoordinator.clearPlayerQueue(player as unknown as ManagedLavalinkPlayer);
      this.audioCoordinator.bumpEpoch(guild.id);
    }

    if (!player.voiceChannelId || (!player.connected && !player.voice?.sessionId)) {
      await player.connect();
    }
    await this.audioCoordinator
      .applyVolumeToPlayer(player as unknown as ManagedLavalinkPlayer, targetVolume)
      .catch(() => undefined);

    this.publishVoiceSnapshot(guild, voiceChannel);
    this.syncGlobalPresence();

    return {
      channelId: voiceChannel.id,
      channelName: voiceChannel.name,
      session
    };
  }

  private async cmdJoin(interaction: ChatInputCommandInteraction, guild: Guild): Promise<void> {
    const brand = this.getBrandContext();
    const member =
      interaction.member instanceof GuildMember
        ? interaction.member
        : await guild.members.fetch(interaction.user.id);
    const voiceChannel = member.voice.channel;
    if (!voiceChannel) {
      await interaction.reply({
        embeds: [
          buildErrorEmbed(
            'Join Voice First',
            'You must join a Discord voice channel before running `/join`.',
            brand
          )
        ],
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    const joined = await this.joinVoiceChannel(guild, voiceChannel, interaction.channelId);
    if (joined.session) {
      this.lastSessions.set(guild.id, joined.session);
    }
    const embed = new EmbedBuilder()
      .setColor(0xb9a1d6)
      .setAuthor({ name: `${BRAND_NAME} · Voice Ready`, iconURL: brand.botAvatarUrl || undefined })
      .setDescription(`Connected to **${joined.channelName}**. Waiting for your music.`)
      .setFooter({
        text: `${BRAND_NAME} · ${BRAND_TAGLINE} · ${guild.name}`,
        iconURL: brand.botAvatarUrl || undefined
      });
    if (brand.botAvatarUrl) {
      embed.setThumbnail(brand.botAvatarUrl);
    }
    await interaction.reply({ embeds: [embed] });
  }

  private async playYouTubeMusicQuery(params: {
    guild: Guild;
    voiceChannel: VoiceBasedChannel;
    textChannelId: string;
    userId: string;
    username: string;
    avatarUrl?: string;
    userRoleIds: string[];
    rawQuery: string;
    onProgressEmbed?: (embed: EmbedBuilder) => Promise<void>;
  }): Promise<PrefixPlayOutcome> {
    const {
      guild,
      voiceChannel,
      textChannelId,
      userId,
      username,
      avatarUrl,
      userRoleIds,
      rawQuery,
      onProgressEmbed
    } = params;
    const brand = this.getBrandContext();

    if (!this.lavalinkConnected || !this.lavalink.useable) {
      throw new Error(
        'Audio Engine Offline: Lavalink is not connected right now. Start Lavalink (.\\scripts\\lavalink.ps1) and check $ping.'
      );
    }

    const classified = classifyPlayQuery(rawQuery);
    if (classified.kind === 'rejected') {
      throw new Error(classified.reason);
    }

    const sourceCheck = isProviderEnabledOnNode('youtube', this.enabledSources);
    if (!sourceCheck.enabled) {
      throw new Error(sourceCheck.reason || 'YouTube Music source is disabled on Lavalink.');
    }

    await this.joinVoiceChannel(guild, voiceChannel, textChannelId);
    const player = this.lavalink.getPlayer(guild.id);
    if (!player) {
      throw new Error('Failed to initialize Discord voice player.');
    }

    // ── Smart Spotify Link Resolution -> YouTube Music Playback ─────────────
    if (classified.kind === 'spotify') {
      const resolved = await this.spotify.resolve(classified.canonicalUrl, MAX_PLAYLIST_IMPORT_TRACKS);
      if (resolved.tracks.length === 0) {
        throw new Error(`No playable tracks were found inside that Spotify ${resolved.resourceType}.`);
      }

      const matchSummary = await matchSpotifyResourceToYouTubeMusic({
        resource: resolved,
        searchYouTubeMusic: async (query) => {
          const res = await player.search(
            { query, source: 'ytmsearch' },
            { id: userId, username }
          );
          return res.loadType === 'error' ? [] : res.tracks;
        },
        onProgress:
          resolved.tracks.length > 1 && onProgressEmbed
            ? async (completed, total, matchedSoFar) => {
                const progressEmbed = buildPlaylistImportEmbed({
                  summary: {
                    resourceName: resolved.name,
                    resourceType: resolved.resourceType,
                    totalRequested: resolved.totalTracks,
                    matched: [],
                    failed: [],
                    skippedDuplicates: 0
                  },
                  artworkUrl: resolved.artworkUrl,
                  requesterName: username,
                  brand,
                  inProgress: { completed, total, matchedSoFar }
                });
                await onProgressEmbed(progressEmbed);
              }
            : undefined
      });

      if (matchSummary.matched.length === 0) {
        throw new Error(
          `None of the tracks in "${resolved.name}" matched an available YouTube Music stream.`
        );
      }

      if (!this.lastSessions.get(guild.id)?.currentTrack) {
        // Prevent trackStart from posting a duplicate panel before this reply registers.
        this.pendingInitialNowPlayingReply.add(guild.id);
      }

      let firstEnqueuedTrack: Track | null = null;
      let firstEnqueueSession: PlaybackSessionState | null = null;
      let latestSession: PlaybackSessionState | null = null;
      for (const entry of matchSummary.matched) {
        const mapped = mapLavalinkTrackToSonora(entry.lavaTrack, {
          requesterId: userId,
          requesterName: username,
          requesterAvatarUrl: avatarUrl
        });
        const enriched: Track = {
          ...mapped,
          album: entry.meta.album ?? mapped.album,
          queueItemId: crypto.randomUUID()
        };
        this.cacheLavaTrack(enriched.id, entry.lavaTrack);
        latestSession = await this.bridge.sendCommand({
          userId,
          guildId: guild.id,
          guildName: guild.name,
          userRoleIds,
          command: { action: 'enqueue', track: enriched }
        });
        if (!firstEnqueuedTrack) {
          firstEnqueuedTrack = enriched;
          firstEnqueueSession = latestSession;
        }
      }

      if (!latestSession || !firstEnqueuedTrack || !firstEnqueueSession) {
        throw new Error('Failed to enqueue matched tracks into the shared playback session.');
      }

      const displaySession: PlaybackSessionState = latestSession.voice.connected
        ? latestSession
        : {
            ...latestSession,
            voice: {
              ...latestSession.voice,
              connected: true,
              channelId: voiceChannel.id,
              channelName: voiceChannel.name
            }
          };
      this.lastSessions.set(guild.id, displaySession);
      this.syncGlobalPresence();

      if (resolved.tracks.length > 1 && onProgressEmbed) {
        await onProgressEmbed(
          buildPlaylistImportEmbed({
            summary: matchSummary,
            artworkUrl: resolved.artworkUrl,
            requesterName: username,
            brand
          })
        );
      }

      const singleMeta = matchSummary.matched[0]!;
      const livePosMs = player.playing && !player.paused ? player.position : undefined;
      const baseOutcome = this.buildEnqueuePlayOutcome({
        displaySession,
        firstEnqueuedTrack,
        firstEnqueueSession,
        addedCount: matchSummary.matched.length,
        playlistName: resolved.name,
        playerPositionMs: livePosMs
      });

      const bannerText =
        resolved.tracks.length > 1
          ? `Imported **${matchSummary.matched.length}/${matchSummary.totalRequested}** tracks from **${resolved.name}** (${
              matchSummary.failed.length
            } unmatched${matchSummary.skippedDuplicates > 0 ? `, ${matchSummary.skippedDuplicates} duplicate(s)` : ''}).`
          : baseOutcome.mode === 'queued'
            ? resolved.note
              ? `Matched Spotify track **${singleMeta.meta.title}** *(approximate oEmbed match)* on YouTube Music.`
              : undefined
            : `Matched Spotify track **${singleMeta.meta.title}**${
                resolved.note ? ' *(approximate oEmbed match)*' : ''
              } on YouTube Music.`;

      return { ...baseOutcome, bannerText };
    }

    const searchResult = await player.search(
      { query: classified.query, source: classified.source },
      { id: userId, username }
    );

    if (searchResult.loadType === 'error') {
      throw new Error(formatLavalinkLoadError(searchResult.exception, rawQuery));
    }

    if (searchResult.loadType === 'empty' || searchResult.tracks.length === 0) {
      throw new Error(
        `No matching tracks were found on YouTube Music for "${rawQuery}". Try another title, artist, or YouTube Music URL.`
      );
    }

    let tracksToQueue: AnyLavaTrack[];
    if (searchResult.loadType === 'playlist') {
      tracksToQueue = searchResult.tracks.slice(0, MAX_PLAYLIST_IMPORT_TRACKS);
    } else {
      const selected = selectBestYouTubeMusicTrack(searchResult.tracks, rawQuery);
      tracksToQueue = selected ? [selected] : [searchResult.tracks[0]!];
    }

    if (!this.lastSessions.get(guild.id)?.currentTrack) {
      // Prevent trackStart from posting a duplicate panel before this reply registers.
      this.pendingInitialNowPlayingReply.add(guild.id);
    }

    let firstEnqueuedTrack: Track | null = null;
    let firstEnqueueSession: PlaybackSessionState | null = null;
    let latestSession: PlaybackSessionState | null = null;
    for (const lavaTrack of tracksToQueue) {
      const mapped = mapLavalinkTrackToSonora(lavaTrack, {
        requesterId: userId,
        requesterName: username,
        requesterAvatarUrl: avatarUrl
      });
      const mappedTrack: Track = {
        ...mapped,
        queueItemId: crypto.randomUUID()
      };
      this.cacheLavaTrack(mappedTrack.id, lavaTrack);

      latestSession = await this.bridge.sendCommand({
        userId,
        guildId: guild.id,
        guildName: guild.name,
        userRoleIds,
        command: { action: 'enqueue', track: mappedTrack }
      });
      if (!firstEnqueuedTrack) {
        firstEnqueuedTrack = mappedTrack;
        firstEnqueueSession = latestSession;
      }
    }

    if (!latestSession || !firstEnqueuedTrack || !firstEnqueueSession) {
      throw new Error('Failed to enqueue track into the shared playback session.');
    }

    const displaySession: PlaybackSessionState = latestSession.voice.connected
      ? latestSession
      : {
          ...latestSession,
          voice: {
            ...latestSession.voice,
            connected: true,
            channelId: voiceChannel.id,
            channelName: voiceChannel.name
          }
        };
    this.lastSessions.set(guild.id, displaySession);
    this.syncGlobalPresence();

    const addedCount = tracksToQueue.length;
    const livePosMs = player.playing && !player.paused ? player.position : undefined;
    const baseOutcome = this.buildEnqueuePlayOutcome({
      displaySession,
      firstEnqueuedTrack,
      firstEnqueueSession,
      addedCount,
      playlistName: searchResult.playlist?.name || 'YouTube Music Playlist',
      playerPositionMs: livePosMs
    });

    const bannerText =
      addedCount > 1 && baseOutcome.mode === 'started'
        ? `Added **${addedCount}** tracks from **${searchResult.playlist?.name || 'YouTube Music Playlist'}** to the queue.`
        : undefined;

    return { ...baseOutcome, bannerText };
  }

  private buildEnqueuePlayOutcome(params: {
    displaySession: PlaybackSessionState;
    firstEnqueuedTrack: Track;
    firstEnqueueSession: PlaybackSessionState;
    addedCount: number;
    playlistName?: string;
    playerPositionMs?: number;
  }): PrefixPlayOutcome {
    const {
      displaySession,
      firstEnqueuedTrack,
      firstEnqueueSession,
      addedCount,
      playlistName,
      playerPositionMs
    } = params;

    const firstItemId = firstEnqueuedTrack.queueItemId;
    const startedAtFirstEnqueue = firstItemId
      ? firstEnqueueSession.currentTrack?.queueItemId === firstItemId
      : firstEnqueueSession.currentTrack?.id === firstEnqueuedTrack.id &&
        firstEnqueueSession.queue.length === 0;
    const playingNow = firstItemId
      ? displaySession.currentTrack?.queueItemId === firstItemId
      : false;

    if (startedAtFirstEnqueue || playingNow) {
      return { session: displaySession, mode: 'started' };
    }

    const matchedIndex = displaySession.queue.findIndex((item) =>
      firstItemId ? item.queueItemId === firstItemId : item.id === firstEnqueuedTrack.id
    );
    const position = matchedIndex >= 0 ? matchedIndex + 1 : Math.max(1, displaySession.queue.length);
    const queuedTrack = matchedIndex >= 0 ? displaySession.queue[matchedIndex]! : firstEnqueuedTrack;
    const estimatedWaitMs =
      matchedIndex >= 0
        ? computeEstimatedWaitMs(displaySession, position, playerPositionMs)
        : null;

    return {
      session: displaySession,
      mode: 'queued',
      queued: {
        track: queuedTrack,
        position,
        queueLength: displaySession.queue.length,
        estimatedWaitMs,
        addedCount: addedCount > 1 ? addedCount : undefined,
        playlistName
      }
    };
  }

  private async cmdPlay(interaction: ChatInputCommandInteraction, guild: Guild): Promise<void> {
    const brand = this.getBrandContext();
    if (!this.lavalinkConnected || !this.lavalink.useable) {
      await interaction.reply({
        embeds: [
          buildErrorEmbed(
            'Audio Engine Offline',
            'Lavalink is not connected right now. Start Lavalink (`./scripts/lavalink.ps1`) and check `/status`.',
            brand
          )
        ],
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    const member =
      interaction.member instanceof GuildMember
        ? interaction.member
        : await guild.members.fetch(interaction.user.id);
    const voiceChannel = member.voice.channel;
    if (!voiceChannel) {
      await interaction.reply({
        embeds: [buildErrorEmbed('Join Voice First', 'Join a Discord voice channel before running `/play`.', brand)],
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    const existingPlayer = this.lavalink.getPlayer(guild.id);
    if (existingPlayer?.voiceChannelId && existingPlayer.voiceChannelId !== voiceChannel.id) {
      await interaction.reply({
        embeds: [
          buildErrorEmbed(
            'Already Active Elsewhere',
            `Teaa~ is currently connected to <#${existingPlayer.voiceChannelId}>. Join that channel or use \`/disconnect\`.`,
            brand
          )
        ],
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    const rawQuery = interaction.options.getString('query', true);
    const classified = classifyPlayQuery(rawQuery);
    if (classified.kind === 'rejected') {
      await interaction.reply({
        embeds: [buildErrorEmbed('YouTube Music Required', classified.reason, brand)],
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    await interaction.deferReply();

    const outcome = await this.playYouTubeMusicQuery({
      guild,
      voiceChannel,
      textChannelId: interaction.channelId,
      userId: interaction.user.id,
      username: interaction.user.username,
      avatarUrl: interaction.user.displayAvatarURL({ size: 128 }),
      userRoleIds: this.extractRoleIds(interaction),
      rawQuery,
      onProgressEmbed: async (embed) => {
        await interaction.editReply({ embeds: [embed] }).catch(() => undefined);
      }
    });

    if (outcome.mode === 'queued' && outcome.queued) {
      await interaction.editReply({
        content: outcome.bannerText ?? null,
        embeds: [buildQueuedTrackEmbed(outcome.session, outcome.queued, brand)],
        components: [],
        files: []
      });
      void this.voiceStatus.syncSession(outcome.session);
      return;
    }

    const banner = resolveBannerPresentation(this.config.discord.bannerUrl);
    const replyMessage = await interaction.editReply({
      content: outcome.bannerText ?? null,
      embeds: [buildNowPlayingEmbed(outcome.session, brand, { bannerImageUrl: banner.imageUrl })],
      components: buildNowPlayingComponents(outcome.session),
      files: banner.files
    });
    this.pendingInitialNowPlayingReply.delete(guild.id);
    await this.sticky.registerPostedPanel({
      guildId: guild.id,
      channelId: replyMessage.channelId || interaction.channelId,
      message: replyMessage,
      epoch: this.audioCoordinator.getEpoch(guild.id),
      panelKey: outcome.session.currentTrack?.queueItemId ?? outcome.session.currentTrack?.id ?? null
    });
    void this.voiceStatus.syncSession(outcome.session);
  }

  private async cmdSimpleControl(
    interaction: ChatInputCommandInteraction,
    guild: Guild,
    command: Parameters<ApiBridgeClient['sendCommand']>[0]['command'],
    successMessage: string
  ): Promise<void> {
    const brand = this.getBrandContext();
    const session = await this.bridge.sendCommand({
      userId: interaction.user.id,
      guildId: guild.id,
      guildName: guild.name,
      userRoleIds: this.extractRoleIds(interaction),
      command
    });
    this.lastSessions.set(guild.id, session);
    await interaction.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0xb9a1d6)
          .setAuthor({ name: `${BRAND_NAME} · Playback`, iconURL: brand.botAvatarUrl || undefined })
          .setDescription(successMessage)
      ]
    });
    this.syncGlobalPresence();
    void this.refreshTrackedNowPlayingMessage(guild.id, session);
  }

  private async cmdQueue(interaction: ChatInputCommandInteraction, guild: Guild): Promise<void> {
    const page = interaction.options.getInteger('page') ?? 1;
    const session = await this.fetchGuildSession(guild, interaction);
    await interaction.reply({
      embeds: [buildQueueEmbed(session, page, this.getBrandContext())],
      components: buildQueueComponents(session, page)
    });
  }

  private async cmdNowPlaying(interaction: ChatInputCommandInteraction, guild: Guild): Promise<void> {
    const session = await this.fetchGuildSession(guild, interaction);
    const banner = resolveBannerPresentation(this.config.discord.bannerUrl);
    await interaction.reply({
      embeds: [buildNowPlayingEmbed(session, this.getBrandContext(), { bannerImageUrl: banner.imageUrl })],
      components: buildNowPlayingComponents(session),
      files: banner.files
    });
    const replyMessage = await interaction.fetchReply().catch(() => null);
    if (replyMessage) {
      await this.sticky.registerPostedPanel({
        guildId: guild.id,
        channelId: replyMessage.channelId || interaction.channelId,
        message: replyMessage,
        epoch: this.audioCoordinator.getEpoch(guild.id),
        panelKey: session.currentTrack?.queueItemId ?? session.currentTrack?.id ?? null
      });
    }
  }

  private extractUserVoiceChannelId(interaction: Interaction): string | null {
    if (interaction.member instanceof GuildMember) {
      return interaction.member.voice.channelId ?? null;
    }
    if (interaction.guild) {
      return interaction.guild.voiceStates.cache.get(interaction.user.id)?.channelId ?? null;
    }
    return null;
  }

  private resolveMessageBannerImageUrl(message: Message): string | undefined {
    if (this.config.discord.bannerUrl.trim()) {
      return this.config.discord.bannerUrl.trim();
    }
    if (message.attachments?.some((att) => att.name === 'sonora-banner.png')) {
      return 'attachment://sonora-banner.png';
    }
    return undefined;
  }

  private async handleButton(interaction: ButtonInteraction): Promise<void> {
    if (interaction.customId === 'teaa:confess:open_modal' || interaction.customId === 'teaa:confess:open') {
      const modal = new ModalBuilder()
        .setCustomId('teaa:confess:modal_submit')
        .setTitle('Anonymous Confession');

      const textInput = new TextInputBuilder()
        .setCustomId('confession_text')
        .setLabel('Your Confession')
        .setStyle(TextInputStyle.Paragraph)
        .setPlaceholder('Type your anonymous confession here...')
        .setMinLength(5)
        .setMaxLength(2000)
        .setRequired(true);

      modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(textInput));
      await interaction.showModal(modal);
      return;
    }

    if (interaction.customId.startsWith('teaa:confess:reply_open:')) {
      const confessionId = interaction.customId.split(':')[3];
      const modal = new ModalBuilder()
        .setCustomId(`teaa:confess:reply_modal:${confessionId}`)
        .setTitle(`Reply to Confession #${confessionId}`);

      const textInput = new TextInputBuilder()
        .setCustomId('reply_text')
        .setLabel('Your Anonymous Reply')
        .setStyle(TextInputStyle.Paragraph)
        .setPlaceholder('Type your reply here...')
        .setMinLength(2)
        .setMaxLength(1000)
        .setRequired(true);

      modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(textInput));
      await interaction.showModal(modal);
      return;
    }

    if (
      interaction.customId.startsWith('teaa:confess:approve:') ||
      interaction.customId.startsWith('teaa:confess:reject:')
    ) {
      await interaction.deferUpdate();
      const isAdmin = this.isMemberServerAdmin(
        interaction.member as GuildMember | null,
        interaction.guildId ?? ''
      );
      const isOwner = this.bridge.isEffectiveOwner(interaction.user.id);
      if (!isAdmin && !isOwner) {
        await interaction.followUp({
          content: 'Only server staff or bot owners can review confessions.',
          flags: MessageFlags.Ephemeral
        });
        return;
      }

      const parts = interaction.customId.split(':');
      const action = parts[2];
      const confessionId = Number(parts[3]);

      const repo = createApiCommunityPrefixRepo(
        `http://${this.config.apiHost}:${this.config.apiPort}`,
        this.config.dashboard.sessionSecret,
        { userId: interaction.user.id, isServerAdmin: true }
      );

      const confession = await Promise.resolve(repo.getConfessionById(confessionId)).catch(() => null);
      if (!confession) {
        await interaction.followUp({ content: 'Confession record not found.', flags: MessageFlags.Ephemeral });
        return;
      }

      if (action === 'approve') {
        const guild = interaction.guild;
        const settings = await Promise.resolve(repo.getConfessionSettings(guild?.id ?? '')).catch(() => null);
        const pubChannelId = settings?.confessionChannelId;
        let pubChannel = pubChannelId ? (guild?.channels.cache.get(pubChannelId) as TextChannel) : null;
        if (!pubChannel) {
          pubChannel = (guild?.channels.cache.find(
            (c): c is TextChannel => c.type === ChannelType.GuildText && c.name === 'confessions'
          ) as TextChannel) ?? null;
        }

        let publishedMessageId: string | null = null;
        if (pubChannel) {
          const pubEmbed = new EmbedBuilder()
            .setColor(0xb9a1d6)
            .setTitle(`Anonymous Confession #${confession.id}`)
            .setDescription(confession.content)
            .setFooter({ text: 'Teaa~ Anonymous Confessions • Author hidden' })
            .setTimestamp();

          const pubRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
            new ButtonBuilder()
              .setCustomId(`teaa:confess:reply_open:${confession.id}`)
              .setLabel('Reply')
              .setStyle(ButtonStyle.Secondary),
            new ButtonBuilder()
              .setCustomId('teaa:confess:open_modal')
              .setLabel('Submit a Confession')
              .setStyle(ButtonStyle.Primary)
          );

          const pubMsg = await pubChannel.send({ embeds: [pubEmbed], components: [pubRow] }).catch(() => null);
          if (pubMsg) publishedMessageId = pubMsg.id;
        }

        await Promise.resolve(
          repo.updateConfessionStatus({
            guildId: interaction.guildId ?? '',
            id: confession.id,
            status: 'approved',
            reviewedBy: interaction.user.id,
            channelId: pubChannel?.id ?? null,
            messageId: publishedMessageId
          })
        ).catch(() => undefined);

        const updatedLogEmbed = EmbedBuilder.from(interaction.message.embeds[0]!)
          .setColor(0x57f287)
          .addFields({ name: 'Status', value: `Approved by <@${interaction.user.id}>`, inline: true });

        await interaction.editReply({ embeds: [updatedLogEmbed], components: [] });
      } else {
        await Promise.resolve(
          repo.updateConfessionStatus({
            guildId: interaction.guildId ?? '',
            id: confession.id,
            status: 'rejected',
            reviewedBy: interaction.user.id
          })
        ).catch(() => undefined);

        const updatedLogEmbed = EmbedBuilder.from(interaction.message.embeds[0]!)
          .setColor(0xed4245)
          .addFields({ name: 'Status', value: `Rejected by <@${interaction.user.id}>`, inline: true });

        await interaction.editReply({ embeds: [updatedLogEmbed], components: [] });
      }
      return;
    }

    if (interaction.customId === 'teaa:suggest:open_modal' || interaction.customId === 'teaa:suggest:open') {
      const modal = new ModalBuilder()
        .setCustomId('teaa:suggest:modal_submit')
        .setTitle('Submit a Suggestion');

      const textInput = new TextInputBuilder()
        .setCustomId('suggestion_text')
        .setLabel('Your Suggestion')
        .setStyle(TextInputStyle.Paragraph)
        .setPlaceholder('Describe your suggestion or feature idea in detail...')
        .setMinLength(5)
        .setMaxLength(2000)
        .setRequired(true);

      modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(textInput));
      await interaction.showModal(modal);
      return;
    }

    if (
      interaction.customId.startsWith('teaa:suggest:up:') ||
      interaction.customId.startsWith('teaa:suggest:down:')
    ) {
      await interaction.deferUpdate();
      const parts = interaction.customId.split(':');
      const voteType = parts[2] === 'up' ? 'up' : 'down';
      const suggestionId = Number(parts[3]);

      const repo = createApiCommunityPrefixRepo(
        `http://${this.config.apiHost}:${this.config.apiPort}`,
        this.config.dashboard.sessionSecret,
        { userId: interaction.user.id }
      );

      const updated = await Promise.resolve(
        repo.castSuggestionVote(suggestionId, interaction.user.id, voteType)
      ).catch(() => null);

      if (updated) {
        const embed = buildSuggestionEmbed(updated);
        const buttons = buildSuggestionButtons(updated.id);
        await interaction.editReply({ embeds: [embed], components: [buttons] });
      }
      return;
    }

    if (interaction.customId === 'teaa:suggest:guidelines') {
      await interaction.reply({
        content:
          '**Suggestion Guidelines**\n• Keep ideas constructive and clear.\n• Use `$suggest <your idea>` or the Submit button.\n• Vote once per suggestion.',
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    if (interaction.customId.startsWith('teaa:logs:')) {
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const isAdmin = this.isMemberServerAdmin(
        interaction.member as GuildMember | null,
        interaction.guildId ?? ''
      );
      if (!isAdmin) {
        await interaction.editReply({ content: 'Only server administrators can manage server log settings.' });
        return;
      }
      const repo = createApiCommunityPrefixRepo(
        `http://${this.config.apiHost}:${this.config.apiPort}`,
        this.config.dashboard.sessionSecret,
        { userId: interaction.user.id, isServerAdmin: true }
      );
      const guildId = interaction.guildId ?? '';
      if (interaction.customId === 'teaa:logs:enableall') {
        await repo.upsertServerLogSettings(guildId, { enabled: true });
        await interaction.editReply({ content: 'Server event logging **enabled**.' });
        return;
      }
      if (interaction.customId === 'teaa:logs:disableall') {
        await repo.upsertServerLogSettings(guildId, { enabled: false });
        await interaction.editReply({ content: 'Server event logging **disabled**.' });
        return;
      }
      const settings = await repo.getServerLogSettings(guildId);
      await interaction.editReply({
        content: `Server Logs: enabled=${settings.enabled}, channel=${settings.defaultChannelId ? `<#${settings.defaultChannelId}>` : 'unset'}`
      });
      return;
    }

    if (
      !interaction.customId.startsWith('sonora:') &&
      !interaction.customId.startsWith('anu:')
    ) {
      return;
    }

    const brand = this.getBrandContext();
    if (await handleGiveawayButtonInteraction(interaction, this.bridge, brand)) {
      return;
    }
    if (
      await handleFunButtonInteraction(
        interaction,
        { store: this.funStore, bridge: this.bridge },
        brand
      )
    ) {
      return;
    }
    if (
      await handleNotificationsButtonInteraction(interaction, {
        bridge: this.bridge,
        getGuildPrefix: (gId) => this.bridge.getGuildPrefix(gId),
        brand
      })
    ) {
      return;
    }
    if (
      await handleReactionRoleButtonInteraction(
        interaction,
        this.bridge,
        brand,
        this.dmService
      )
    ) {
      return;
    }
    if (
      await handleWelcomeCardButtonInteraction(
        interaction,
        this.config,
        brand,
        (gId) => this.bridge.getGuildPrefix(gId)
      )
    ) {
      return;
    }
    if (
      await handleHelpComponentInteraction(
        interaction,
        this.config,
        brand,
        (gId) => this.bridge.getGuildDjRoleId(gId),
        (gId) => this.bridge.getGuildPrefix(gId),
        undefined,
        (gId) => this.bridge.getEffectiveAllowedUserIds(gId)
      )
    ) {
      return;
    }
    if (
      await handlePrefixButtonInteraction(
        interaction,
        {
          config: this.config,
          store: this.bridge,
          getDjRoleId: (gId) => this.bridge.getGuildDjRoleId(gId)
        },
        brand
      )
    ) {
      return;
    }
    if (await this.games.handleButtonInteraction(interaction)) {
      return;
    }
    if (await handleTempVcButtonInteraction(interaction, this.tempVc, brand)) {
      return;
    }
    if (
      await handlePollButtonInteraction(
        interaction,
        this.polls,
        this.config,
        brand,
        (gId) => this.bridge.getGuildDjRoleId(gId),
        (gId) => this.bridge.getEffectiveAllowedUserIds(gId)
      )
    ) {
      return;
    }
    if (await handleAvatarBannerButtonInteraction(interaction, this.config, brand)) {
      return;
    }
    if (
      await handleTokenComponentInteraction(
        interaction,
        { config: this.config, tokenBridge: this.bridge },
        brand
      )
    ) {
      return;
    }

    const guild = interaction.guild;
    const botVoiceChannelId = guild
      ? (this.lavalink.getPlayer(guild.id)?.voiceChannelId ?? guild.members.me?.voice.channelId ?? null)
      : null;

    if (interaction.customId.startsWith('sonora:np:') && guild) {
      if (this.sticky.isMessageSuperseded(guild.id, interaction.message.id)) {
        await interaction
          .reply({
            embeds: [
              buildErrorEmbed(
                'Outdated Controls',
                'These playback controls were replaced by a newer Teaa~ panel below.',
                brand
              )
            ],
            flags: MessageFlags.Ephemeral
          })
          .catch(() => undefined);
        return;
      }
      const activeMsg = this.sticky.getActiveMessage(guild.id);
      if (!activeMsg) {
        await this.sticky.registerPostedPanel({
          guildId: guild.id,
          channelId: interaction.channelId,
          message: interaction.message,
          epoch: this.audioCoordinator.getEpoch(guild.id)
        });
      }
    }

    await processControlButtonInteraction(
      {
        customId: interaction.customId,
        userId: interaction.user.id,
        guildId: interaction.guildId,
        guildName: guild?.name ?? 'Discord Server',
        userRoleIds: this.extractRoleIds(interaction),
        isServerAdmin: this.extractIsServerAdmin(interaction),
        userVoiceChannelId: this.extractUserVoiceChannelId(interaction),
        botVoiceChannelId,
        replied: interaction.replied,
        deferred: interaction.deferred,
        update: (payload) => interaction.update(payload),
        reply: (payload) => interaction.reply(payload),
        followUp: (payload) => interaction.followUp(payload)
      },
      {
        getSession: async (guildId, guildName) => {
          if (guild) {
            return this.fetchGuildSession(guild, interaction);
          }
          return this.bridge.getSession(guildId, guildName);
        },
        sendCommand: async (command, actor) =>
          this.bridge.sendCommand({
            userId: actor.userId,
            guildId: actor.guildId,
            guildName: actor.guildName,
            userRoleIds: actor.userRoleIds,
            isServerAdmin: Boolean(actor.isServerAdmin),
            command
          }),
        onSessionUpdated: (guildId, session) => {
          this.lastSessions.set(guildId, session);
          void this.voiceStatus.syncSession(session);
        },
        getDjRoleId: (guildId) => this.bridge.getGuildDjRoleId(guildId),
        isGuildDjOnlyPlayback: (guildId) => this.bridge.isGuildDjOnlyPlayback(guildId)
      },
      {
        ownerIds: this.config.discord.ownerIds,
        allowedUserIds: this.bridge.getEffectiveAllowedUserIds(interaction.guildId),
        allowedGuildIds: this.config.discord.allowedGuildIds,
        brand: this.getBrandContext(),
        bannerImageUrl: this.resolveMessageBannerImageUrl(interaction.message)
      },
      (msg) => console.warn(`[SONORA BOT] ${msg}`)
    );
  }

  private async handleGuildAudioDisconnect(guildId: string, reason: string): Promise<void> {
    const channelId = this.lavalink.getPlayer(guildId)?.voiceChannelId ?? null;
    this.trackPlayTracker.delete(guildId);
    this.voiceServerReadyGuilds.delete(guildId);
    this.pendingInitialNowPlayingReply.delete(guildId);
    void this.voiceStatus.clearGuildChannel(guildId, channelId);

    await this.audioCoordinator.destroyPlayerSafely({
      guildId,
      getPlayer: () => this.lavalink.getPlayer(guildId) as unknown as ManagedLavalinkPlayer | undefined,
      reason,
      afterCleanup: () => {
        const existing = this.lastSessions.get(guildId);
        if (existing) {
          this.lastSessions.set(guildId, {
            ...existing,
            status: 'idle',
            currentTrack: null,
            queue: [],
            positionMs: 0,
            provider: null,
            voice: {
              connected: false,
              guildId,
              guildName: existing.guildName,
              listenerCount: 0
            }
          });
        }
        this.syncGlobalPresence();
      }
    });

    await this.disableAndClearTrackedCard(guildId, true);
  }

  private async buildStickyNowPlayingPayload(
    guildId: string,
    providedSession?: PlaybackSessionState,
    bannerImageUrl?: string
  ): Promise<StickyPanelBuildResult | null> {
    let session = providedSession;
    const guild = this.client.guilds.cache.get(guildId);
    if (!session && this.bridge.isConnected()) {
      session = await this.bridge.getSession(guildId, guild?.name).catch(() => undefined);
      if (session) {
        this.audioCoordinator.syncSessionVolume(guildId, session.volume);
        const player = this.lavalink.getPlayer(guildId);
        if (player?.playing && !player.paused) {
          session.positionMs = Math.max(0, Math.floor(player.position));
        }
        this.lastSessions.set(guildId, session);
        void this.voiceStatus.syncSession(session);
        this.syncGlobalPresence();
      }
    }
    session = session ?? this.lastSessions.get(guildId);
    if (!session) return null;

    const banner = resolveBannerPresentation(this.config.discord.bannerUrl);
    return {
      embeds: [
        buildNowPlayingEmbed(session, this.getBrandContext(), {
          bannerImageUrl: bannerImageUrl ?? banner.imageUrl
        })
      ],
      components: buildNowPlayingComponents(session),
      files: bannerImageUrl ? [] : banner.files
    };
  }

  private async sendStickyPanelToChannel(
    channelId: string,
    payload: StickyPanelBuildResult
  ): Promise<StickyMessageHandle | null> {
    const channel = this.client.channels.cache.get(channelId) ?? await this.client.channels.fetch(channelId).catch(() => null);
    if (!channel || !channel.isTextBased() || !('send' in channel)) {
      return null;
    }
    const sent = await (
      channel as {
        send: (opts: StickyPanelBuildResult) => Promise<StickyMessageHandle>;
      }
    ).send(payload).catch((err) => {
      console.warn(`[Teaa~ STICKY] Failed to send Now Playing panel to channel ${channelId}: ${sanitizeErrorMessage(err)}`);
      return null;
    });
    return sent;
  }

  private clearInitialReplyFallbackTimer(guildId: string): void {
    const timer = this.initialReplyFallbackTimers.get(guildId);
    if (timer) {
      clearTimeout(timer);
      this.initialReplyFallbackTimers.delete(guildId);
    }
  }

  private async handleTrackStartCardSync(
    guildId: string,
    fallbackTextChannelId?: string | null
  ): Promise<void> {
    const expectedEpoch = this.audioCoordinator.getEpoch(guildId);

    if (this.pendingInitialNowPlayingReply.has(guildId)) {
      this.pendingInitialNowPlayingReply.delete(guildId);
      this.clearInitialReplyFallbackTimer(guildId);

      const guild = this.client.guilds.cache.get(guildId);
      if (this.bridge.isConnected()) {
        const s = await this.bridge.getSession(guildId, guild?.name).catch(() => undefined);
        if (s) {
          this.lastSessions.set(guildId, s);
          void this.voiceStatus.syncSession(s);
          this.syncGlobalPresence();
        }
      }

      // Schedule a 1500ms fallback check to guarantee Now Playing card delivery if initial command reply failed/delayed
      const timer = setTimeout(() => {
        this.initialReplyFallbackTimers.delete(guildId);
        void (async () => {
          if (this.audioCoordinator.getEpoch(guildId) !== expectedEpoch) return;
          const activeMsg = this.sticky.getActiveMessage(guildId);
          if (activeMsg) return; // Command reply registered panel successfully!

          const curSession = this.lastSessions.get(guildId);
          if (!curSession?.currentTrack || !curSession.voice.connected) return;

          console.log(`[Teaa~ CARD] Initial command reply fallback triggered for guild ${guildId}; posting Now Playing card.`);
          const stickyEnabled = this.bridge.getGuildExpansionSettings(guildId)?.stickyNowPlaying ?? true;
          const channelId = this.sticky.getTrackedChannelId(guildId) ?? fallbackTextChannelId ?? null;
          const panelKey = curSession.currentTrack.queueItemId ?? curSession.currentTrack.id ?? null;

          await this.sticky.handleTrackStarted({
            guildId,
            channelId,
            epoch: expectedEpoch,
            panelKey,
            stickyEnabled,
            buildPayload: () => this.buildStickyNowPlayingPayload(guildId, curSession),
            sendToChannel: (targetChId, payload) => this.sendStickyPanelToChannel(targetChId, payload)
          });
        })();
      }, 1500);

      timer.unref?.();
      this.initialReplyFallbackTimers.set(guildId, timer);
      return;
    }

    this.clearInitialReplyFallbackTimer(guildId);
    const guild = this.client.guilds.cache.get(guildId);
    let session = this.bridge.isConnected()
      ? await this.bridge.getSession(guildId, guild?.name).catch(() => undefined)
      : undefined;
    session = session ?? this.lastSessions.get(guildId);
    if (session) {
      this.audioCoordinator.syncSessionVolume(guildId, session.volume);
      this.lastSessions.set(guildId, session);
      void this.voiceStatus.syncSession(session);
      this.syncGlobalPresence();
    }

    const stickyEnabled = this.bridge.getGuildExpansionSettings(guildId)?.stickyNowPlaying ?? true;
    const channelId = this.sticky.getTrackedChannelId(guildId) ?? fallbackTextChannelId ?? null;
    const panelKey = session?.currentTrack?.queueItemId ?? session?.currentTrack?.id ?? null;

    await this.sticky.handleTrackStarted({
      guildId,
      channelId,
      epoch: expectedEpoch,
      panelKey,
      stickyEnabled,
      buildPayload: () => this.buildStickyNowPlayingPayload(guildId, session),
      sendToChannel: (targetChId, payload) => this.sendStickyPanelToChannel(targetChId, payload)
    });
  }

  private async disableAndClearTrackedCard(guildId: string, clearChannel = false): Promise<void> {
    this.clearInitialReplyFallbackTimer(guildId);
    await this.sticky.clearOnStopOrDisconnect({
      guildId,
      clearChannel,
      buildIdlePayload: async () => {
        const guild = this.client.guilds.cache.get(guildId);
        const session =
          (this.bridge.isConnected()
            ? await this.bridge.getSession(guildId, guild?.name).catch(() => undefined)
            : undefined) ?? this.lastSessions.get(guildId);
        if (!session) return null;
        return {
          embeds: [
            buildNowPlayingEmbed(session, this.getBrandContext(), {
              bannerImageUrl: this.config.discord.bannerUrl.trim() || undefined
            })
          ],
          components: buildNowPlayingComponents(session)
        };
      }
    });
  }

  private async refreshTrackedNowPlayingMessage(
    guildId: string,
    providedSession?: PlaybackSessionState,
    delayMs = 0
  ): Promise<void> {
    const expectedEpoch = this.audioCoordinator.getEpoch(guildId);
    this.audioCoordinator.scheduleRefresh(guildId, delayMs, (expectedGeneration) => {
      void this.executeRefreshTrackedNowPlaying(
        guildId,
        providedSession,
        expectedEpoch,
        expectedGeneration
      );
    });
  }

  private async executeRefreshTrackedNowPlaying(
    guildId: string,
    providedSession: PlaybackSessionState | undefined,
    expectedEpoch: number,
    expectedGeneration: number
  ): Promise<void> {
    if (
      !providedSession &&
      (this.audioCoordinator.getEpoch(guildId) !== expectedEpoch ||
        this.audioCoordinator.getRefreshGeneration(guildId) !== expectedGeneration)
    ) {
      return;
    }

    let session = providedSession;
    const guild = this.client.guilds.cache.get(guildId);
    if (!session && this.bridge.isConnected()) {
      session = await this.bridge.getSession(guildId, guild?.name).catch(() => undefined);
      if (session) {
        this.audioCoordinator.syncSessionVolume(guildId, session.volume);
        const player = this.lavalink.getPlayer(guildId);
        if (player?.playing && !player.paused) {
          session.positionMs = Math.max(0, Math.floor(player.position));
        }
      }
    }

    if (
      !providedSession &&
      (this.audioCoordinator.getEpoch(guildId) !== expectedEpoch ||
        this.audioCoordinator.getRefreshGeneration(guildId) !== expectedGeneration)
    ) {
      return;
    }

    if (session) {
      this.audioCoordinator.syncSessionVolume(guildId, session.volume);
      this.lastSessions.set(guildId, session);
      void this.voiceStatus.syncSession(session);
      this.syncGlobalPresence();
    }

    const active = this.sticky.getActiveMessage(guildId);
    if (!active || !session) return;
    if (this.audioCoordinator.getEpoch(guildId) !== expectedEpoch) {
      return;
    }
    if (!providedSession && this.audioCoordinator.getRefreshGeneration(guildId) !== expectedGeneration) {
      return;
    }

    await this.sticky.refreshInPlace({
      guildId,
      epoch: expectedEpoch,
      buildPayload: () => ({
        embeds: [
          buildNowPlayingEmbed(session, this.getBrandContext(), {
            bannerImageUrl:
              this.config.discord.bannerUrl.trim() ||
              (this.resolveMessageBannerImageUrl(active as unknown as Message))
          })
        ],
        components: buildNowPlayingComponents(session)
      })
    });
  }

  private async fetchGuildSession(
    guild: Guild,
    _interaction: Interaction
  ): Promise<PlaybackSessionState> {
    const player = this.lavalink.getPlayer(guild.id);
    const session = await this.bridge.getSession(guild.id, guild.name);
    if (player?.playing && !player.paused) {
      session.positionMs = Math.max(0, Math.floor(player.position));
    }
    this.audioCoordinator.syncSessionVolume(guild.id, session.volume);
    this.lastSessions.set(guild.id, session);
    return session;
  }

  private cacheLavaTrack(sonoraId: string, lavaTrack: AnyLavaTrack): void {
    if (this.lavaTrackCache.size >= MAX_CACHED_LAVA_TRACKS) {
      const oldestKey = this.lavaTrackCache.keys().next().value;
      if (oldestKey) this.lavaTrackCache.delete(oldestKey);
    }
    this.lavaTrackCache.set(sonoraId, lavaTrack);
  }
}
