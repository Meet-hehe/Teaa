import { EmbedBuilder } from 'discord.js';
import { BRAND_NAME, BRAND_TAGLINE } from '@sonora/shared';

const TEAA_ACCENT = 0xb9a1d6;

export const GIF_REACTION_COMMANDS = [
  'slap',
  'hug',
  'pat',
  'kiss',
  'poke',
  'cuddle',
  'highfive',
  'bite',
  'bonk',
  'dance',
  'cry',
  'laugh',
  'smug',
  'wave',
  'kill',
  'happy',
  'sad',
  'angry',
  'blush',
  'smile',
  'wink',
  'pout',
  'panic',
  'confused',
  'facepalm',
  'sleep',
  'shrug',
  'clap',
  'cheer',
  'thumbsup'
] as const;

export type GifReactionCommand = (typeof GIF_REACTION_COMMANDS)[number];

export const TARGET_REQUIRED_COMMANDS: ReadonlySet<GifReactionCommand> = new Set([
  'hug',
  'pat',
  'kiss',
  'slap',
  'poke',
  'cuddle',
  'highfive',
  'bite',
  'bonk',
  'kill',
  'thumbsup'
]);

const VERIFIED_FALLBACK_GIFS: Record<GifReactionCommand, string[]> = {
  slap: [
    'https://media.giphy.com/media/Gf3AUz3eBNbTW/giphy.gif',
    'https://media.tenor.com/XiYuU9h44-AAAAAC/anime-slap-mad.gif',
    'https://cdn.otakugifs.xyz/gifs/slap/d3ac2534c0a5f1c4.gif'
  ],
  hug: [
    'https://media.tenor.com/kCZjTqCKiggAAAAC/hug-anime.gif',
    'https://media.giphy.com/media/sUIZWMnfd4Mb6/giphy.gif',
    'https://cdn.otakugifs.xyz/gifs/hug/Fd7apEdG1m.gif'
  ],
  pat: [
    'https://media.giphy.com/media/ARSp9T7wwxNcs/giphy.gif',
    'https://media.tenor.com/E6fMkQRZBdIAAAAC/kanna-kamui-pat.gif',
    'https://cdn.otakugifs.xyz/gifs/pat/7bce755fd304f03e.gif'
  ],
  kiss: [
    'https://media.giphy.com/media/vUrwEOLtBUnJe/giphy.gif',
    'https://cdn.otakugifs.xyz/gifs/kiss/ec4530685e50980b.gif'
  ],
  poke: [
    'https://media.giphy.com/media/3o7TKSjRrfIPjeiVyM/giphy.gif',
    'https://cdn.otakugifs.xyz/gifs/poke/b616079b29573e08.gif'
  ],
  cuddle: [
    'https://cdn.otakugifs.xyz/gifs/cuddle/aa8882919ed9833a.gif',
    'https://cdn.otakugifs.xyz/gifs/cuddle/f641334958ba835c.gif'
  ],
  highfive: [
    'https://media.giphy.com/media/BPJmthQ3YRwD6QqcVD/giphy.gif'
  ],
  bite: [
    'https://cdn.otakugifs.xyz/gifs/bite/39880e1cae9bd963.gif',
    'https://cdn.otakugifs.xyz/gifs/bite/qSQsCXHTRi.gif'
  ],
  bonk: [
    'https://media.giphy.com/media/qs4ll1FSxKnNHeSmom/giphy.gif'
  ],
  dance: [
    'https://media.giphy.com/media/blSTtZehjAZ8I/giphy.gif',
    'https://cdn.otakugifs.xyz/gifs/dance/35461a9338d4ac56.gif'
  ],
  cry: [
    'https://media.giphy.com/media/L95W4wv8nnb9K/giphy.gif',
    'https://media.giphy.com/media/OPU6wzx8JrHna/giphy.gif',
    'https://cdn.otakugifs.xyz/gifs/cry/c7ea889691cca0c4.gif'
  ],
  laugh: [
    'https://media.giphy.com/media/T3Vx6sVAXzuG4/giphy.gif',
    'https://cdn.otakugifs.xyz/gifs/laugh/h6kgSKMbHt.gif'
  ],
  smug: [
    'https://media.giphy.com/media/B37cYPCruqwwg/giphy.gif',
    'https://cdn.otakugifs.xyz/gifs/smug/3175324d39802027.gif'
  ],
  wave: [
    'https://media.giphy.com/media/xT9IgG50Fb7Mi0prBC/giphy.gif',
    'https://media.giphy.com/media/dzaUX7CAG0Ihi/giphy.gif',
    'https://cdn.otakugifs.xyz/gifs/wave/8b38064027efc84d.gif'
  ],
  kill: [
    'https://media.giphy.com/media/3o6Zt62PeJeFUDwBUI/giphy.gif'
  ],
  happy: [
    'https://media.giphy.com/media/131tNuGktpXGhy/giphy.gif',
    'https://cdn.otakugifs.xyz/gifs/happy/8372658197a1d35a.gif'
  ],
  sad: [
    'https://media.giphy.com/media/d2lcHJTG5Tscg/giphy.gif'
  ],
  angry: [
    'https://media.giphy.com/media/11tTNkKOScnBsI/giphy.gif'
  ],
  blush: [
    'https://media.giphy.com/media/U3mFvqAkKM9lC/giphy.gif'
  ],
  smile: [
    'https://media.giphy.com/media/eSwGh3YK54JKU/giphy.gif'
  ],
  wink: [
    'https://media.giphy.com/media/W3a0zO282fuBq/giphy.gif'
  ],
  pout: [
    'https://media.giphy.com/media/11c7UUfN4eov3a/giphy.gif'
  ],
  panic: [
    'https://media.giphy.com/media/HUkOv6BNYYM5G/giphy.gif'
  ],
  confused: [
    'https://media.giphy.com/media/A2VbLya00yd9E0g162/giphy.gif'
  ],
  facepalm: [
    'https://media.giphy.com/media/3o6Zt8rGMqVfSc6X72/giphy.gif'
  ],
  sleep: [
    'https://media.giphy.com/media/10pWM6QA4lWVMQ/giphy.gif'
  ],
  shrug: [
    'https://media.giphy.com/media/jPAdK8Nfzzwt2/giphy.gif'
  ],
  clap: [
    'https://media.giphy.com/media/13G7rg64OGm7aU/giphy.gif'
  ],
  cheer: [
    'https://media.giphy.com/media/artj92V8o75VPL7AeQ/giphy.gif'
  ],
  thumbsup: [
    'https://media.giphy.com/media/111ebonMs90YLu/giphy.gif'
  ]
};

const ACTION_TEXT: Record<GifReactionCommand, { withTarget: string; solo: string }> = {
  slap: { withTarget: '{actor} playfully slapped {target}!', solo: '{actor} slapped the air!' },
  hug: { withTarget: '{actor} gave {target} a warm hug!', solo: '{actor} sent a big group hug!' },
  pat: { withTarget: '{actor} gently patted {target}!', solo: '{actor} patted themselves!' },
  kiss: { withTarget: '{actor} gave {target} a sweet kiss!', solo: '{actor} blew a kiss!' },
  poke: { withTarget: '{actor} poked {target}!', solo: '{actor} poked the screen!' },
  cuddle: { withTarget: '{actor} cuddled up with {target}!', solo: '{actor} is feeling cozy!' },
  highfive: { withTarget: '{actor} high-fived {target}!', solo: '{actor} raised a hand for a high-five!' },
  bite: { withTarget: '{actor} playfully bit {target}!', solo: '{actor} chomped on a snack!' },
  bonk: { withTarget: '{actor} bonked {target}!', solo: '{actor} bonked themselves!' },
  dance: { withTarget: '{actor} danced with {target}!', solo: '{actor} started dancing!' },
  cry: { withTarget: '{actor} cried on {target}\'s shoulder!', solo: '{actor} is crying!' },
  laugh: { withTarget: '{actor} laughed with {target}!', solo: '{actor} is laughing!' },
  smug: { withTarget: '{actor} gave {target} a smug look!', solo: '{actor} looks very smug!' },
  wave: { withTarget: '{actor} waved at {target}!', solo: '{actor} waved hello!' },
  kill: {
    withTarget: '{actor} playfully KO\'d {target} in cartoon roleplay!',
    solo: '{actor} fainted in cartoon roleplay!'
  },
  happy: { withTarget: '{actor} is happy with {target}!', solo: '{actor} is super happy!' },
  sad: { withTarget: '{actor} is sad with {target}!', solo: '{actor} is feeling sad...' },
  angry: { withTarget: '{actor} is angry at {target}!', solo: '{actor} is angry!' },
  blush: { withTarget: '{actor} blushed at {target}!', solo: '{actor} is blushing!' },
  smile: { withTarget: '{actor} smiled at {target}!', solo: '{actor} smiled brightly!' },
  wink: { withTarget: '{actor} winked at {target}!', solo: '{actor} winked!' },
  pout: { withTarget: '{actor} pouted at {target}!', solo: '{actor} is pouting!' },
  panic: { withTarget: '{actor} panicked near {target}!', solo: '{actor} is panicking!' },
  confused: { withTarget: '{actor} is confused by {target}!', solo: '{actor} is confused...' },
  facepalm: { withTarget: '{actor} facepalmed at {target}!', solo: '{actor} facepalmed!' },
  sleep: { withTarget: '{actor} fell asleep near {target}!', solo: '{actor} is sleeping... zzz' },
  shrug: { withTarget: '{actor} shrugged at {target}!', solo: '{actor} shrugged ¯\\_(ツ)_/¯' },
  clap: { withTarget: '{actor} clapped for {target}!', solo: '{actor} is clapping!' },
  cheer: { withTarget: '{actor} cheered for {target}!', solo: '{actor} cheered loudly!' },
  thumbsup: { withTarget: '{actor} gave {target} a thumbs up!', solo: '{actor} gave a thumbs up!' }
};

const lastPickedMap = new Map<GifReactionCommand, string>();

function pickFromList(command: GifReactionCommand, urls: string[]): string {
  if (urls.length === 0) return 'https://media.giphy.com/media/Gf3AUz3eBNbTW/giphy.gif';
  if (urls.length === 1) return urls[0]!;

  const lastPicked = lastPickedMap.get(command);
  const candidates = urls.filter((u) => u !== lastPicked);
  const pool = candidates.length > 0 ? candidates : urls;
  const chosen = pool[Math.floor(Math.random() * pool.length)]!;
  lastPickedMap.set(command, chosen);
  return chosen;
}

export async function resolveReactionGifUrl(
  command: GifReactionCommand,
  tenorApiKey?: string
): Promise<string> {
  // 1. Try Tenor API if key provided
  if (tenorApiKey) {
    try {
      const q = encodeURIComponent(`anime ${command}`);
      const res = await fetch(
        `https://tenor.googleapis.com/v2/search?q=${q}&key=${encodeURIComponent(tenorApiKey)}&limit=10&media_filter=gif`
      );
      if (res.ok) {
        const data = (await res.json()) as {
          results?: Array<{ media_formats?: { gif?: { url?: string } } }>;
        };
        const urls = (data.results ?? [])
          .map((r) => r.media_formats?.gif?.url)
          .filter((u): u is string => Boolean(u));
        if (urls.length > 0) {
          return pickFromList(command, urls);
        }
      }
    } catch {
      // Fall through to Otaku API
    }
  }

  // 2. Try free Otaku API
  try {
    const res = await fetch(`https://api.otakugifs.xyz/gif?reaction=${encodeURIComponent(command)}`);
    if (res.ok) {
      const data = (await res.json()) as { url?: string };
      if (data.url && typeof data.url === 'string') {
        return data.url;
      }
    }
  } catch {
    // Fall through to verified fallback list
  }

  // 3. Guaranteed verified multi-fallback list
  return pickFromList(command, VERIFIED_FALLBACK_GIFS[command]);
}

export async function buildGifReactionEmbed(input: {
  command: GifReactionCommand;
  actorName: string;
  targetName?: string | null;
  tenorApiKey?: string;
}): Promise<EmbedBuilder> {
  const gifUrl = await resolveReactionGifUrl(input.command, input.tenorApiKey);
  const isTargetRequired = TARGET_REQUIRED_COMMANDS.has(input.command);
  const hasTarget = Boolean(input.targetName && input.targetName.trim().length > 0);

  const template = hasTarget
    ? ACTION_TEXT[input.command].withTarget
    : isTargetRequired
      ? '{actor} needs to mention a user! (e.g. `$' + input.command + ' @user`)'
      : ACTION_TEXT[input.command].solo;

  const description = template
    .replace('{actor}', `**${input.actorName}**`)
    .replace('{target}', `**${input.targetName ?? ''}**`);

  return new EmbedBuilder()
    .setColor(TEAA_ACCENT)
    .setDescription(description)
    .setImage(gifUrl)
    .setFooter({ text: `${BRAND_NAME} • ${BRAND_TAGLINE}` });
}
