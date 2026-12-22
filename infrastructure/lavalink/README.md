# Lavalink v4 Setup Guide (Windows 11)

SONORA uses **Lavalink v4** (`4.3.0` verified) with **`dev.lavalink.youtube:youtube-plugin:7e11ffa8e378047f92cf6f61306be769d3bddb80`** (`snapshot: true`) as its dedicated Discord voice audio server, driven by `lavalink-client@2.11.2` inside `apps/bot`.

> **Security & Verification Policy:** SONORA never auto-downloads unverified Lavalink server binaries. Download `Lavalink.jar` manually from the official release page and verify its SHA-256 checksum before running.

---

## 1. Check Java Compatibility

Lavalink v4 requires **Java 17 or newer** (`Java 25.0.1 LTS` verified on this host):

```powershell
java -version
```

---

## 2. Configure `application.yml` for YouTube Music Only

1. Copy the template if needed:
   ```powershell
   Copy-Item .\infrastructure\lavalink\application.yml.example .\infrastructure\lavalink\application.yml
   ```
2. Set `lavalink.server.password` in `infrastructure/lavalink/application.yml` to match `LAVALINK_PASSWORD` in `.env`.
3. Keep `lavalink.server.sources.youtube: false` and enable the official `dev.lavalink.youtube:youtube-plugin:1.18.2` plugin:
   - Clients: `MUSIC` (for `ytmsearch:`), `ANDROID_VR`, `ANDROID_MUSIC`, `WEB`, `WEBEMBEDDED`, `TVHTML5_SIMPLY`
   - Quality settings: `opusEncodingQuality: 10`, `resamplingQuality: HIGH`, `bufferDurationMs: 400`, `frameBufferDurationMs: 5000`

---

## 3. Audio Quality & Provider Notes

- **YouTube Music (`youtube-plugin:1.18.2`)** is SONORA's sole music source.
- Free public YouTube Music streams use **compressed lossy Opus (`itag 251`, typically ~128–160 kbps VBR)** or **AAC**; SONORA never claims lossless playback beyond what YouTube Music and Discord voice deliver.
- Lavalink passes Opus audio efficiently when volume is `100%` without filters and uses `opusEncodingQuality: 10` / `resamplingQuality: HIGH` whenever transcoding or volume scaling is active.
- **Account / Bot Verification**: Some host IPs can encounter YouTube "Sign in to confirm you're not a bot" or age/region restrictions. If that happens, uncomment `plugins.youtube.oauth` (using a dedicated burner account, never your primary account) or `plugins.youtube.pot` per the official [`lavalink-devs/youtube-source`](https://github.com/lavalink-devs/youtube-source) documentation. Do not bypass DRM or provider restrictions.

---

## 4. Start Lavalink on Windows

From the repository root:

```powershell
.\scripts\lavalink.ps1
```

Wait until Lavalink logs `Lavalink is ready to accept connections.` on port `2333`, then start SONORA (`.\scripts\dev.ps1`).
