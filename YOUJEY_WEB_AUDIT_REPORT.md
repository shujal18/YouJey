# YouJey Web Audit Report

Date: 2026-12-11
Scope: web app only (`frontend/` + the backend endpoints it uses). No Android/React Native code touched.
Result: clicking a video now opens a dedicated, URL-driven watch page and plays the real video; player settings, navigation, search, Shorts, downloads and history were exercised against a real running backend + real YouTube.

---

## 1. Reported symptom

> "when click on the video not playing or shifting to different screen"

Clicking a video did navigate the URL to `?v=VIDEO_ID`, but the app either crashed or never mounted a working player. Several independent faults combined to produce the blank/broken result.

---

## 2. Root causes and fixes

### 2.1 `HomeLayout.jsx` crashed on every render (React hook-order violation)
- **Cause:** the watch branch did `if (urlVideoId) return <WatchPage .../>` *before* any `useState`/`useEffect`. The next render (or going back) ran a different number of hooks, which React treats as a fatal error. The same file also referenced `screen`/`setScreen`, which were never declared, and kept sibling navigation state (`watch`, `mode`, `setMode`) that no longer existed.
- **Fix:** rewrote the shell so the URL is the single source of truth:
  - `readRoute()` parses `?v=`, `?screen=settings`, `?screen=shorts`, `?screen=search`, `?screen=library`.
  - `navigate()` uses `history.pushState`; a `popstate` listener makes Back/Forward re-render correctly.
  - All hooks run unconditionally at the top; watch/settings/shorts/browse are rendered by branching *after* hooks.
  - `openWatch()` validates the 11-char id, records history, and pushes `?v=`.
  - In-app Back uses real browser history and falls back to Home for direct links.

### 2.2 `WatchPage.jsx` was fatally broken
- **Cause:** references to undefined identifiers (`videoId` in an effect dependency array, `setSettingsOpen`, `showToast`, `onEndedRef`, `setVideo`/`setPlaying`/`setHistoryIdx`), a `useEffect` placed *after* `if (!video) return null` (conditional hook), a related-videos fetch to `/api/yt/related/:id` without the required `token` (always 400), and a `ref` passed to `YoutubePlayer`, which is **not** `forwardRef` (it exposes `onController`).
- **Fix:** full rewrite:
  - Props are `{ videoId, initialVideo, onBack, onNavigate }`; all hooks run before any return.
  - Real metadata from `/api/yt/video/:videoId`, with `related` taken from the same response (no token needed).
  - `YoutubePlayer` is driven by props (`autoPlay`, `nextVideo`, `related`, `onNext`, `onEnded`, `onError`).
  - 16:9 player on the left, recommendations on the right on desktop; stacked full-width on mobile; title/channel/actions/description below.
  - Explicit invalid-id error screen with "Back to Home"; metadata failures show a retry banner without breaking playback.
  - Theater mode (hides recommendations), mini-player (fixed bottom-right), share, save, subscribe, like/dislike, download menu — all wired to real state/local storage or the real backend.

### 2.3 Backend `/api/yt/media/:videoId` always returned 502
- **Cause:** the playback branch called `downloadFormat(streams, fmt)` with **undefined** `streams`/`fmt` and returned its (non-existent) result.
- **Fix:** the route now resolves real streams (innertube first, yt-dlp fallback), picks the requested representation with `pickFormat`, and for plain playback proxies the upstream byte stream while forwarding the browser's `Range` header and `206`/`Content-Range` so seeking and DASH SegmentBase work.

### 2.4 Backend `/api/yt/dash/:videoId` returned an object, not XML
- **Cause:** `dashMpd()` returns `{ mpd, durationSec, ... }`, but the route passed the whole object to `res.send()` with no DASH content type, so `dash.js` could not parse it.
- **Fix:** serve `result.mpd` as `application/dash+xml; charset=utf-8`.

### 2.5 Player preferred the embed and bypassed real settings
- **Cause:** the player took an embed path early, and a 10s timer forced the YouTube embed even when native DASH was still loading, so the custom quality/audio/caption controls could never apply.
- **Fix:** native DASH (MSE) is attempted first; progressive MP4 is the fallback; the embed is only a last-resort fallback (with YouTube's own real controls) and the timer was raised to 25s. Progressive sources now expose real heights as switchable qualities.

### 2.6 Captions reported "not available" despite real tracks
- **Cause:** at `streamInitialized`, `dash.js` returned an empty text-track list and overwrote the backend WebVTT track list.
- **Fix:** captions are sourced only from `/api/yt/captions/:videoId` as `<track>` WebVTT; dash.js's empty list no longer overwrites it. Track labels now use the API's `label` field ("English", "German (Germany)", …), and selecting a track sets its `textTracks` mode to `showing`.

### 2.7 Invalid video links silently went Home
- **Cause:** `readRoute()` only treated a *valid* 11-char id as a watch route.
- **Fix:** any `?v=` present is a watch route, so `WatchPage` can show its explicit "This video link is not valid" state.

---

## 3. Files modified

| File | Change |
|---|---|
| `backend/src/server.js` | Import `Readable`; repaired `/api/yt/media` (real stream resolution, Range/206 proxy); `/api/yt/dash` serves MPD XML. |
| `backend/src/ytInner.js` | (earlier commits) per-audio-track DASH AdaptationSets; `captionTracks()`/`captionVtt()`. |
| `frontend/src/screens/HomeLayout.jsx` | URL-driven routing, correct hook order, watch/browse/settings/shorts navigation, Back/Forward. |
| `frontend/src/components/WatchPage.jsx` | Full rewrite (real metadata, layout, actions, error/retry, theater/mini). |
| `frontend/src/components/YoutubePlayer.jsx` | Native-first playback, progressive quality levels, real captions, audio labels, caption mode, quality de-dupe, longer force-embed timer. |

Account-free architecture preserved: no login/profile/auth, `mediaAuth` is an explicit no-op, all user state (history, saved, likes, subscriptions, settings, resume) stays in `localStorage`.

---

## 4. Testing method

Because the deployment runs on Render (different egress IP), I ran the real backend locally with a built frontend and drove it with **headless Google Chrome** (Puppeteer) against **live YouTube**. Build also verified with `npm run build`.

Environment: Node 20.18, `backend/src/server.js` on port 5055 serving `frontend/dist`, Google Chrome stable with proprietary codecs, autoplay allowed.

### 4.1 Confirmed working (observed, not inferred)

| Area | Evidence |
|---|---|
| Home feed | 12 real cards rendered, no page errors. |
| **Click a video (reported bug)** | Card `UGCrWx6mRHI` → URL `/?v=UGCrWx6mRHI`, `<video>` mounted, correct title, `currentTime` reached 1.81s. |
| Real playback | DASH via MSE (`blob:` source), 1280×720, duration 213.159s; `currentTime` advanced **4.76 → 12.76 in 8.0s** with **0 decode errors** and buffered 0–17s. |
| Quality | Panel listed real heights 144/240/360/480/720/1080; selecting 720p produced `video.videoHeight = 720`. |
| Speed | Selecting 1.5× set `video.playbackRate = 1.5`. |
| Audio track | Shows "Original audio" from the real DASH audio AdaptationSet (not a placeholder). |
| Captions | Six real tracks (English, English auto, German, Japanese, Portuguese-BR, Spanish-LA); `/api/yt/captions` returns WebVTT; selecting English set that track `mode = "showing"`. |
| Related videos | 20 items; clicking one changed URL/title (`16y1AkoZkmQ` → Boney M.); **Back** restored the original and **Forward** restored the next. |
| Refresh | Reloading `?v=` kept the same video and title. |
| Invalid id | `?v=bad` showed "This video link is not valid / Back to Home". |
| Keyboard | `k` pause/play, `→` seek +10.8s, `m` mute. |
| Sleep timer | "5 min" produced the "Sleep timer set for 5 min" toast. |
| Theater / mini | Theater hid the recommendations column and restored it; mini-player switched to a fixed container and restored. |
| Resume | Played to 25.3s, reloaded, resumed and continued (31.1s). |
| Auto-next | Seeking to the end triggered the countdown and navigated to the related video. |
| Search | `?screen=search`, typed "javascript", Enter → real results. |
| Settings screen | `?screen=settings` shows Appearance; in-app settings click + Back work. |
| Shorts | `?screen=shorts` renders real `<video src="/api/yt/media/<id>?itag=best">`; range request returned `206`. |
| Downloads | Audio job → `done`, 3,447,031-byte M4A served; 720p video job → `done`, 21,082,253-byte MP4 (remuxed with audio) served. |
| Media proxy | Progressive `itag=18` and adaptive `itag=137` both returned `206` with correct `Content-Range`; DASH init range began with `ftyp`, index range with `sidx`. |
| Mobile layout | At 390px: `scrollWidth 390` (no horizontal overflow), player 370px, recommendations full-width below player. |
| PiP | `document.pictureInPictureEnabled === true`, PiP button present. |

### 4.2 Not tested / limitations (honest gaps)

- **Render deployment**: not exercised here. The server egress IP is the one that can trigger YouTube bot checks. If that happens, the app now falls back to the YouTube embed (real playback via YouTube's own controls); the custom quality/audio/caption settings apply to the native DASH path.
- **Multi-audio switching**: the DASH manifest emits one real AdaptationSet per YouTube audio track, but I could only verify a single-track video ("Original audio"). Switching between two real audio languages on a genuinely multi-audio video was not reproduced.
- **PiP window and true fullscreen**: APIs/buttons verified, but the actual floating PiP window and OS fullscreen were not exercised in headless.
- **Sleep timer elapsed pause**: the toast/armed state was verified; waiting out 5 real minutes to observe the auto-pause was not done.
- **Mobile browsers**: responsive layout verified in desktop Chrome at mobile width, not on iOS Safari/Android Chrome or an installed PWA.
- **Manual quality mid-playback**: switching representation can emit a transient `dash.js` `MEDIA_ERR_DECODE` reset while it reconciles the buffer (it recovers; steady playback had zero errors). Not observed to break playback.
- **Direct `/shorts` path**: only `?screen=shorts` was tested; the SPA catch-all should serve `/shorts`, but that exact deep link was not exercised.

---

## 5. Remaining issues / recommendations

1. **Related videos depend on YouTube's `next` endpoint.** If a datacenter IP is bot-checked, the list can be empty; playback still works and the UI says "No recommendations available for this video." A graceful "retry related" action could be added.
2. **Quality-switch buffer reset.** Optionally pause and seek to the current position after `setRepresentationForTypeByIndex` to reduce the visible re-buffer.
3. **Provider-specific captions.** Some videos expose only auto-generated tracks; labels fall back to language codes when YouTube provides no display name.
4. **Cold starts.** The first play after an idle Render instance can take longer than the 25s embed hand-off; the progressive fallback (single MP4) is the safety net.

---

## 6. Deploy / verify

1. Push these changes to `main` and let Render redeploy.
2. Open `https://youjey.onrender.com/`, click any card → URL becomes `/?v=<id>` and video plays.
3. Player gear → confirm real quality list, speed, audio, captions; toggle theater/mini; press `k`/arrows/`m`.
4. Reload the watch URL (resumes), use Back/Forward, and open an invalid `?v=bad` link (error state).
