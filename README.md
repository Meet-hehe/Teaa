# SONORA

*Where Your Community Comes Alive.*

A private, free-to-run Discord music ecosystem powered exclusively by **YouTube Music**, featuring `$` prefix commands, synced `/` slash commands, a three-row interactive Discord deck, a shared SQLite-backed playback & Autoplay engine, an obsidian/lavender editorial web dashboard, and single-active-host Windows deployment.

---

## Architecture & Workspace

- `apps/dashboard` — React 19 + Vite 8 + Tailwind CSS v4 editorial dashboard (`http://localhost:3000`)
- `apps/api` — Fastify 5 HTTP + WebSocket backend, Node 24 `node:sqlite` + migrations, auth, host lock, and authenticated bot bridge (`http://127.0.0.1:3001`)
- `apps/bot` — Discord.js v14 + `lavalink-client` v4 bot runtime with `$` prefix commands, slash commands, branded embeds/artwork, 11 interactive controls, and YouTube Music Autoplay
- `packages/shared` — Zod v4 schemas, configuration validation, bridge & WebSocket events, formatters
- `packages/music-core` — Shared `PlaybackManager` (with anti-repeat Autoplay), `PermissionEvaluator`, `HostLockManager`
- `packages/providers` — YouTube Music provider registry via Lavalink v4
- `assets` — Original brand artwork (`sonora-banner.png` and `sonora-avatar.png`)
- `infrastructure/lavalink` — Lavalink v4 (`4.3.0`) + `youtube-plugin:1.18.2` configuration and setup guide
- `scripts` — Windows PowerShell operational scripts (`setup.ps1`, `dev.ps1`, `build.ps1`, `test.ps1`, `start.ps1`, `stop.ps1`, `lavalink.ps1`)
- `docs` — [ARCHITECTURE.md](docs/ARCHITECTURE.md), [BUILD_PLAN.md](docs/BUILD_PLAN.md), [TECHNICAL_DECISIONS.md](docs/TECHNICAL_DECISIONS.md)

---

## Prerequisites & Free Local Hosting

SONORA runs **100% free** on your Windows PC—no paid APIs, no hosting fees, and no paid music subscriptions required. Because SONORA runs locally on your hardware, **your host Windows PC must remain powered on, awake, and connected to the internet while music is playing**.

- **Node.js 24+** (`v24.19.0` verified)
- **pnpm 10+** (`12.29.0` via Corepack)
- **Java 17+** (`25.0.1 LTS` verified — required for Lavalink v4)
- **Lavalink v4** (`Lavalink.jar` verified per [infrastructure/lavalink/README.md](infrastructure/lavalink/README.md))

---

## Discord Developer Portal & Brand Artwork Setup

1. Enable **Message Content Intent** under `Bot -> Privileged Gateway Intents` so SONORA receives `$` prefix commands (`$p`, `$pause`, etc.).
2. Confirm bot invite URL includes both **`bot`** and **`applications.commands`** scopes with voice/message permissions.
3. Optional profile & banner customization:
   - Upload `assets/sonora-avatar.png` in Discord Developer Portal -> `General Information` / `Bot` icon & avatar.
   - SONORA automatically attaches `assets/sonora-banner.png` to Discord embeds locally, or you can point `SONORA_BANNER_URL=` in `.env` to a hosted HTTPS image URL.

---

## Quick Start (Windows PowerShell)

1. **First-time setup** (creates `.env` from `.env.example`, installs dependencies, builds all workspace packages):
   ```powershell
   .\scripts\setup.ps1
   ```
2. **Configure `.env`** (never commit `.env`):
   - Set `DASHBOARD_PASSCODE` and `DASHBOARD_SESSION_SECRET` (32+ random characters in production).
   - Configure Discord credentials and allowlists (`DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_OWNER_IDS`, `ALLOWED_USER_IDS`, `ALLOWED_GUILD_IDS`, `COMMAND_PREFIX=$`).
   - Set `LAVALINK_PASSWORD` matching `infrastructure/lavalink/application.yml`.
3. **Start Lavalink v4 with YouTube Music plugin**:
   ```powershell
   .\scripts\lavalink.ps1
   ```
   Wait until Lavalink logs `Lavalink is ready to accept connections.` on port `2333`.
4. **Start SONORA** (API + Dashboard + Discord Bot):
   ```powershell
   .\scripts\dev.ps1
   ```
   Open `http://localhost:3000` and unlock with `DASHBOARD_PASSCODE`.

---

## Discord Commands (`$` Prefix & Slash Parity)

Users never select a source—all searches resolve automatically on **YouTube Music**:

- `$join` — Join your voice channel without playing music
- `$p <song name>` / `$play <song name>` — Search YouTube Music, pick best match, join voice, play/queue immediately
- `$leave` (`$disconnect`) — Leave the current voice channel
- `$pause` / `$resume` — Pause or resume active playback
- `$skip` / `$previous` — Skip to next track or return to previous history track
- `$stop` — Stop music and clear the queue while staying connected in voice
- `$queue [page]` — Display paginated queue with Previous/Refresh/Next controls
- `$nowplaying` — Display detailed Now Playing card with interactive 11-button controls
- `$volume <0-150>` — Adjust playback volume (`0%–150%`)
- `$shuffle` — Toggle queue shuffle
- `$loop` — Cycle `Off` -> `Queue` -> `Track`
- `$autoplay` — Toggle YouTube Music Autoplay radio when the queue finishes
- `$remove <position>` — Remove a queued track by its 1-based number
- `$clear` — Clear upcoming queued tracks
- `$help` — Branded SONORA command guide
- `$ping` — Discord gateway latency, API bridge status, and Lavalink node health

Slash commands (`/play`, `/pause`, `/resume`, `/skip`, `/previous`, `/stop`, `/queue`, `/volume`, `/shuffle`, `/loop`, `/autoplay`, `/remove`, `/clear`, `/nowplaying`, `/disconnect`, `/ping`, `/status`, `/help`) share the same engine and permissions.

---

## Operational Scripts

| Script | Purpose |
| :--- | :--- |
| `.\scripts\setup.ps1` | Checks prerequisites, creates `.env` if missing, installs dependencies, builds workspace |
| `.\scripts\lavalink.ps1` | Verifies Java 17+, `Lavalink.jar`, and `application.yml`, then starts Lavalink v4 |
| `.\scripts\dev.ps1` | Builds internal packages and starts API, Dashboard, and Discord Bot |
| `.\scripts\build.ps1` | Runs workspace TypeScript type checks and production builds |
| `.\scripts\test.ps1` | Runs the Vitest unit and integration test suite |
| `.\scripts\start.ps1` | Starts compiled API and Bot in background and verifies `/api/health` |
| `.\scripts\stop.ps1` | Gracefully stops background Bot and API processes and releases the host lease |

---

## Security & Handover

- Never commit `.env` or expose tokens in logs or responses.
- Owner, approved-user, guild allowlist, DJ role, and active voice-channel checks guard both `$` commands, slash commands, and interactive buttons.
- Move hosting safely to a friend's PC via Dashboard **Settings -> Release Host Lease for Handover** or `.\scripts\stop.ps1` before starting on the secondary host.
