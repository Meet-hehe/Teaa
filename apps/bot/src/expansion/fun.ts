import crypto from 'node:crypto';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  GuildMember,
  MessageFlags,
  PermissionsBitField,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type Guild,
  type Message,
  type MessageActionRowComponentBuilder,
  type TextChannel
} from 'discord.js';
import { BRAND_NAME, BRAND_TAGLINE, sanitizeErrorMessage } from '@sonora/shared';
import { resolveDiscordUserByArg, tokenizeCommandArgs } from '../arg-parser.js';
import { isExpiredDiscordInteractionError } from '../controls.js';
import { buildErrorEmbed, buildSuccessEmbed, type EmbedBrandContext } from '../embeds.js';
import { dispatchModLog, type ExpansionBridgeCaller } from './moderation.js';

const ACCENT_COLOR = 0xb9a1d6;
const SURFACE_COLOR = 0x121218;

const ROAST_LINES = [
  'plays the intro of a song ten times before deciding they actually wanted a different playlist.',
  'has seventeen browser tabs open and still forgets which one is playing music.',
  'says "one quick match" at 11 PM and checks the clock at sunrise.',
  'treats "on my way" as a gentle artistic metaphor.',
  'types "brb" and vanishes into a different geological era.',
  'asks what the queue is while standing right next to the queue.',
  'always picks "just chill background music" and immediately queues a movie trailer score.'
];

const VIBE_CHECKS = [
  { label: 'Velvet Midnight', score: 94, note: 'Immaculate composure. Headliner energy.' },
  { label: 'Warm Analog', score: 86, note: 'Steady tempo, crisp focus, zero static.' },
  { label: 'Quietly Unbothered', score: 78, note: 'Coasting smoothly above the timeline noise.' },
  { label: 'Low-Battery Lo-Fi', score: 63, note: 'Needs hydration and two good tracks ASAP.' },
  { label: 'Chaotic Remix', score: 81, note: 'Unpredictable, loud, oddly entertaining.' },
  { label: 'Studio Gold', score: 98, note: 'Rare frequency. Keep the mic hot.' }
];

export const TRUTHS = [
  'What song do you secretly replay way more than you admit to friends?',
  'Which hobby did you spend way too much time researching and never actually start?',
  'What is the most questionable autocorrect message you accidentally sent?',
  'Who in this server has the best taste in music, honestly?',
  'What mild inconvenience reliably ruins your entire mood for five minutes?',
  'What is one goal you want to finish before this year ends?',
  'What game do you have the most hours in across all platforms?',
  'What was your very first username or online alias?',
  'What food combination do you enjoy that everyone else finds weird?',
  'What movie or show can you rewatch infinitely without getting bored?',
  'What is a funny habit you have when working or studying alone?',
  'What was your most memorable gaming win or comeback?',
  'If you could instantly master any musical instrument, which would you pick?',
  'What is your go-to comfort food after a long day?',
  'What is the last thing that made you laugh out loud in chat?',
  'What topic could you talk about spontaneously for 20 minutes straight?',
  'What is your favorite custom emoji in this server?',
  'What soundtrack or game BGM gives you instant nostalgia?',
  'What was the last album or playlist you listened to from start to finish?',
  'What is one skill you wish you had learned earlier?',
  'What is your favorite time of day to listen to music?',
  'What app on your phone do you open most frequently out of habit?',
  'If you could design a new Discord role for yourself, what would it be named?',
  'What is the funniest nickname you have ever had in a server?',
  'What is your favorite voice channel memory in this community?',
  'What gaming genre did you unexpectedly end up loving?',
  'What fictional universe would you choose to live in for a week?',
  'What is a quote from a game, movie, or song that stuck with you?',
  'What is the coolest piece of technology you currently use daily?',
  'What community event or tournament would you love to see in this server?'
];

export const DARES = [
  'Queue the very next song recommended by someone else in chat.',
  'Speak exclusively in song titles for your next three messages.',
  'Drop the nicest compliment you can think of to the person above you.',
  'Share your oldest saved playlist name with no extra explanation.',
  'Pick a random number between 1 and 10 and let chat choose your next status note.',
  'Thank someone in the server who helped you out recently.',
  'Use only custom emojis for your next two chat responses.',
  'Recommend your top 3 favorite tracks of the week in chat.',
  'Change your server nickname to a fun music or gaming reference for 10 minutes.',
  'Send a high-five or hug GIF reaction command (`$highfive` or `$hug`) to a friend.',
  'Write a two-sentence mini-review of the current song playing.',
  'Type your next message using only uppercase letters for excitement.',
  'Share a screenshot of your current desk or home setup wallpaper.',
  'Post your favorite gaming or music meme in the fun channel.',
  'Give a shoutout to the active voice channel members right now.',
  'Challenge someone in chat to a quick game of Tic-Tac-Toe (`$ttt @user`).',
  'Flip a coin (`$coinflip`) and let Heads or Tails decide your next playlist genre.',
  'Use the `$vibecheck` command on a random server member.',
  'Drop a riddle in chat and see who guesses it first.',
  'Share a fun fact about a song or game you love.',
  'React with a cheerful emoji to the last 5 messages in this channel.',
  'Compose a 4-line rhyming poem about Teaa~ music bot.',
  'Ask someone in chat for a random word and use it in your next sentence.',
  'Send a wholesome message in general chat wishing everyone a great day.',
  'Pick a random member and tell them what song reminds you of them.',
  'Share your favorite keyboard shortcut or gaming tip.',
  'Use the `$roll` command to roll a d100 and share your score.',
  'Find and share the most underrated track you discovered recently.',
  'Recommend a movie or anime show to the server.',
  'In your next message, include a fun trivia question for the community.'
];

const WOULD_YOU_RATHER: Array<{ a: string; b: string }> = [
  { a: 'Only listen to albums from the 2000s', b: 'Only listen to brand-new releases' },
  { a: 'Have infinite battery on all devices', b: 'Have zero ping everywhere you go' },
  { a: 'Never lose anything you drop', b: 'Never forget any name you hear' },
  { a: 'Control the server playlist forever', b: 'Pick every voice channel name forever' },
  { a: 'Speak every language fluently', b: 'Play every musical instrument effortlessly' }
];

const CURATED_MEMES: Array<{ title: string; caption: string; tag: string }> = [
  {
    title: 'Production vs Localhost',
    caption: '"It worked on my machine" — famous last words five minutes before deploy.',
    tag: 'Dev Humor'
  },
  {
    title: 'Volume Calibration',
    caption: 'Me: "Let me lower the volume to 20%." Also me when the chorus drops: `$vol 120`.',
    tag: 'Audio'
  },
  {
    title: 'Quick 5-Minute Fix',
    caption: 'Narrator: It was not a five-minute fix, and there were now four extra terminal tabs open.',
    tag: 'Engineering'
  },
  {
    title: 'Queue Democracy',
    caption: 'Everyone says "put on whatever" until the first experimental 11-minute track hits #1.',
    tag: 'Music'
  },
  {
    title: 'Unread Notifications',
    caption: 'Turning on Do Not Disturb: instant inner peace. Forgetting to turn it off for 3 days: panic.',
    tag: 'Community'
  },
  {
    title: 'The Undo Button',
    caption: 'Ctrl+Z works in editors, yet somehow still not when you hit Send too fast.',
    tag: 'Internet'
  }
];

interface WyrTally {
  id: string;
  prompt: { a: string; b: string };
  votes: Record<string, 'a' | 'b'>;
}

export class FunInteractionStore {
  private readonly wyrSessions = new Map<string, WyrTally>();
  private readonly cooldowns = new Map<string, number>();
  private readonly recentPrompts = new Map<string, string[]>();

  checkCooldown(key: string, cooldownMs: number, nowMs = Date.now()): number {
    const prev = this.cooldowns.get(key) ?? 0;
    const remaining = prev + cooldownMs - nowMs;
    if (remaining > 0) return remaining;
    this.cooldowns.set(key, nowMs);
    if (this.cooldowns.size > 500) {
      const oldest = this.cooldowns.keys().next().value;
      if (oldest) this.cooldowns.delete(oldest);
    }
    return 0;
  }

  pickPrompt(list: readonly string[], key?: string): string {
    if (!key || list.length <= 1) {
      return list[crypto.randomInt(0, list.length)]!;
    }
    const history = this.recentPrompts.get(key) ?? [];
    const available = list.filter((item) => !history.includes(item));
    const pool = available.length > 0 ? available : list;
    const chosen = pool[crypto.randomInt(0, pool.length)]!;

    const updated = [...history, chosen].slice(-5);
    this.recentPrompts.set(key, updated);
    if (this.recentPrompts.size > 200) {
      const oldestKey = this.recentPrompts.keys().next().value;
      if (oldestKey) this.recentPrompts.delete(oldestKey);
    }
    return chosen;
  }

  createWyr(prompt: { a: string; b: string }): WyrTally {
    const id = crypto.randomBytes(4).toString('hex');
    const session: WyrTally = { id, prompt, votes: {} };
    this.wyrSessions.set(id, session);
    if (this.wyrSessions.size > 150) {
      const oldest = this.wyrSessions.keys().next().value;
      if (oldest) this.wyrSessions.delete(oldest);
    }
    return session;
  }

  voteWyr(id: string, userId: string, choice: 'a' | 'b'): WyrTally | null {
    const session = this.wyrSessions.get(id);
    if (!session) return null;
    session.votes[userId] = choice;
    return session;
  }
}

export function deterministicScore(seed: string, mod: number): number {
  const digest = crypto.createHash('sha256').update(seed).digest();
  return ((digest[0]! << 8) + digest[1]!) % mod;
}

function buildWyrPayload(session: WyrTally, brand?: EmbedBrandContext) {
  let countA = 0;
  let countB = 0;
  for (const choice of Object.values(session.votes)) {
    if (choice === 'a') countA += 1;
    else countB += 1;
  }
  const embed = new EmbedBuilder()
    .setColor(ACCENT_COLOR)
    .setAuthor({ name: `${BRAND_NAME} · Would You Rather`, iconURL: brand?.botAvatarUrl || undefined })
    .setTitle('Choose One')
    .addFields(
      { name: `Option A (${countA})`, value: session.prompt.a, inline: true },
      { name: `Option B (${countB})`, value: session.prompt.b, inline: true }
    )
    .setFooter({ text: `${BRAND_NAME} · ${countA + countB} vote(s)`, iconURL: brand?.botAvatarUrl || undefined })
    .setTimestamp();

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`anu:fun:wyr:${session.id}:a`)
      .setLabel(`Option A (${countA})`)
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`anu:fun:wyr:${session.id}:b`)
      .setLabel(`Option B (${countB})`)
      .setStyle(ButtonStyle.Secondary)
  ) as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>;

  return { embeds: [embed], components: [row] };
}

export function buildPromptCard(
  kind: 'truth' | 'dare' | 'truthdare' | 'meme',
  ownerUserId?: string,
  key?: string,
  store?: FunInteractionStore,
  brand?: EmbedBrandContext
) {
  const ownerToken = ownerUserId ? `:${ownerUserId}` : '';

  if (kind === 'truth') {
    const pick = store ? store.pickPrompt(TRUTHS, key) : TRUTHS[crypto.randomInt(0, TRUTHS.length)]!;
    const embed = new EmbedBuilder()
      .setColor(ACCENT_COLOR)
      .setAuthor({ name: `${BRAND_NAME} · Truth Question`, iconURL: brand?.botAvatarUrl || undefined })
      .setDescription(`**${pick}**`)
      .setFooter({ text: `${BRAND_NAME} · Safe & friendly community prompt`, iconURL: brand?.botAvatarUrl || undefined });

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`anu:fun:td:truth${ownerToken}`).setLabel('Truth').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`anu:fun:td:dare${ownerToken}`).setLabel('Dare').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`anu:fun:td:random${ownerToken}`).setLabel('Random').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`anu:fun:td:skip${ownerToken}`).setLabel('Skip').setStyle(ButtonStyle.Secondary)
    ) as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>;
    return { embeds: [embed], components: [row] };
  }

  if (kind === 'dare') {
    const pick = store ? store.pickPrompt(DARES, key) : DARES[crypto.randomInt(0, DARES.length)]!;
    const embed = new EmbedBuilder()
      .setColor(ACCENT_COLOR)
      .setAuthor({ name: `${BRAND_NAME} · Safe Dare Challenge`, iconURL: brand?.botAvatarUrl || undefined })
      .setDescription(`**${pick}**`)
      .setFooter({ text: `${BRAND_NAME} · Safe & friendly community challenge`, iconURL: brand?.botAvatarUrl || undefined });

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`anu:fun:td:dare${ownerToken}`).setLabel('Dare').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`anu:fun:td:truth${ownerToken}`).setLabel('Truth').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`anu:fun:td:random${ownerToken}`).setLabel('Random').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`anu:fun:td:skip${ownerToken}`).setLabel('Skip').setStyle(ButtonStyle.Secondary)
    ) as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>;
    return { embeds: [embed], components: [row] };
  }

  if (kind === 'truthdare') {
    const isTruth = Math.random() > 0.5;
    const chosenList = isTruth ? TRUTHS : DARES;
    const pick = store ? store.pickPrompt(chosenList, key) : chosenList[crypto.randomInt(0, chosenList.length)]!;
    const labelHeader = isTruth ? '🎯 **Truth:**' : '🔥 **Dare:**';

    const embed = new EmbedBuilder()
      .setColor(ACCENT_COLOR)
      .setAuthor({ name: `${BRAND_NAME} · Truth or Dare`, iconURL: brand?.botAvatarUrl || undefined })
      .setDescription(`🎲 **Truth or Dare**\n\n${labelHeader} **${pick}**`)
      .setFooter({ text: `${BRAND_NAME} · Interactive Community Game`, iconURL: brand?.botAvatarUrl || undefined });

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`anu:fun:td:truth${ownerToken}`).setLabel('Truth').setStyle(ButtonStyle.Primary),
      new ButtonBuilder().setCustomId(`anu:fun:td:dare${ownerToken}`).setLabel('Dare').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`anu:fun:td:random${ownerToken}`).setLabel('Random').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId(`anu:fun:td:skip${ownerToken}`).setLabel('Skip').setStyle(ButtonStyle.Secondary)
    ) as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>;
    return { embeds: [embed], components: [row] };
  }

  const meme = CURATED_MEMES[crypto.randomInt(0, CURATED_MEMES.length)]!;
  const embed = new EmbedBuilder()
    .setColor(SURFACE_COLOR)
    .setAuthor({ name: `${BRAND_NAME} · Meme (${meme.tag})`, iconURL: brand?.botAvatarUrl || undefined })
    .setTitle(meme.title)
    .setDescription(meme.caption)
    .setFooter({ text: `${BRAND_NAME} · Curated Collection`, iconURL: brand?.botAvatarUrl || undefined });

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`anu:fun:next:meme${ownerToken}`).setLabel('Next Meme').setStyle(ButtonStyle.Secondary)
  ) as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>;
  return { embeds: [embed], components: [row] };
}

export async function handleFunButtonInteraction(
  interaction: ButtonInteraction,
  deps: { store: FunInteractionStore; bridge: ExpansionBridgeCaller },
  brand?: EmbedBrandContext
): Promise<boolean> {
  if (!interaction.customId.startsWith('anu:fun:') && !interaction.customId.startsWith('anu:confess:report:')) {
    return false;
  }

  try {
    if (interaction.customId.startsWith('anu:confess:report:')) {
      const confessionId = Number.parseInt(interaction.customId.slice('anu:confess:report:'.length), 10);
      if (!Number.isInteger(confessionId)) return true;
      const reported = await deps.bridge.expansionOp({
        action: 'confession_report',
        confessionId
      });
      if (interaction.guild && reported.confession) {
        const notice = buildErrorEmbed(
          `Confession #${reported.confession.confessionNumber} Reported`,
          `Flagged by <@${interaction.user.id}> in <#${reported.confession.channelId}> (total reports: **${reported.confession.reportedCount}**).`,
          brand
        );
        void dispatchModLog(interaction.guild, deps.bridge, notice);
      }
      await interaction.reply({
        flags: MessageFlags.Ephemeral,
        embeds: [
          buildSuccessEmbed(
            'Abuse Report Submitted',
            'Moderators have been notified cleanly through the server audit log.',
            brand
          )
        ]
      });
      return true;
    }

    const parts = interaction.customId.split(':');
    const op = parts[2];

    if (op === 'td') {
      const action = parts[3] as 'truth' | 'dare' | 'random' | 'skip';
      const ownerUserId = parts[4] ?? '';

      if (ownerUserId && interaction.user.id !== ownerUserId) {
        const isAdmin = Boolean(
          interaction.memberPermissions?.has(PermissionsBitField.Flags.Administrator)
        );
        if (!isAdmin) {
          await interaction.reply({
            flags: MessageFlags.Ephemeral,
            embeds: [
              buildErrorEmbed(
                'Action Restricted',
                `Only <@${ownerUserId}> can control this Truth or Dare card. Use \`$truth\` or \`$dare\` to draw your own prompt card!`,
                brand
              )
            ]
          });
          return true;
        }
      }

      let kind: 'truth' | 'dare' | 'truthdare' = 'truthdare';
      if (action === 'truth') kind = 'truth';
      else if (action === 'dare') kind = 'dare';
      else if (action === 'random' || action === 'skip') kind = 'truthdare';

      const key = `${interaction.guildId}:${interaction.channelId}`;
      const payload = buildPromptCard(kind, ownerUserId, key, deps.store, brand);
      await interaction.update(payload);
      return true;
    }

    if (op === 'next') {
      const kind = parts[3] as 'truth' | 'dare' | 'meme';
      const ownerUserId = parts[4] ?? '';

      if (ownerUserId && interaction.user.id !== ownerUserId) {
        const isAdmin = Boolean(
          interaction.memberPermissions?.has(PermissionsBitField.Flags.Administrator)
        );
        if (!isAdmin) {
          await interaction.reply({
            flags: MessageFlags.Ephemeral,
            embeds: [
              buildErrorEmbed(
                'Action Restricted',
                `Only <@${ownerUserId}> can control this interactive card. Use \`$${kind}\` to draw your own!`,
                brand
              )
            ]
          });
          return true;
        }
      }

      if (kind !== 'truth' && kind !== 'dare' && kind !== 'meme') return false;
      const key = `${interaction.guildId}:${interaction.channelId}`;
      const payload = buildPromptCard(kind, ownerUserId, key, deps.store, brand);
      await interaction.update(payload);
      return true;
    }

    if (op === 'wyr') {
      const id = parts[3] ?? '';
      const choice = parts[4] as 'a' | 'b';
      if (choice !== 'a' && choice !== 'b') return false;
      const updated = deps.store.voteWyr(id, interaction.user.id, choice);
      if (!updated) {
        await interaction.reply({
          flags: MessageFlags.Ephemeral,
          embeds: [buildErrorEmbed('Session Expired', 'Start a new prompt with `$wouldyourather`.', brand)]
        });
        return true;
      }
      await interaction.update(buildWyrPayload(updated, brand));
      return true;
    }

    return false;
  } catch (error) {
    if (isExpiredDiscordInteractionError(error)) return true;
    await interaction
      .reply({
        flags: MessageFlags.Ephemeral,
        embeds: [buildErrorEmbed('Interaction Error', sanitizeErrorMessage(error), brand)]
      })
      .catch(() => undefined);
    return true;
  }
}

export async function executeFunCommand(
  cmd: string,
  args: string[],
  rawArgs: string,
  ctx: {
    guild: Guild;
    caller: GuildMember;
    channel: TextChannel | null;
    store: FunInteractionStore;
    bridge: ExpansionBridgeCaller;
    brand?: EmbedBrandContext;
    sourceMessage?: Message;
  },
  responder: {
    send(payload: {
      embeds: EmbedBuilder[];
      components?: ActionRowBuilder<MessageActionRowComponentBuilder>[];
      ephemeral?: boolean;
    }): Promise<unknown>;
  }
): Promise<boolean> {
  const { guild, caller, store, bridge, brand } = ctx;
  const cdRemaining = store.checkCooldown(
    `${guild.id}:${caller.id}:${cmd}`,
    cmd === 'confess' ? 15_000 : 3_000
  );
  if (cdRemaining > 0) {
    await responder.send({
      ephemeral: true,
      embeds: [
        buildErrorEmbed(
          'Cooldown Active',
          `Wait **${Math.ceil(cdRemaining / 1000)}s** before using \`$${cmd}\` again.`,
          brand
        )
      ]
    });
    return true;
  }

  try {
    switch (cmd) {
      case 'ship': {
        let u1 = args[0] ? await resolveDiscordUserByArg(guild, args[0]) : caller.user;
        let u2 = args[1]
          ? await resolveDiscordUserByArg(guild, args[1])
          : args[0]
            ? caller.user
            : null;

        if (args[0] && !u1) {
          await responder.send({
            ephemeral: true,
            embeds: [buildErrorEmbed('Member Not Found', `Could not find member \`${args[0].slice(0, 40)}\` in this server.`, brand)]
          });
          return true;
        }

        if (args[1] && !u2) {
          await responder.send({
            ephemeral: true,
            embeds: [buildErrorEmbed('Member Not Found', `Could not find second member \`${args[1].slice(0, 40)}\` in this server.`, brand)]
          });
          return true;
        }

        if (!u1) u1 = caller.user;
        if (!u2) {
          await responder.send({
            ephemeral: true,
            embeds: [buildErrorEmbed('Target Required', 'Usage: `$ship @user1 [@user2]` or `/fun ship`', brand)]
          });
          return true;
        }

        if (u1.id === u2.id) {
          const embed = new EmbedBuilder()
            .setColor(ACCENT_COLOR)
            .setAuthor({ name: `${BRAND_NAME} · Compatibility Ship`, iconURL: brand?.botAvatarUrl || undefined })
            .setTitle(`${u1.username} ❤️ ${u1.username}`)
            .setThumbnail(u1.displayAvatarURL({ size: 256 }))
            .setDescription(`\`██████████\` **100%**\n\n**Self-Love Match!** Loving yourself is the foundation of all great harmony.`)
            .setFooter({ text: `${BRAND_NAME} · Strictly fictional score for entertainment`, iconURL: u1.displayAvatarURL({ size: 128 }) });
          await responder.send({ embeds: [embed] });
          return true;
        }

        const pair = [u1.id, u2.id].sort().join(':');
        const score = deterministicScore(`ship:${pair}`, 101);
        const filled = Math.round(score / 10);
        const bar = `${'█'.repeat(filled)}${'░'.repeat(10 - filled)}`;

        let verdict = '';
        if (score >= 90) verdict = 'Flawless Duet — Peak harmony, off the charts!';
        else if (score >= 75) verdict = 'Velvet Resonance — Great chemistry and smooth vibes.';
        else if (score >= 60) verdict = 'Upbeat Groove — Solid tempo, fun rhythm.';
        else if (score >= 40) verdict = 'Interesting Remix — Takes a second listen, but works!';
        else if (score >= 20) verdict = 'Experimental Track — High energy, unpredictable outcome.';
        else verdict = 'Different Genres — Best enjoyed as friendly rivals!';

        if (u1.bot || u2.bot) {
          verdict += '\n\n*🤖 Robot Synergy — Powered by pure silicon and clean code!*';
        }

        const embed = new EmbedBuilder()
          .setColor(ACCENT_COLOR)
          .setAuthor({ name: `${BRAND_NAME} · Compatibility Ship`, iconURL: brand?.botAvatarUrl || undefined })
          .setTitle(`${u1.username} ❤️ ${u2.username}`)
          .setThumbnail(u2.displayAvatarURL({ size: 256 }))
          .setDescription(`\`${bar}\` **${score}%**\n\n${verdict}`)
          .setFooter({ text: `${BRAND_NAME} · Strictly fictional score for entertainment`, iconURL: u1.displayAvatarURL({ size: 128 }) });
        await responder.send({ embeds: [embed] });
        return true;
      }

      case 'roast': {
        const target =
          (args[0] ? await resolveDiscordUserByArg(guild, args[0]) : null) ?? caller.user;
        const line = ROAST_LINES[deterministicScore(`roast:${target.id}:${Math.floor(Date.now() / 60_000)}`, ROAST_LINES.length)]!;
        const embed = new EmbedBuilder()
          .setColor(SURFACE_COLOR)
          .setAuthor({ name: `${BRAND_NAME} · Banter`, iconURL: brand?.botAvatarUrl || undefined })
          .setDescription(`**${target.username}** ${line}`)
          .setFooter({ text: 'Lighthearted & safe · Teaa~', iconURL: brand?.botAvatarUrl || undefined });
        await responder.send({ embeds: [embed] });
        return true;
      }

      case 'rate': {
        const targetText =
          (args[0] ? (await resolveDiscordUserByArg(guild, args[0]))?.username : null) ||
          rawArgs.trim() ||
          caller.user.username;
        const score = deterministicScore(`rate:${targetText.toLowerCase()}`, 101);
        const embed = new EmbedBuilder()
          .setColor(ACCENT_COLOR)
          .setAuthor({ name: `${BRAND_NAME} · Rating`, iconURL: brand?.botAvatarUrl || undefined })
          .setDescription(`Rating for **${targetText.slice(0, 80)}**: **${score} / 100**`)
          .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined });
        await responder.send({ embeds: [embed] });
        return true;
      }

      case 'vibecheck': {
        const target =
          (args[0] ? await resolveDiscordUserByArg(guild, args[0]) : null) ?? caller.user;
        const vibe = VIBE_CHECKS[crypto.randomInt(0, VIBE_CHECKS.length)]!;
        const embed = new EmbedBuilder()
          .setColor(ACCENT_COLOR)
          .setAuthor({
            name: `${BRAND_NAME} · Vibe Check`,
            iconURL: target.displayAvatarURL({ size: 128 })
          })
          .setTitle(`${target.username} — ${vibe.label}`)
          .setDescription(`Clarity Score: **${vibe.score}%**\n${vibe.note}`)
          .setFooter({ text: `${BRAND_NAME} · ${BRAND_TAGLINE}`, iconURL: brand?.botAvatarUrl || undefined });
        await responder.send({ embeds: [embed] });
        return true;
      }

      case 'truth':
      case 'dare':
      case 'truthdare':
      case 'td':
      case 'meme': {
        const kind = (cmd === 'td' || cmd === 'truthdare')
          ? 'truthdare'
          : (cmd as 'truth' | 'dare' | 'meme');
        const key = ctx.channel ? `${guild.id}:${ctx.channel.id}` : guild.id;
        await responder.send(buildPromptCard(kind, caller.user.id, key, store, brand));
        return true;
      }

      case 'wouldyourather':
      case 'wyr': {
        const prompt = WOULD_YOU_RATHER[crypto.randomInt(0, WOULD_YOU_RATHER.length)]!;
        const session = store.createWyr(prompt);
        await responder.send(buildWyrPayload(session, brand));
        return true;
      }

      case 'confess': {
        const content = rawArgs.trim();
        if (!content || content.length > 1800) {
          await responder.send({
            ephemeral: true,
            embeds: [
              buildErrorEmbed(
                'Invalid Confession',
                'Provide a confession message between `1` and `1800` characters.',
                brand
              )
            ]
          });
          return true;
        }

        const settings = (await bridge.expansionOp({ action: 'settings_get', guildId: guild.id })).settings!;
        if (!settings.confessionChannelId) {
          await responder.send({
            ephemeral: true,
            embeds: [
              buildErrorEmbed(
                'Confessions Not Configured',
                'An administrator must set a destination channel first (`$config confession #channel` or `/config confession`).',
                brand
              )
            ]
          });
          return true;
        }

        const dest = await guild.channels.fetch(settings.confessionChannelId).catch(() => null);
        if (!dest || dest.type !== ChannelType.GuildText) {
          await responder.send({
            ephemeral: true,
            embeds: [
              buildErrorEmbed(
                'Destination Channel Unavailable',
                'Configured confession channel was deleted or is not a text channel.',
                brand
              )
            ]
          });
          return true;
        }

        if (ctx.sourceMessage?.deletable) {
          await ctx.sourceMessage.delete().catch(() => undefined);
        }

        const saved = await bridge.expansionOp({
          action: 'confession_create',
          guildId: guild.id,
          channelId: dest.id,
          authorId: caller.id,
          content
        });
        const conf = saved.confession!;

        const embed = new EmbedBuilder()
          .setColor(ACCENT_COLOR)
          .setAuthor({
            name: `${BRAND_NAME} · Anonymous Confession #${conf.confessionNumber}`,
            iconURL: brand?.botAvatarUrl || undefined
          })
          .setDescription(content)
          .setFooter({
            text: 'Public sender hidden · Abuse reports are audited by moderators & Discord policy.',
            iconURL: brand?.botAvatarUrl || undefined
          })
          .setTimestamp();

        const reportRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setCustomId(`anu:confess:report:${conf.id}`)
            .setLabel('Report Abuse')
            .setStyle(ButtonStyle.Secondary)
        ) as unknown as ActionRowBuilder<MessageActionRowComponentBuilder>;

        const posted = await (dest as TextChannel).send({
          embeds: [embed],
          components: [reportRow]
        });

        await bridge
          .expansionOp({
            action: 'confession_set_message',
            confessionId: conf.id,
            messageId: posted.id
          })
          .catch(() => undefined);

        await responder.send({
          ephemeral: true,
          embeds: [
            buildSuccessEmbed(
              `Confession #${conf.confessionNumber} Sent`,
              `Posted to <#${dest.id}> without showing your identity publicly. Note: abuse reports may still be reviewed by administrators and Discord.`,
              brand
            )
          ]
        });
        return true;
      }

      case 'fun': {
        const sub = args[0]?.toLowerCase();
        if (!sub) {
          await responder.send({
            ephemeral: true,
            embeds: [
              buildErrorEmbed(
                'Fun Commands',
                'Available: `$ship`, `$roast`, `$rate`, `$vibecheck`, `$truth`, `$dare`, `$truthdare`, `$wouldyourather`, `$meme`, `$confess`, `$8ball`, `$coinflip`, `$roll`.',
                brand
              )
            ]
          });
          return true;
        }
        return executeFunCommand(sub, args.slice(1), args.slice(1).join(' '), ctx, responder);
      }

      default:
        return false;
    }
  } catch (error) {
    await responder.send({
      ephemeral: true,
      embeds: [buildErrorEmbed('Fun Command Failed', sanitizeErrorMessage(error), brand)]
    });
    return true;
  }
}

export async function handleFunPrefixCommand(
  message: Message,
  cmd: string,
  rawArgs: string,
  deps: { store: FunInteractionStore; bridge: ExpansionBridgeCaller },
  brand?: EmbedBrandContext
): Promise<boolean> {
  if (!message.guild || !message.member) return false;
  const args = tokenizeCommandArgs(rawArgs);
  const channel = message.channel.type === ChannelType.GuildText ? (message.channel as TextChannel) : null;
  return executeFunCommand(
    cmd,
    args,
    rawArgs,
    {
      guild: message.guild,
      caller: message.member,
      channel,
      store: deps.store,
      bridge: deps.bridge,
      brand,
      sourceMessage: message
    },
    {
      send: async (payload) => {
        if (payload.ephemeral && cmd === 'confess' && channel) {
          return message.author
            .send({ embeds: payload.embeds })
            .catch(() => channel.send({ embeds: payload.embeds }));
        }
        return message.reply({
          embeds: payload.embeds,
          components: payload.components
        });
      }
    }
  );
}

export async function handleFunSlashCommand(
  interaction: ChatInputCommandInteraction,
  deps: { store: FunInteractionStore; bridge: ExpansionBridgeCaller },
  brand?: EmbedBrandContext
): Promise<void> {
  if (!interaction.guild) return;
  const caller =
    interaction.member instanceof GuildMember
      ? interaction.member
      : await interaction.guild.members.fetch(interaction.user.id);

  let mappedCmd = interaction.commandName;
  const args: string[] = [];

  if (interaction.commandName === 'fun') {
    const sub = interaction.options.getSubcommand(true);
    mappedCmd = sub;
    const u1 = interaction.options.getUser('user');
    const u2 = interaction.options.getUser('second_user');
    const text = interaction.options.getString('message') ?? interaction.options.getString('target');

    if (u1) args.push(u1.id);
    if (u2) args.push(u2.id);
    if (text) args.push(text);
  } else {
    const u1 = interaction.options.getUser('user');
    const u2 = interaction.options.getUser('second_user');
    const text = interaction.options.getString('message') ?? interaction.options.getString('target');

    if (u1) args.push(u1.id);
    if (u2) args.push(u2.id);
    if (text) args.push(text);
  }

  const channel =
    interaction.channel && interaction.channel.type === ChannelType.GuildText
      ? (interaction.channel as TextChannel)
      : null;

  await executeFunCommand(
    mappedCmd,
    args,
    args.join(' '),
    {
      guild: interaction.guild,
      caller,
      channel,
      store: deps.store,
      bridge: deps.bridge,
      brand
    },
    {
      send: async (payload) => {
        const opts = {
          embeds: payload.embeds,
          components: payload.components,
          flags: payload.ephemeral || mappedCmd === 'confess' ? ([MessageFlags.Ephemeral] as const) : undefined
        };
        if (interaction.replied || interaction.deferred) return interaction.followUp(opts);
        return interaction.reply(opts);
      }
    }
  );
}
