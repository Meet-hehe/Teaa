# Teaa~ Live Discord Testing Guide

Use this checklist to verify Teaa~ in a live Discord server after restarting the API, Bot, and Dashboard.

## Required Bot Permissions
- **Manage Channels** (Tickets, Join-to-Create, Confessions, Suggestions, Server Logs)
- **Move Members** (Join-to-Create automatic room movement)
- **Manage Roles** (Role Panels & optional Ticket Staff role)
- **Send Messages**, **Embed Links**, **Read Message History**

## Setup Commands & Expected Behavior

| Feature | Command | Auto-Created Resources | Expected Result |
| :--- | :--- | :--- | :--- |
| **Tickets** | `$ticket setup` | `Tickets` category, `#support-tickets`, `#ticket-logs` (private), optional `Ticket Staff` role | Publishes interactive ticket panel with category select menu |
| **Join-to-Create** | `$j2c setup <#voiceChannel>` | `Voice Rooms` category, `Create Room` voice lobby | Joining lobby creates a personal room, moves user in, and deletes when empty |
| **Confessions** | `$confess setup <#channel>` | `#confessions` (read-only for `@everyone`) | Owner-only identity protection enabled; non-owners get `403` on identity review |
| **Suggestions** | `$suggest setup <#channel>` | `#suggestions` | `$suggest <idea>` posts embed with Upvote/Downvote buttons |
| **Server Logs** | `$logs setup <#channel>` | `#teaa-logs` (private) | Logs enabled across 21 configurable event categories |
| **Voice Pranks** | `$vc prank join` | None | Opts member in/out of consent-based voice pranks; `$vc prank stop` halts immediately |
| **GIF Reactions** | `$hug @user`, `$slap @user`, `$dance`, `$kill @user` | None | Sends animated GIF embed (uses `TENOR_API_KEY` if set, otherwise curated fallback GIFs) |
| **Help Center** | `$help`, `$help voice`, `$help fun` | None | Interactive category navigation, search, and pagination |
