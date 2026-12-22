import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const WIDTH = 1920;
const HEIGHT = 1080;

const controls = [
  {
    name: 'LOCK',
    color: '#8B5CF6',
    bgColor: '#1F1B2E',
    borderColor: '#A78BFA',
    desc: 'Restrict new members from joining.',
    svgContent: `
      <path d="M 46 56 V 38 C 46 28 54 20 64 20 C 74 20 82 28 82 38 V 56" fill="none" stroke="#FFFFFF" stroke-width="8" stroke-linecap="round"/>
      <rect x="34" y="52" width="60" height="46" rx="10" fill="#8B5CF6" stroke="#FFFFFF" stroke-width="3"/>
      <circle cx="64" cy="70" r="5" fill="#121218"/>
      <path d="M 61 72 L 67 72 L 66 84 L 62 84 Z" fill="#121218"/>
    `
  },
  {
    name: 'UNLOCK',
    color: '#10B981',
    bgColor: '#122B22',
    borderColor: '#34D399',
    desc: 'Allow members to join.',
    svgContent: `
      <path d="M 46 46 V 30 C 46 20 54 12 64 12 C 74 12 82 20 82 30" fill="none" stroke="#FFFFFF" stroke-width="8" stroke-linecap="round"/>
      <rect x="34" y="52" width="60" height="46" rx="10" fill="#10B981" stroke="#FFFFFF" stroke-width="3"/>
      <circle cx="64" cy="70" r="5" fill="#121218"/>
      <path d="M 61 72 L 67 72 L 66 84 L 62 84 Z" fill="#121218"/>
    `
  },
  {
    name: 'HIDE',
    color: '#6366F1',
    bgColor: '#1B1C33',
    borderColor: '#818CF8',
    desc: 'Hide the temporary voice channel.',
    svgContent: `
      <path d="M 28 64 C 40 42 88 42 100 64 C 88 86 40 86 28 64 Z" fill="none" stroke="#FFFFFF" stroke-width="7" stroke-linejoin="round"/>
      <circle cx="64" cy="64" r="14" fill="#6366F1"/>
      <line x1="32" y1="96" x2="96" y2="32" stroke="#EF4444" stroke-width="9" stroke-linecap="round"/>
    `
  },
  {
    name: 'UNHIDE',
    color: '#3B82F6',
    bgColor: '#132238',
    borderColor: '#60A5FA',
    desc: 'Make the channel visible again.',
    svgContent: `
      <path d="M 24 64 C 38 38 90 38 104 64 C 90 90 38 90 24 64 Z" fill="none" stroke="#FFFFFF" stroke-width="7" stroke-linejoin="round"/>
      <circle cx="64" cy="64" r="18" fill="#3B82F6" stroke="#FFFFFF" stroke-width="4"/>
      <circle cx="64" cy="64" r="9" fill="#FFFFFF"/>
    `
  },
  {
    name: 'CLAIM',
    color: '#F59E0B',
    bgColor: '#2E2213',
    borderColor: '#FBBF24',
    desc: 'Take ownership when the original owner leaves.',
    svgContent: `
      <path d="M 32 88 L 24 40 L 48 58 L 64 28 L 80 58 L 104 40 L 96 88 Z" fill="#F59E0B" stroke="#FFFFFF" stroke-width="5" stroke-linejoin="round"/>
      <circle cx="24" cy="38" r="5" fill="#FFFFFF"/>
      <circle cx="64" cy="26" r="6" fill="#FFFFFF"/>
      <circle cx="104" cy="38" r="5" fill="#FFFFFF"/>
    `
  },
  {
    name: 'RENAME',
    color: '#EC4899',
    bgColor: '#2D1623',
    borderColor: '#F472B6',
    desc: "Change the room name.",
    svgContent: `
      <polygon points="36,92 28,100 48,100" fill="#F472B6"/>
      <path d="M 40,88 L 84,44 L 96,56 L 52,100 Z" fill="#EC4899" stroke="#FFFFFF" stroke-width="4" stroke-linejoin="round"/>
      <path d="M 84,44 L 92,36 C 96,32 102,32 106,36 C 110,40 110,46 106,50 L 96,56 Z" fill="#FFFFFF"/>
    `
  },
  {
    name: 'LIMIT',
    color: '#14B8A6',
    bgColor: '#122A28',
    borderColor: '#2DD4BF',
    desc: 'Set the maximum number of members.',
    svgContent: `
      <line x1="40" y1="28" x2="40" y2="100" stroke="#FFFFFF" stroke-width="6" stroke-linecap="round"/>
      <line x1="64" y1="28" x2="64" y2="100" stroke="#FFFFFF" stroke-width="6" stroke-linecap="round"/>
      <line x1="88" y1="28" x2="88" y2="100" stroke="#FFFFFF" stroke-width="6" stroke-linecap="round"/>
      <circle cx="40" cy="48" r="10" fill="#14B8A6" stroke="#FFFFFF" stroke-width="3"/>
      <circle cx="64" cy="80" r="10" fill="#14B8A6" stroke="#FFFFFF" stroke-width="3"/>
      <circle cx="88" cy="40" r="10" fill="#14B8A6" stroke="#FFFFFF" stroke-width="3"/>
    `
  },
  {
    name: 'KICK',
    color: '#EF4444',
    bgColor: '#2C1617',
    borderColor: '#F87171',
    desc: 'Remove a member from the room.',
    svgContent: `
      <path d="M 32 100 V 28 H 80 V 100" fill="none" stroke="#FFFFFF" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M 80 28 L 48 40 V 92 L 80 100 Z" fill="#EF4444" stroke="#FFFFFF" stroke-width="4"/>
      <path d="M 76 64 H 104 M 96 52 L 108 64 L 96 76" stroke="#EF4444" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
    `
  },
  {
    name: 'INFO',
    color: '#B9A1D6',
    bgColor: '#221C2B',
    borderColor: '#CDB8E8',
    desc: 'View room ownership and channel details.',
    svgContent: `
      <circle cx="64" cy="64" r="44" fill="none" stroke="#B9A1D6" stroke-width="8"/>
      <circle cx="64" cy="42" r="6" fill="#FFFFFF"/>
      <rect x="59" y="54" width="10" height="32" rx="4" fill="#FFFFFF"/>
    `
  }
];

function buildSvg() {
  const gridX = 140;
  const gridY = 280;
  const colWidth = 520;
  const rowHeight = 210;
  const gapX = 40;
  const gapY = 30;

  const cardSvgBlocks = controls.map((ctrl, i) => {
    const col = i % 3;
    const row = Math.floor(i / 3);
    const x = gridX + col * (colWidth + gapX);
    const y = gridY + row * (rowHeight + gapY);

    return `
      <!-- Card ${i + 1}: ${ctrl.name} -->
      <g transform="translate(${x}, ${y})">
        <!-- Card Background -->
        <rect width="${colWidth}" height="${rowHeight}" rx="20" fill="url(#cardGradient)" stroke="#2D2D3D" stroke-width="1.5" filter="url(#cardShadow)"/>

        <!-- Left Color Accent Bar -->
        <rect x="0" y="0" width="6" height="${rowHeight}" rx="3" fill="${ctrl.color}"/>

        <!-- Icon Badge -->
        <g transform="translate(10, 0)">
          <circle cx="64" cy="64" r="44" fill="${ctrl.bgColor}" stroke="${ctrl.borderColor}" stroke-width="2.5" stroke-opacity="0.9"/>
          <g transform="translate(0, 0)">
            ${ctrl.svgContent}
          </g>
        </g>

        <!-- Name & Accent -->
        <text x="135" y="55" font-family="'Inter', 'Segoe UI', Arial, sans-serif" font-weight="800" font-size="24" fill="#FFFFFF" letter-spacing="1.5">${ctrl.name}</text>
        <rect x="135" y="68" width="80" height="4" rx="2" fill="${ctrl.color}"/>

        <!-- Description -->
        <text x="135" y="115" font-family="'Inter', 'Segoe UI', Arial, sans-serif" font-weight="500" font-size="16" fill="#94A3B8" width="360">
          ${ctrl.desc}
        </text>
      </g>
    `;
  }).join('\n');

  return `
<svg width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <!-- Background Gradient -->
    <radialGradient id="bgGrad" cx="50%" cy="30%" r="80%" fx="50%" fy="30%">
      <stop offset="0%" stop-color="#1A1829"/>
      <stop offset="50%" stop-color="#0F0E17"/>
      <stop offset="100%" stop-color="#07070B"/>
    </radialGradient>

    <!-- Top Lavender Glow -->
    <radialGradient id="topGlow" cx="50%" cy="0%" r="50%">
      <stop offset="0%" stop-color="#B9A1D6" stop-opacity="0.25"/>
      <stop offset="100%" stop-color="#B9A1D6" stop-opacity="0"/>
    </radialGradient>

    <!-- Bottom Glow -->
    <radialGradient id="bottomGlow" cx="50%" cy="100%" r="60%">
      <stop offset="0%" stop-color="#7C3AED" stop-opacity="0.15"/>
      <stop offset="100%" stop-color="#7C3AED" stop-opacity="0"/>
    </radialGradient>

    <!-- Card Background Gradient -->
    <linearGradient id="cardGradient" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#191924" stop-opacity="0.95"/>
      <stop offset="100%" stop-color="#11111A" stop-opacity="0.95"/>
    </linearGradient>

    <!-- Title Accent Gradient -->
    <linearGradient id="titleGrad" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#FFFFFF"/>
      <stop offset="50%" stop-color="#E2D9F3"/>
      <stop offset="100%" stop-color="#B9A1D6"/>
    </linearGradient>

    <!-- Drop Shadow Filter -->
    <filter id="cardShadow" x="-10%" y="-10%" width="120%" height="120%" filterUnits="userSpaceOnUse">
      <feDropShadow dx="0" dy="10" stdDeviation="15" flood-color="#000000" flood-opacity="0.6"/>
    </filter>

    <!-- Subtle Grid Pattern -->
    <pattern id="gridPattern" width="60" height="60" patternUnits="userSpaceOnUse">
      <path d="M 60 0 L 0 0 0 60" fill="none" stroke="#FFFFFF" stroke-opacity="0.02" stroke-width="1"/>
    </pattern>
  </defs>

  <!-- Base Canvas Background -->
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bgGrad)"/>

  <!-- Subtle Grid Overlay -->
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#gridPattern)"/>

  <!-- Top Ambient Glow -->
  <rect width="${WIDTH}" height="500" fill="url(#topGlow)"/>

  <!-- Bottom Ambient Glow -->
  <rect y="600" width="${WIDTH}" height="480" fill="url(#bottomGlow)"/>

  <!-- Top Brand Header Bar -->
  <g transform="translate(0, 75)">
    <!-- Header Emblem Circle -->
    <circle cx="960" cy="20" r="28" fill="#B9A1D6" fill-opacity="0.12" stroke="#B9A1D6" stroke-width="1.5"/>
    <!-- Speaker Wave Vector -->
    <path d="M 948 20 H 952 L 960 12 V 28 L 960 28 M 965 16 C 968 18 968 22 965 24 M 969 12 C 974 16 974 24 969 28" fill="none" stroke="#B9A1D6" stroke-width="2.5" stroke-linecap="round"/>

    <!-- Main Title -->
    <text x="960" y="90" font-family="'Inter', 'Segoe UI', Arial, sans-serif" font-weight="900" font-size="46" fill="url(#titleGrad)" letter-spacing="6" text-anchor="middle">
      TEAA~ VOICE CONTROL
    </text>

    <!-- Subtitle -->
    <text x="960" y="130" font-family="'Inter', 'Segoe UI', Arial, sans-serif" font-weight="600" font-size="20" fill="#94A3B8" letter-spacing="3" text-anchor="middle">
      YOUR ROOM. YOUR RULES. YOUR SPACE.
    </text>

    <!-- Decorative Header Line -->
    <path d="M 760 155 L 1160 155" stroke="url(#titleGrad)" stroke-width="2" stroke-linecap="round" opacity="0.6"/>
    <circle cx="960" cy="155" r="4" fill="#B9A1D6"/>
  </g>

  <!-- 3x3 Control Cards Grid -->
  ${cardSvgBlocks}

  <!-- Footer Banner -->
  <g transform="translate(0, 1020)">
    <!-- Footer Line -->
    <path d="M 200 0 L 1720 0" stroke="#2D2D3D" stroke-width="1"/>
    <path d="M 800 0 L 1120 0" stroke="#B9A1D6" stroke-width="2" stroke-linecap="round"/>

    <!-- Footer Text -->
    <text x="960" y="32" font-family="'Inter', 'Segoe UI', Arial, sans-serif" font-weight="800" font-size="18" fill="#B9A1D6" letter-spacing="5" text-anchor="middle">
      TEAA~ | WHERE YOUR COMMUNITY COMES ALIVE
    </text>
  </g>
</svg>
  `;
}

export function generatePoster() {
  const outputDir = path.resolve(__dirname);
  if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir, { recursive: true });
  }

  const outputPath = path.resolve(outputDir, 'teaa-temp-vc-control-panel.png');
  const svgString = buildSvg();

  const resvg = new Resvg(svgString, {
    fitTo: {
      mode: 'width',
      value: WIDTH
    }
  });

  const imageBuffer = resvg.render().asPng();
  fs.writeFileSync(outputPath, imageBuffer);

  console.log(`[TEAA~ POSTER GENERATOR] Successfully rendered 1920x1080 PNG poster at:`);
  console.log(` -> ${outputPath}`);
  console.log(` -> File size: ${(imageBuffer.length / 1024).toFixed(2)} KB`);
}

generatePoster();
