# SONORA — Technical Decisions

## TD-001: Node.js 24 Built-in `node:sqlite` vs `better-sqlite3`
- **Decision**: Use Node.js 24's built-in `node:sqlite` (`DatabaseSync` and `backup()`).
- **Rationale**: Verified on this host (`Node v24.19.0`) that `node:sqlite` executes synchronously without experimental warnings and includes native online `backup()`. It eliminates `node-gyp` / Visual Studio C++ Build Tools requirements on Windows—crucial for beginner-friendly deployment on both the owner's laptop and a friend's Windows PC.

## TD-002: Fastify 5 + `@fastify/websocket` for `apps/api`
- **Decision**: Use Fastify 5 (`5.12.x`) with `@fastify/websocket`, `@fastify/cookie`, `@fastify/cors`, and `@fastify/rate-limit`.
- **Rationale**: Active maintenance, native TypeScript types, schema-friendly lifecycle, built-in Pino logger integration, and clean WebSocket support on the same HTTP server port.

## TD-003: `lavalink-client` over `shoukaku` (for Milestone 2)
- **Decision**: Standardize on `lavalink-client` (`2.11.x`) alongside `discord.js` (`14.28.x`).
- **Rationale**: `lavalink-client` is actively maintained (updated Nov 2026), ships first-class TypeScript types, supports Lavalink v4 plugins/filters, and integrates cleanly with a centralized queue manager.

## TD-004: React 19 + Vite 8 + Tailwind CSS v4
- **Decision**: Use React 19, Vite 8, `@tailwindcss/vite` 4.3.x, and `lucide-react`.
- **Rationale**: CSS-first `@theme` tokens map directly to SONORA's Obsidian (`#0B0B0E`) and Lavender (`#B9A1D6`) palette with zero config bloat and fast HMR.

## TD-005: Zod v4 for Shared Validation
- **Decision**: Use `zod` (`4.6.x`) in `@sonora/shared` as the single schema layer shared across `apps/api`, `apps/bot`, and `apps/dashboard`.
- **Rationale**: Prevents API/WebSocket contract drift and centralizes environment config validation.

## TD-006: Single-Host Lease Model
- **Decision**: Enforce exclusivity via a `host_leases` table in SQLite with heartbeats and explicit handover rather than pretending a local SQLite instance can coordinate across two disconnected PCs automatically.
- **Rationale**: Two PCs without a shared remote lock service cannot magically detect each other if offline; when sharing the database state (or using a synced/shared path), the lease strictly prevents simultaneous bot launches and documents the exact manual/scripted handover flow.
