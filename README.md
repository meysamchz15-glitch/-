Build **Soheil Viral Clipper Studio (`استودیو کلیپر وایرال سهیل اقتصادی`)** from scratch in this repository, following `.github/copilot-instructions.md`. Do NOT skip files, leave placeholders, or return mock data for real pipelines.

Implement in phases and verify each phase compiles before moving on:

### Phase 1 — Scaffold, Config & Shared Types
- Setup `package.json` scripts: `dev: "tsx server.ts"`, `build: "vite build"`, `start: "NODE_ENV=production tsx server.ts"`, `lint: "tsc --noEmit"`.
- Configure `index.html` (`lang="fa" dir="rtl" class="dark"`, `Vazirmatn` + `IBM Plex Mono`, Persian `<title>`/meta/OpenGraph, `theme-color: #0B0D12`).
- Configure `vite.config.ts` with `@tailwindcss/vite` and `vite-plugin-pwa` (`devOptions: { enabled: false }`, RTL Persian manifest, `share_target` at `POST /share-receive` accepting video files, workbox `importScripts: ['/sw-share.js']`, `navigateFallbackDenylist: [/^\/api\//, /^\/share-receive$/]`).
- Create `.env.example` with empty keys: `GEMINI_API_KEY`, `YOUTUBE_API_KEY`, `PEXELS_API_KEY`, `PIXABAY_API_KEY`, `FREESOUND_API_KEY`.
- Create `src/shared/types.ts` covering episodes, candidates, 6-agent consensus reports, editor settings, subtitles, callouts, visual cues, CTA overlays, SFX cues, cover config, portfolio entries, clipped history, `MobileBridgeConfig`, `BridgeHealthCheck` (including `mode?: 'local_direct' | 'browser_tunnel' | 'server_tunnel'` and `technicalCode?: string`), studio logs, and diagnostic reports.

### Phase 2 — Pure Domain Logic & Unit Tests (`src/utils/`)
- `src/utils/clipMath.ts`:
  - `formatTimecode`, `clampClipRange` (golden 25–58s window), `evaluateBrandSafety` (strict Anti-Bad-PR veto even if viral score is high), `buildTimelineSegments` (`jumpCutSilence`: compress silences `>=0.55s` to `0.15s`, prepend `2.5s` `flashForwardHook`), `computeZoomKeyframes` (`1.00x <-> 1.10x` every ~4.5s), `detectDuplicateWindow` (`>=45%` overlap on same episode), `buildSubtitlesFromTranscript` (word-timed 3–5 word chunks).
  - YouTube Shorts Safe-Zone helpers: `computeCalloutSafeBox`, `computeVisualCueBox` (zero face overlap — place opposite `subjectFocusX`), `computeCtaOverlayBox`, `computeSpeakerCropOffsetX`.
  - 6-Agent Advisory Council (`AGENT_ROSTER`, 10+ Persian specialist skills per agent) + 7 Shared Consensus Skills (`SHARED_CONSENSUS_SKILLS`) + `evaluateMultiAgentConsensus`:
    1. `hook_hunter`, 2. `brand_police`, 3. `retention_director`, 4. `growth_strategist`, 5. `master_visual_editor`, 6. `master_audio_meme_editor`.
  - `buildEditableCoverSvg` (grouped Figma-ready SVG layers), `computeFirstHourDiagnostics`, `getIranPeakWindowInfo` (fixed `IRST UTC+03:30`, peaks `13:00–15:00` and `19:00–22:30`), `computePortfolioAnalytics`, `buildLearningPromptContextFromPortfolio`.
  - `buildYtdlnisIntentUrl` (`intent://download#Intent;scheme=ytdlnis;...` with `--download-sections`), `parseCropDetectBox`, `detectEmeraldSlateTransitionFromLogs` (`#00E572` sync flash), `computeMobileQueueSliceWindows`.
  - `normalizeAndExtractBridgeTunnelUrl` (repairs multiline wrapped Termux snippets, strips zero-width chars and `TUNNEL LINK:` noise, rejects truncated fragments like `https://tracker-ports-`), `validateBridgeTunnelUrl`, `generatePairingCode` (6 chars `[A-Z2-9]`), `deriveStandaloneAppUrls` (`ais-dev` -> `ais-pre`).
  - `isDisallowedIpAddress` & `parseSafeExternalVideoUrl`.
- `src/utils/termuxBridge.ts`:
  - `LOCAL_TERMUX_BRIDGE_URL = 'http://127.0.0.1:8787'`.
  - `extractFetchErrorDetails(err)` walking nested `err.cause` chain up to depth 5 (`DOMException` / `undici` errors).
  - `formatBridgeFetchErrorFa(err, ctx)` turning `Proxy response (502/503/504)`, `CF_1033 / HTTP 530`, `ENOTFOUND`, `ECONNRESET`, `ECONNREFUSED`, `TIMEOUT`, `TLS_ERROR` into actionable Persian messages with `technicalCode`.
  - `probeTermuxEndpointDirect(baseUrl, timeoutMs)`, `probeLocalTermuxDirect(1500)`, `fetchClipBlobFromTermuxDirect(...)`, and `describeCombinedBridgeState(...)` prioritizing `local_direct` > `server_tunnel` > `browser_tunnel` > `offline`.
- `src/utils/diagnostics.ts`, `src/utils/logStore.ts`, `src/utils/sfxPreview.ts` (Web Audio preview for `whoosh`, `boom`, `pop`, `ding`, `riser`, `boing`).
- Write comprehensive `node:test` suites in `src/utils/*.test.ts` covering all pure helpers above.

### Phase 3 — Backend (`server.ts` + `server/*`)
- `server/storage.ts`: atomic file-backed JSON DB in `.studio-data/studio-db.json`, directories for uploads/exports/work/library-cache, `resolveSafePath`.
- `server/logger.ts`: ring-buffered structured timed logs (`beginTimedServerLog`, `logStudioEvent`, `getServerLogs`, `clearServerLogs`).
- `server/ffmpegPipeline.ts`: real `ffmpeg`/`ffprobe` wrappers (`probeMedia`, `detectSilences`, `normalizeUploadedMediaToMp4`, `detectMobilePlayerCrop`, `detectSyncSlateEndSec`, `extractCompressedAudio`, `extractKeyframesForFraming`, `renderVerticalShort` with 9:16 blur/full zoom + dynamic zoom + subtitles + callouts + visual/CTA overlays + BGM ducking `-14dB` + `-14 LUFS`, `renderReelsCoverPng`, `embedCoverArtInMp4`, `generateSamplePodcastVideo`).
- `server/mediaLibrary.ts`: stock search/cache (Pexels/Pixabay/Freesound with graceful fallback to built-in studio assets) + synthesized copyright-free WAV BGM tracks (`doc_pulse`, `tension_tick`, `cinematic_rise`, `phonk_drive`).
- `server/youtubeIngest.ts`: live RSS scan for `@SoheilEghtesadi-Official` (5-min cache), URL validation/ID extraction, optional `yt-dlp` download helper.
- `server/geminiService.ts`: server-side `@google/genai` using `gemini-4-hydrogen` (deep analysis, edit director, SEO, cover layers, growth insights), `gemini-3.5-flash-lite` (fast diagnostic chat & health ping), and `gemini-3.5-transcribe` (Persian ASR). Make model IDs easy to override via env vars if needed. Sanitize chat history (user-first alternating turns, strip welcome/error bubbles).
- `server/youtubeUploadService.ts`: client-passed Bearer token YouTube channel fetch, Shorts upload/scheduling, stats sync, privacy patch.
- `server.ts` (Express 5 + Vite middleware in dev, static `dist/` in prod):
  - Implement all API routes:
    - Health/State: `GET /api/health`, `GET /api/state`
    - Termux Bridge: `GET /api/bridge/status`, `POST /api/bridge/test`, `GET /api/bridge/script.sh`, `POST /api/bridge/preference`, `POST /api/bridge/register`, `POST /api/bridge/fetch-section`
    - Sources/Media: `GET /api/channel/episodes`, `POST /api/source/upload` (multer 800MB), `POST /api/source/upload-recorded`, `POST /api/source/split-mobile-recording`, `POST /api/source/import-url`, `POST /api/source/generate-sample`, `POST /api/source/yt-dlp`, `GET /api/media/stream/:sourceId` (HTTP Range 206), `GET /api/exports/:filename`
    - Library: `GET /api/library/search`, `POST /api/library/cache`, `GET /api/library/studio-asset/:presetId`, `GET /api/library/asset/:filename`, `GET /api/library/bgm-preview/:trackId`
    - AI/Edit: `POST /api/analyze/moments` (with automatic fallback to Termux `/audio` 32kbps MP3 if direct YouTube analysis returns empty/fails), `POST /api/source/auto-frame`, `POST /api/subtitles/extract`, `POST /api/social-pack`, `POST /api/edit/ai-enhance`
    - Render/Cover: `POST /api/render`, `POST /api/render/batch`, `GET /api/jobs`, `GET /api/jobs/:jobId`, `POST /api/cover/generate`, `POST /api/cover/ai-layers`
    - YouTube/Analytics/Portfolio/History: `GET /api/youtube/channel`, `POST /api/youtube/publish`, `POST /api/youtube/sync-stats`, `PATCH /api/youtube/privacy`, `POST /api/analytics/insights`, `GET/POST /api/history`, `GET/POST /api/portfolio`, `PATCH/DELETE /api/portfolio/:id`
    - Logs/Chat: `GET /api/diagnostics/latest`, `POST /api/diagnostics/scan`, `GET /api/logs`, `POST /api/logs/clear`, `POST /api/chat`
  - **CRITICAL Termux Bridge v2 Script (`buildTermuxBridgeScript`)**:
    - Generates `~/soheil.sh` with fast-boot dependency check (`node`, `ffmpeg`, `yt-dlp`, `cloudflared`).
    - Embedded `bridge.mjs` MUST set CORS + Private Network Access headers on ALL responses AND handle `OPTIONS` (`204`): `Access-Control-Allow-Origin` (reflect origin or `*`), `Access-Control-Allow-Methods: GET, POST, OPTIONS`, `Access-Control-Allow-Headers: Content-Type, x-pairing-code`, `Access-Control-Expose-Headers: Content-Length, Content-Type`, `Access-Control-Allow-Private-Network: true`.
    - `GET /health` returns `{ ok: true, version: 2, cors: true, capabilities: ['clip', 'audio', 'info'] }` (`Cache-Control: no-store`).
    - Protected endpoints (`x-pairing-code`): `/info`, `/audio` (32kbps mono 16kHz MP3), `/clip` (`yt-dlp --download-sections --force-keyframes-at-cuts`).
    - Spawns `cloudflared tunnel --no-autoupdate --protocol http2 --url http://127.0.0.1:8787` (HTTP/2 over TCP 443 for mobile/VPN).
    - Auto-copies tunnel URL via `termux-clipboard-set`.
    - Auto-pair uses `redirect: 'manual'` and ONLY prints `CONFIRMED` when response is JSON `{ ok: true }`.
    - Server `probeTermuxBridgeHealth` retries once on retryable proxy/socket errors and uses `formatBridgeFetchErrorFa` (never bare `"fetch failed"`). Also serve offline full-script install command (for auth-gated preview URLs) and quick restart command (`bash ~/soheil.sh`).

### Phase 4 — Frontend UI (`src/components/*` & `src/App.tsx`)
- `ErrorBoundary`, `TopBar` + `MobileBottomDock`, `PWAInstallControls` (detects `iframe` and shows direct standalone app URL + `ais-pre` link so Chrome installs the app itself rather than the host IDE), `OfflineIndicator`.
- `MobileCaptureModal`: capture preference selector, YTDLnis setup + test intent, Termux v2 section with pairing code, **Check Connection** button (spinner + timestamped status), quick restart card (`bash ~/soheil.sh`), offline golden script copy button, tunnel URL input with **Paste** button & auto-extraction of wrapped Termux output, honest badges distinguishing `local_direct (127.0.0.1:8787)` vs `browser_tunnel` vs `server_tunnel` vs `offline`.
- `ClipRecorderModal`: internal queue recorder with `#00E572` sync flash.
- `StepHunt`: live channel feed, 3 input tabs (YouTube / MP4 Upload / Sample), prompt tuning panel, 1-click Autopilot, 6-Agent Council room, golden moment cards with Anti-Bad-PR filtering and Termux/YTDLnis clip fetch buttons.
- `StepEditor` + `VerticalPreviewCanvas`: 9:16 live preview with Safe-Zone overlay, controls for reframe/auto-frame/jump-cut/flash-forward/punch-zoom/banner/palette/audio/BGM/SFX/LUFS, timed Persian subtitle extraction & editor, callouts/visual cues/CTA overlays, stock library browser, 1-click AI Edit Director.
- `StepExport`: single/batch FFmpeg render + job polling, 9:16 PNG & editable Figma SVG cover studio, First-Hour diagnostics, Tehran peak window scheduler, SEO social pack copy cards, client-side YouTube OAuth upload/schedule/sync.
- `StepPortfolio`: history archive, published metrics CRUD, monetization readiness (`1K / 10M`), AI growth insights.
- `StepLogs` + `GeminiChatbotDrawer`: timed filterable logs, full health scan, Termux ping, send selected logs to AI troubleshooter with executable repair actions.
- In `src/App.tsx`:
  - Probe `http://127.0.0.1:8787/health` directly from the browser in parallel with `/api/bridge/status` and `/api/bridge/test`.
  - Only probe `https://<tunnelUrl>/health` directly from the browser when server failed AND `technicalCode !== 'CF_1033'` (avoids noisy CORS errors on dead tunnels).
  - Fetch Termux clip using 3-tier order: (1) `127.0.0.1:8787/clip` -> upload blob to `/api/source/upload-recorded`, (2) server `POST /api/bridge/fetch-section`, (3) browser-direct `https://<tunnelUrl>/clip` -> upload blob to `/api/source/upload-recorded`.
  - Never reuse sample/unrelated MP4 sources when user switches to a new YouTube URL.

### Phase 5 — Verification
Run and fix until ALL pass:
1. `npx tsx --test src/utils/*.test.ts`
2. `npm run lint` (`tsc --noEmit`)
3. `npm run build`
4. Verify `/api/bridge/script.sh` passes `bash -n` and extracted `bridge.mjs` passes `node --check`.
5. Confirm mobile layout at `390x844` has zero horizontal overflow and clean RTL alignment.
