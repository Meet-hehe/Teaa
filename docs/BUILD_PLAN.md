# SONORA — Build Plan

## Milestone 1 — Foundation (Completed)
- [x] Inspect workspace, existing files, and host runtimes (Node 24.19.0, npm 11.17.0, pnpm 12.29.0, Java 25.0.1 LTS, Git 2.45.1).
- [x] Document architecture (`docs/ARCHITECTURE.md`), technical decisions (`docs/TECHNICAL_DECISIONS.md`), and build plan (`docs/BUILD_PLAN.md`).
- [x] Initialize `pnpm` workspace monorepo (`package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`).
- [x] Implement `@sonora/shared` (Zod v4 schemas, domain types, WebSocket events, formatters).
- [x] Implement `@sonora/providers` (provider registry, `LocalAudioProvider`, `DirectStreamProvider`, and explicit unavailable adapters for YouTube/SoundCloud/Bandcamp/Spotify metadata).
- [x] Implement `@sonora/music-core` (`PlaybackManager`, queue engine, `PermissionEvaluator`, `HostLockManager`).
- [x] Implement `apps/api` (Fastify 5, WebSocket `/ws`, `node:sqlite` + migrations, auth/CSRF/rate-limit, health/overview/playback/queue/library/discover/servers/analytics/host/backup routes).
- [x] Implement `apps/dashboard` editorial React + Vite + Tailwind v4 UI connected to real API + WebSocket state across all 10 destinations.
- [x] Create Windows PowerShell scripts (`setup.ps1`, `dev.ps1`, `build.ps1`, `test.ps1`, `start.ps1`, `stop.ps1`).

## Milestone 2 — Real Discord Music Engine (Code & Mocked/Bridge Tests Complete; Live Discord Voice Pending Host Credentials & Lavalink.jar)
- [x] Implement authenticated `/internal/bot-bridge` WebSocket hub in `apps/api` with single-bot-instance exclusivity and bidirectional sync to `PlaybackManager` + Dashboard `/ws`.
- [x] Implement `Discord.js` (`14.28.1`) + `lavalink-client` (`2.11.2`) runtime in `apps/bot` (`SonoraBotRuntime`, `ApiBridgeClient`, `lavalink-mapper`).
- [x] Implement and register real slash commands: `/play`, `/pause`, `/resume`, `/skip`, `/stop`, `/queue`, `/volume`, `/nowplaying`, `/disconnect`, `/status`, `/help`.
- [x] Enforce owner, approved-user, guild allowlist, and DJ role permissions across slash commands and Now Playing buttons.
- [x] Connect `LavalinkProviderAdapter` for SoundCloud & Bandcamp alongside `DirectStreamProvider` and `LocalAudioProvider`, with honest unavailability reporting when Lavalink is offline.
- [x] Add Windows Lavalink v4 setup guide (`infrastructure/lavalink/README.md`) and launcher (`scripts/lavalink.ps1`) with Java 17+ compatibility checks.
- [x] Add unit and integration tests for command schemas, query classification, Lavalink playback lifecycle hooks, provider availability, and Bot <-> API <-> Dashboard WebSocket synchronization.
- [ ] **Manual Verification Pending User Credentials**: Populate `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `LAVALINK_PASSWORD`, download verified `Lavalink.jar`, and run live Discord voice playback test in a real voice channel.

## Milestone 3 — Shared Dashboard & Live Voice Sync (Next)
- Verify bidirectional real-time sync against live Discord voice playback: progress bar scrubbing, drag-and-drop queue reordering, and audio filters where supported by Lavalink.
- Expand slash command coverage (`/previous`, `/seek`, `/replay`, `/remove`, `/move`, `/jump`, `/shuffle`, `/clear`, `/playnext`).

## Milestone 4 — Library, Discovery & Permitted Providers
- Implement Spotify metadata resolution -> cross-provider track matching (no DRM bypass).
- Add `/search`, `/radio`, `/recommend`, `/lyrics`, `/playlist *`, `/favourite`, `/history`, `/profile`, and playlist import/export (JSON/M3U).

## Milestone 5 — Production Readiness & Portable Host Handover
- Discord OAuth2 dashboard login option alongside local passcode auth.
- Automated backup/restore PowerShell scripts and friend-PC onboarding verification.
- Full end-to-end verification checklist, security audit, and soak test.
