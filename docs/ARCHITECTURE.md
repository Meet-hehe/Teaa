# SONORA — System Architecture

> *Where Your Community Comes Alive.* — Private Discord music ecosystem with a shared playback engine, real-time editorial web dashboard, and single-active-host portable deployment on Windows.

---

## 1. Architectural Principles

1. **Single Source of Truth**: One centralized playback service (`@sonora/music-core` hosted inside `apps/api`) owns the queue, current track, playback position, volume, repeat mode, autoplay state, connected guild/voice state, and error state. Neither the Discord bot nor the web dashboard runs an independent player.
2. **Modular Monorepo**: Clean separation between shared schemas (`@sonora/shared`), playback/permissions/locking (`@sonora/music-core`), music source adapters (`@sonora/providers`), HTTP/WebSocket backend (`apps/api`), Discord client (`apps/bot`), and React UI (`apps/dashboard`).
3. **Private by Default**: Owner identity, user allowlist, server allowlist, optional DJ role, authenticated dashboard sessions, CSRF origin validation, rate limiting, and audit logs.
4. **Honest Availability**: Providers and audio backends never report as operational unless configured and verified. Unavailable features surface actionable diagnostics instead of failing silently or faking state.
5. **Single-Active-Host Exclusivity**: A SQLite host lease (`host_leases`) enforces one active runtime instance per database and prevents two PCs from operating the same Discord bot token concurrently.

---

## 2. Monorepo Topology

```text
SONORA/
├── apps/
│   ├── api/                 # Fastify HTTP + WebSocket API, SQLite persistence, auth, host lock
│   ├── bot/                 # Discord.js slash commands, voice & Lavalink bridge (Milestone 2+)
│   └── dashboard/           # React + Vite + Tailwind CSS v4 editorial web interface
├── packages/
│   ├── shared/              # Zod v4 schemas, domain types, WebSocket protocol, formatters
│   ├── music-core/          # PlaybackManager, QueueEngine, PermissionEvaluator, HostLockManager
│   └── providers/           # Provider adapter interface, registry, LocalAudio, DirectStream, stubs
├── infrastructure/
│   └── lavalink/            # Lavalink configuration template & setup documentation
├── scripts/                 # Windows PowerShell operational scripts (setup, dev, build, test, start, stop)
├── docs/                    # Architecture, build plan, technical decisions
├── data/                    # Local SQLite database (gitignored except .gitkeep)
├── backups/                 # Timestamped SQLite hot backups (gitignored)
└── logs/                    # Structured runtime logs (gitignored)
```

---

## 3. Data Flow & Synchronization

```text
  [Discord Slash Commands & Buttons]         [Web Dashboard (React + Vite)]
                 │                                       │
                 │ HTTP / Internal Bridge                │ REST (Cookie Auth) + WebSocket (/ws)
                 ▼                                       ▼
        ┌─────────────────────────────────────────────────────────┐
        │                  apps/api (Fastify 5)                   │
        │  ┌───────────────────┐       ┌───────────────────────┐  │
        │  │  Auth / Security  │       │  WebSocket Broadcaster│  │
        │  └─────────┬─────────┘       └───────────▲───────────┘  │
        │            ▼                             │              │
        │  ┌───────────────────────────────────────┴───────────┐  │
        │  │      @sonora/music-core (PlaybackManager)         │  │
        │  │  • Per-guild session & queue state                │  │
        │  │  • PermissionEvaluator & HostLockManager          │  │
        │  └─────────┬─────────────────────────────┬───────────┘  │
        │            ▼                             ▼              │
        │  ┌───────────────────┐       ┌───────────────────────┐  │
        │  │ @sonora/providers │       │ SQLite (node:sqlite)  │  │
        │  └───────────────────┘       │ WAL + Migrations      │  │
        └────────────┬─────────────────┴───────────────────────┘
                     │ (Milestone 2)
                     ▼
        ┌─────────────────────────┐
        │ Lavalink Server (Java)  │ ──► Discord Voice Gateway
        └─────────────────────────┘
```

---

## 4. Persistence Schema (SQLite)

Managed via ordered SQL migrations in `apps/api/src/db/migrations/` with `WAL` journal mode, `foreign_keys = ON`, and `busy_timeout = 5000`:

- `schema_migrations` — Applied migration tracking
- `users` & `approved_users` — Owner & allowlisted Discord/dashboard users
- `servers` & `server_settings` — Connected guilds, default volume, idle timeout, 24/7 mode, autoplay, DJ role
- `playlists` & `playlist_tracks` — Personal and server-shared playlists
- `favourites` — User-starred tracks
- `listening_history` & `activity_events` — Real playback history and telemetry for analytics
- `playback_sessions` & `queue_snapshots` — Persisted playback state and queue recovery snapshots
- `host_leases` — Single-active-host lock, heartbeat timestamp, and handover metadata
- `dashboard_sessions` & `audit_logs` — Authenticated dashboard sessions and security audit trail

---

## 5. Security Model

- **Secrets Isolation**: All tokens and secrets live strictly in `.env` (never committed, never returned in API payloads, never logged).
- **Dashboard Authentication**: Passcode/session authentication (and optional Discord OAuth2 when configured) issuing HMAC-signed `HttpOnly`, `SameSite=Lax` cookies backed by hashed session records in SQLite.
- **CSRF & Origin Guard**: Mutating requests (`POST`, `PUT`, `PATCH`, `DELETE`) verify `Origin`/`Referer` against `DASHBOARD_ORIGIN` when cookie-authenticated.
- **Authorization**: Every playback, queue, and admin action runs through `PermissionEvaluator` checking `OWNER` -> `APPROVED_USER` -> `DJ_ROLE` -> `SERVER_ALLOWLIST`.
- **Input & Network Hygiene**: All payloads validated with Zod v4; local audio paths confined to `LOCAL_AUDIO_DIR` to block path traversal; direct streams validated against safe `http:`/`https:` URLs and private-network SSRF rules.

---

## 6. Hosting & Handover Model

- **Reality Check**: Discord bots cannot run when the host PC is asleep, powered off, or offline.
- **Single-Host Guarantee**: On startup, `apps/api` acquires an exclusive lease in `host_leases` for its `HOST_ID` with a periodic heartbeat. If another host holds an unexpired lease, startup refuses to launch the Discord bot token.
- **Controlled Handover**:
  1. Primary host triggers `POST /api/host/handover` (or `scripts/stop.ps1`), releasing the lease and creating a fresh SQLite backup.
  2. Synchronize `data/` (or restore the latest backup) and `.env` securely to the secondary Windows PC.
  3. Secondary host runs `scripts/start.ps1` and acquires the lease cleanly.
- **Crash Recovery**: If the primary PC powers off unexpectedly, the lease expires after `HOST_LEASE_TTL_SECONDS` (default 45s), allowing an operator on the secondary PC to explicitly take over once the database snapshot is in place.
