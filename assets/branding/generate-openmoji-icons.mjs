import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SIZE = 128;
const outputDir = path.resolve(__dirname, 'j2c-emojis');

if (!fs.existsSync(outputDir)) {
  fs.mkdirSync(outputDir, { recursive: true });
}

const icons = [
  {
    name: 'j2c_lock',
    color: '#8B5CF6',
    bgColor: '#1F1B2E',
    borderColor: '#A78BFA',
    svgContent: `
      <!-- Padlock Shackle -->
      <path d="M 46 56 V 38 C 46 28 54 20 64 20 C 74 20 82 28 82 38 V 56" fill="none" stroke="#FFFFFF" stroke-width="8" stroke-linecap="round"/>
      <!-- Padlock Body -->
      <rect x="34" y="52" width="60" height="46" rx="10" fill="#8B5CF6" stroke="#FFFFFF" stroke-width="3"/>
      <!-- Keyhole -->
      <circle cx="64" cy="70" r="5" fill="#121218"/>
      <path d="M 61 72 L 67 72 L 66 84 L 62 84 Z" fill="#121218"/>
    `
  },
  {
    name: 'j2c_unlock',
    color: '#10B981',
    bgColor: '#122B22',
    borderColor: '#34D399',
    svgContent: `
      <!-- Open Shackle -->
      <path d="M 46 46 V 30 C 46 20 54 12 64 12 C 74 12 82 20 82 30" fill="none" stroke="#FFFFFF" stroke-width="8" stroke-linecap="round"/>
      <!-- Padlock Body -->
      <rect x="34" y="52" width="60" height="46" rx="10" fill="#10B981" stroke="#FFFFFF" stroke-width="3"/>
      <!-- Keyhole -->
      <circle cx="64" cy="70" r="5" fill="#121218"/>
      <path d="M 61 72 L 67 72 L 66 84 L 62 84 Z" fill="#121218"/>
    `
  },
  {
    name: 'j2c_hide',
    color: '#6366F1',
    bgColor: '#1B1C33',
    borderColor: '#818CF8',
    svgContent: `
      <!-- Eye Outline -->
      <path d="M 28 64 C 40 42 88 42 100 64 C 88 86 40 86 28 64 Z" fill="none" stroke="#FFFFFF" stroke-width="7" stroke-linejoin="round"/>
      <!-- Pupil -->
      <circle cx="64" cy="64" r="14" fill="#6366F1"/>
      <!-- Diagonal Slash -->
      <line x1="32" y1="96" x2="96" y2="32" stroke="#EF4444" stroke-width="9" stroke-linecap="round"/>
    `
  },
  {
    name: 'j2c_unhide',
    color: '#3B82F6',
    bgColor: '#132238',
    borderColor: '#60A5FA',
    svgContent: `
      <!-- Eye Outline -->
      <path d="M 24 64 C 38 38 90 38 104 64 C 90 90 38 90 24 64 Z" fill="none" stroke="#FFFFFF" stroke-width="7" stroke-linejoin="round"/>
      <!-- Iris -->
      <circle cx="64" cy="64" r="18" fill="#3B82F6" stroke="#FFFFFF" stroke-width="4"/>
      <!-- Pupil -->
      <circle cx="64" cy="64" r="9" fill="#FFFFFF"/>
    `
  },
  {
    name: 'j2c_claim',
    color: '#F59E0B',
    bgColor: '#2E2213',
    borderColor: '#FBBF24',
    svgContent: `
      <!-- Crown Body -->
      <path d="M 32 88 L 24 40 L 48 58 L 64 28 L 80 58 L 104 40 L 96 88 Z" fill="#F59E0B" stroke="#FFFFFF" stroke-width="5" stroke-linejoin="round"/>
      <!-- Jewels -->
      <circle cx="24" cy="38" r="5" fill="#FFFFFF"/>
      <circle cx="64" cy="26" r="6" fill="#FFFFFF"/>
      <circle cx="104" cy="38" r="5" fill="#FFFFFF"/>
    `
  },
  {
    name: 'j2c_rename',
    color: '#EC4899',
    bgColor: '#2D1623',
    borderColor: '#F472B6',
    svgContent: `
      <!-- Pencil Body -->
      <polygon points="36,92 28,100 48,100" fill="#F472B6"/>
      <path d="M 40,88 L 84,44 L 96,56 L 52,100 Z" fill="#EC4899" stroke="#FFFFFF" stroke-width="4" stroke-linejoin="round"/>
      <!-- Eraser Cap -->
      <path d="M 84,44 L 92,36 C 96,32 102,32 106,36 C 110,40 110,46 106,50 L 96,56 Z" fill="#FFFFFF"/>
    `
  },
  {
    name: 'j2c_limit',
    color: '#14B8A6',
    bgColor: '#122A28',
    borderColor: '#2DD4BF',
    svgContent: `
      <!-- Slider Tracks -->
      <line x1="40" y1="28" x2="40" y2="100" stroke="#FFFFFF" stroke-width="6" stroke-linecap="round"/>
      <line x1="64" y1="28" x2="64" y2="100" stroke="#FFFFFF" stroke-width="6" stroke-linecap="round"/>
      <line x1="88" y1="28" x2="88" y2="100" stroke="#FFFFFF" stroke-width="6" stroke-linecap="round"/>
      <!-- Slider Knobs -->
      <circle cx="40" cy="48" r="10" fill="#14B8A6" stroke="#FFFFFF" stroke-width="3"/>
      <circle cx="64" cy="80" r="10" fill="#14B8A6" stroke="#FFFFFF" stroke-width="3"/>
      <circle cx="88" cy="40" r="10" fill="#14B8A6" stroke="#FFFFFF" stroke-width="3"/>
    `
  },
  {
    name: 'j2c_kick',
    color: '#EF4444',
    bgColor: '#2C1617',
    borderColor: '#F87171',
    svgContent: `
      <!-- Door Frame -->
      <path d="M 32 100 V 28 H 80 V 100" fill="none" stroke="#FFFFFF" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
      <!-- Open Door -->
      <path d="M 80 28 L 48 40 V 92 L 80 100 Z" fill="#EF4444" stroke="#FFFFFF" stroke-width="4"/>
      <!-- Exit Arrow -->
      <path d="M 76 64 H 104 M 96 52 L 108 64 L 96 76" stroke="#EF4444" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
    `
  },
  {
    name: 'j2c_info',
    color: '#B9A1D6',
    bgColor: '#221C2B',
    borderColor: '#CDB8E8',
    svgContent: `
      <!-- Info Circle -->
      <circle cx="64" cy="64" r="44" fill="none" stroke="#B9A1D6" stroke-width="8"/>
      <!-- Info Dot -->
      <circle cx="64" cy="42" r="6" fill="#FFFFFF"/>
      <!-- Info Stem -->
      <rect x="59" y="54" width="10" height="32" rx="4" fill="#FFFFFF"/>
    `
  }
];

function buildIconSvg(icon) {
  return `
<svg width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <radialGradient id="glow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${icon.color}" stop-opacity="0.35"/>
      <stop offset="100%" stop-color="${icon.color}" stop-opacity="0"/>
    </radialGradient>
  </defs>

  <!-- Ambient Glow -->
  <circle cx="64" cy="64" r="60" fill="url(#glow)"/>

  <!-- Icon Circle Badge -->
  <circle cx="64" cy="64" r="52" fill="${icon.bgColor}" stroke="${icon.borderColor}" stroke-width="3" stroke-opacity="0.9"/>

  <!-- Vector Inner Content -->
  ${icon.svgContent}
</svg>
  `;
}

console.log('[Teaa~ OpenMoji Generator] Generating 9 transparent 128x128 PNG vector icon assets...');

for (const icon of icons) {
  const svgString = buildIconSvg(icon);
  const resvg = new Resvg(svgString, {
    fitTo: { mode: 'width', value: SIZE }
  });
  const pngBuffer = resvg.render().asPng();
  const filePath = path.resolve(outputDir, `${icon.name}.png`);
  fs.writeFileSync(filePath, pngBuffer);
  console.log(` -> Created ${icon.name}.png (${(pngBuffer.length / 1024).toFixed(2)} KB)`);
}

console.log('[Teaa~ OpenMoji Generator] All 9 vector PNG icon assets generated successfully in assets/branding/j2c-emojis/');
