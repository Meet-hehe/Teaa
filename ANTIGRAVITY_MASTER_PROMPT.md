# SONORA — MASTER ANTIGRAVITY BUILD DIRECTIVE

You are the lead product designer, senior full-stack engineer, software architect, Discord bot developer and QA engineer responsible for building SONORA.

Do not produce a generic starter template.
Do not build a static dashboard.
Do not stop after writing an architecture document.
Build a real, functional, polished product.

============================================================
01. PRODUCT IDENTITY
============================================================

Product: SONORA
Tagline: Beyond the ordinary.
Category: Private Discord music ecosystem.
Owner: Private individual.
Primary environment: Windows 11.
Development environment: Antigravity.
Runtime: Node.js 24.

SONORA is a sophisticated private music ecosystem with:

- A highly capable Discord music bot.
- A beautiful independent web dashboard.
- A shared music playback engine.
- Real-time synchronization between Discord and dashboard.
- Multiple modular, legally supported music providers.
- Playlists, listening history and favourites.
- Private user permissions and server configuration.
- Portable hosting between the owner's laptop and a friend's PC.
- Reliable recovery, monitoring and persistent storage.

The product must feel like a premium standalone music platform, not a Discord bot control panel.

============================================================
02. DESIGN LANGUAGE — NON-NEGOTIABLE
============================================================

Create a distinctive, sophisticated visual identity.

Art direction:
- Cinematic.
- Minimal.
- Editorial.
- Premium.
- Atmospheric.
- Confident.
- Beautifully restrained.

Palette:
- Background: #0B0B0E
- Primary surface: #121218
- Secondary surface: #191920
- Elevated surface: #22222B
- Primary text: #F2F0F4
- Secondary text: #9895A0
- Accent: #B9A1D6
- Accent hover: #CDB8E8
- Borders: subtle translucent neutral tones.

Typography:
- Use a distinctive editorial display typeface.
- Use a highly readable modern sans-serif for interfaces.
- Carefully manage font weight, letter spacing and line height.

Visual requirements:
- Large, beautifully presented album artwork.
- Elegant player controls.
- Carefully composed grids.
- Rich but restrained depth.
- Custom empty states.
- Beautiful loading skeletons.
- Thoughtful hover states.
- Consistent iconography.
- Responsive layouts.
- Subtle motion with reduced-motion support.

Avoid:
- Generic SaaS dashboard layouts.
- Excessive gradients.
- Excessive glassmorphism.
- Neon overload.
- Giant unnecessary headings.
- Emoji as interface icons.
- Random decorative elements.
- Fake statistics.
- Non-functional buttons.

The interface should feel designed by a top-tier product design studio.

============================================================
03. EXPERIENCE AND APPLICATION STRUCTURE
============================================================

Build a complete application with these main destinations:

A. HOME / OVERVIEW
- Personalized greeting.
- Bot connection status.
- Current active Discord server.
- Current playback session.
- Recently played music.
- Listening statistics based on actual stored events.
- Quick actions.
- Audio engine health.
- Recent activity.

B. NOW PLAYING
- Large album cover.
- Song and artist information.
- Source identification.
- Requester information.
- Playback progress.
- Seek control.
- Play/pause.
- Previous/next.
- Volume.
- Shuffle.
- Repeat modes.
- Audio filters where supported.
- Add/remove favourite.
- Responsive mini-player.

C. DISCOVER
- Unified music search.
- Source selector.
- Search suggestions.
- Track results.
- Album artwork.
- Artist information.
- Duration.
- Source-specific availability.
- Add to queue.
- Play next.
- Playlist import where permitted.

D. QUEUE
- Full queue management.
- Drag-and-drop reordering.
- Remove tracks.
- Move tracks.
- Play next.
- Jump to selected track.
- Shuffle.
- Clear queue.
- Requester identity.
- Queue history.
- Estimated remaining duration.
- Persistent queue recovery.

E. LIBRARY
- Favourite tracks.
- Personal playlists.
- Shared server playlists.
- Listening history.
- Recently played.
- Playlist editing.
- Import/export supported formats.

F. LISTENING ROOMS
- Shared listening sessions within a Discord server.
- Current listeners.
- Session status.
- Room permissions.
- DJ controls.
- Shared queue.
- Clearly handle Discord voice channel membership.

G. SERVERS
- Connected Discord servers.
- Bot presence.
- Voice channel.
- Server-specific settings.
- Permissions.
- Default volume.
- Autoplay settings.
- Idle timeout.
- DJ role.

H. AUTOMATIONS
- Autoplay.
- 24/7 voice connection.
- Idle disconnect.
- Automatic reconnection.
- Queue recovery.
- Scheduled local library playback where configured.

I. ANALYTICS
- Actual listening time.
- Most played tracks.
- Most played artists.
- Listening history.
- Server activity.
- Date filters.
- Never fabricate analytics.

J. SETTINGS
- Account.
- Theme.
- Audio.
- Discord integration.
- Provider configuration.
- User permissions.
- Security.
- Data management.
- Backup and restore.
- Host information.

============================================================
04. DISCORD BOT — COMMAND EXPERIENCE
============================================================

The Discord bot must feel like a polished companion to the web application.

Implement slash commands with clear descriptions, validation, autocomplete and helpful errors.

PLAYBACK:
- /play
- /pause
- /resume
- /skip
- /previous
- /stop
- /seek
- /volume
- /nowplaying
- /replay
- /disconnect

QUEUE:
- /queue
- /remove
- /move
- /jump
- /shuffle
- /clear
- /playnext

DISCOVERY:
- /search
- /radio
- /recommend
- /lyrics

PLAYLISTS:
- /playlist create
- /playlist save
- /playlist load
- /playlist delete
- /playlist view

PERSONAL:
- /favourite
- /history
- /profile

SERVER:
- /247
- /autoplay
- /settings
- /dj
- /help
- /status

Where appropriate, use rich Discord embeds, buttons and select menus.

Create a polished now-playing Discord embed with:
- Album artwork.
- Track title.
- Artist.
- Duration.
- Requester.
- Playback state.
- Queue information.
- Interactive controls.

Prevent unauthorized button interactions.

============================================================
05. AUDIO ENGINE AND MUSIC PROVIDERS
============================================================

Use Lavalink as the primary audio engine, with a compatible maintained Node.js client.

Design a provider adapter architecture.

Potential integrations:
- SoundCloud.
- YouTube through a compatible and permitted integration.
- Bandcamp where supported.
- Direct HTTP audio streams.
- Local audio files.
- Spotify metadata and track matching.

IMPORTANT:
Spotify must not be treated as a direct audio streaming source.
Do not scrape DRM-protected streams or bypass provider restrictions.
YouTube integration must comply with applicable provider terms.
Verify each provider's current support and plugin compatibility before implementation.

Requirements:
- Unified search result format.
- Provider-specific adapters.
- Track metadata normalization.
- Artwork resolution.
- Source attribution.
- Playlist support where permitted.
- Search failure recovery.
- Unsupported source messages.
- Track loading states.
- Retry handling.
- Connection recovery.

Never show a provider as operational unless its integration has been tested.

============================================================
06. PLAYBACK ARCHITECTURE
============================================================

Build a centralized playback manager.

Requirements:
- One independent session per Discord guild.
- Shared state between Discord commands and dashboard.
- Queue persistence.
- Requester metadata.
- Track transition events.
- Repeat-one and repeat-all.
- Shuffle.
- Autoplay.
- Configurable idle disconnect.
- Configurable 24/7 voice connection.
- Reconnection handling.
- Lavalink health monitoring.
- Graceful error recovery.

Never create a second independent player for the dashboard.

All playback commands must pass through the same backend service.

Use WebSockets to broadcast genuine state changes.

Do not simulate playback progress or fake a connected voice session.

============================================================
07. TECHNICAL ARCHITECTURE
============================================================

Use a maintainable monorepo.

Recommended structure:

apps/
  dashboard/
  api/
  bot/

packages/
  shared/
  music-core/
  providers/

infrastructure/
  lavalink/

scripts/
docs/

Recommended stack:
- Node.js 24.
- TypeScript.
- Discord.js.
- React.
- Vite.
- Tailwind CSS.
- A suitable accessible component system.
- Lavalink.
- A maintained Lavalink Node.js client.
- SQLite with appropriate migrations.
- WebSockets.
- Zod for validation.
- Vitest for tests.

Choose compatible, actively maintained dependencies.
Verify APIs and package versions rather than inventing methods.

Separate frontend, backend, bot, audio engine and provider logic.

Use shared types and schemas.

============================================================
08. DATA AND PERSISTENCE
============================================================

Design a proper database schema for:
- Users.
- Approved users.
- Discord servers.
- Server settings.
- Playlists.
- Playlist tracks.
- Favourites.
- Listening history.
- Playback sessions.
- Queue snapshots.
- Activity events.
- Host configuration.

Use database migrations.
Enable appropriate SQLite durability settings.
Handle backups and restore.
Do not store credentials in the database as plaintext.

Persist enough state to recover safely after a restart.

============================================================
09. SECURITY AND PRIVACY
============================================================

This is a private application.

Implement:
- Owner identification.
- Approved user allowlist.
- Optional DJ role.
- Per-server permissions.
- Secure dashboard authentication.
- Secure session cookies.
- Password hashing if local credentials are used.
- CSRF protection where appropriate.
- Request validation.
- Rate limiting.
- Secure secret handling.
- Protected administrative endpoints.
- Audit logs for sensitive changes.

Do not expose the dashboard publicly by default.

Never commit .env files.
Never expose Discord tokens in frontend code or logs.

============================================================
10. PORTABLE 24/7 HOSTING
============================================================

Primary deployment: Windows laptop.
Secondary deployment: trusted friend's Windows PC.

Build:
- One-command development startup.
- One-command production startup.
- Windows PowerShell startup scripts.
- Optional Docker Compose deployment.
- Lavalink setup.
- Environment configuration.
- Persistent data directory.
- Health checks.
- Automatic restart.
- Graceful shutdown.
- Backup and restore scripts.
- Host transfer guide.

Implement a single-active-host safeguard.

Two computers must never simultaneously control the same Discord bot token and playback state.

Explain that a powered-off or sleeping computer cannot host the bot.

The friend-PC deployment must use the same version and compatible configuration.

Do not transmit secrets through insecure methods.

============================================================
11. USER EXPERIENCE DETAILS
============================================================

Build exceptional interaction details:
- Persistent mini-player.
- Real-time queue updates.
- Toast notifications.
- Search keyboard shortcuts.
- Context menus.
- Loading skeletons.
- Confirmation for destructive actions.
- Empty states with useful actions.
- Error messages that explain how to recover.
- Smooth navigation.
- Mobile-friendly player controls.
- Accessible focus indicators.
- Reduced motion setting.

Every interactive control must actually work.

Do not leave placeholder buttons.

============================================================
12. QUALITY AND TESTING
============================================================

Write tests for:
- Permission checks.
- Queue ordering.
- Track transitions.
- Playback state changes.
- Playlist persistence.
- Host locking.
- Provider failures.
- API validation.
- Authentication.

Add structured logging.
Add health endpoints.
Add useful diagnostic information.
Handle uncaught errors safely.

Run:
- TypeScript checks.
- Linting.
- Unit tests.
- Production builds.
- Integration tests where possible.

Do not claim a feature works until verified.

============================================================
13. IMPLEMENTATION WORKFLOW
============================================================

You have permission to implement this project inside the current workspace.

Do not stop after producing a plan.

PHASE 1:
- Inspect workspace and environment.
- Check installed Node.js and npm.
- Confirm available Java version.
- Verify available tools.
- Produce architecture and implementation checklist.
- Create the monorepo.
- Configure dependencies.
- Establish the design system.

PHASE 2:
- Implement backend.
- Configure database.
- Implement Discord bot.
- Configure Lavalink.
- Establish shared playback service.
- Connect and test one permitted audio provider.

PHASE 3:
- Implement the complete premium dashboard.
- Connect real APIs.
- Add WebSocket updates.
- Implement player and queue.

PHASE 4:
- Add library, playlists, history, discovery, permissions and advanced controls.

PHASE 5:
- Add hosting scripts, backups, recovery, security and documentation.

After each phase:
1. Run relevant tests.
2. Fix failures.
3. Verify functionality.
4. Update documentation.
5. Record completed and remaining tasks.

If an external credential is missing, implement the integration safely and clearly identify the exact setup needed. Never invent credentials.

If a provider is unavailable, do not pretend it works.

Do not overwrite working code unnecessarily.
Do not make unrelated changes.
Do not use placeholder content to disguise missing functionality.

============================================================
14. FIRST EXECUTION
============================================================

Start now.

First inspect the actual workspace.

Then create:
- PROJECT_ARCHITECTURE.md
- IMPLEMENTATION_ROADMAP.md
- docs/TECHNICAL_DECISIONS.md
- A proper monorepo structure.

Immediately continue with the first implementation milestone after the architecture is established.

Your objective is to deliver a beautiful, reliable, private music ecosystem called SONORA.

It should look exceptional, work exceptionally and be maintainable by a beginner operating it on Windows.

BUILD THE PRODUCT. DO NOT JUST DESCRIBE IT.
