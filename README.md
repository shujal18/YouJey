# YouJey

YouJey is a standalone YouTube-style video app for the **web** and **Android**. Browse a
recommended feed, search YouTube, watch videos and Shorts, keep a watch history, save
videos, and download audio/video for offline playback.

It was built from an earlier chat app with every chat, call, presence and Watch Together
feature removed. What remains is the video product: a Node/Express backend, a React (Vite)
web client and a React Native Android app.

## Repository layout

```
backend/    Express API: YouTube feed/search/streams/media, auth, uploads, push
frontend/   React + Vite web app (feed, search, library, player, settings)
mobile/     React Native Android app (Home / Shorts / Downloads, native player)
docs/       Platform notes (Android push limitations)
scripts/    Repo helper scripts
```

## Features

- **Home feed** – categories (For You, Music, Comedy, Gaming, Tech, News), Shorts strip,
  infinite scroll, cached results and a recommended feed seeded from watch history.
- **Search / channel / playlist browsing** – in-app browser surface on web and mobile.
- **Playback** – YouTube stream resolution through the backend. The web player supports
  DASH playback; the Android app uses a native Media3 player with quality, speed,
  audio-only and fullscreen/PiP controls.
- **Shorts** – dedicated vertical Shorts player on both clients.
- **Library** – watch history, bookmarks, playlists and subscriptions (stored locally on
  the client).
- **Downloads** – pick a video/audio format and stream it to app storage (Android) or
  download via the backend proxy (web).
- **Accounts** – JWT login, profile picture upload, theme and app-lock PIN.
- **Push (optional)** – FCM registration for notifications; see
  [`docs/android-fcm-limitations.md`](docs/android-fcm-limitations.md).

## Running locally

Requirements: Node.js 18+, a Postgres database, and (optionally) an Android SDK.

### Backend

```bash
cd backend
npm install
cp .env.example .env      # then edit values
npm run dev               # http://localhost:10000
```

Backend environment variables:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Postgres connection string (Neon/Render/local) |
| `JWT_SECRET` | Secret used to sign auth tokens |
| `PORT` | HTTP port (default `10000`) |
| `YOUTUBE_API_KEY` | Optional Data API fallback (innertube is used first) |
| `YOUTUBE_COOKIE` | Optional guest cookie when YouTube asks for sign-in from datacenter IPs |
| `FIREBASE_SERVICE_ACCOUNT_B64` | Optional FCM admin credentials (base64 JSON) |
| `FIREBASE_PUBLIC_VAPID_KEY`, `FIREBASE_API_KEY`, `FIREBASE_PROJECT_ID`, `FIREBASE_MESSAGING_SENDER_ID`, `FIREBASE_APP_ID` | Public web-push config served by `/api/config` |

The database schema (users, uploads, settings, device tokens) is created on startup. Two
demo accounts are seeded: `tom` / `tom4` and `jerry` / `jerry22` — change or remove them in
`backend/src/auth.js` before deploying publicly.

### Web

```bash
cd frontend
npm install
npm run dev               # Vite dev server
npm run build             # production build in frontend/dist
```

Set `VITE_API_URL` if the API is not served from the same origin. In production the
backend serves `frontend/dist` automatically when it exists.

### Android

```bash
cd mobile
npm install
npm run android           # debug build on a connected device/emulator
npm run build:apk         # release APK
```

`mobile/android/app/google-services.json` is git-ignored. Generate it from your Firebase
project for the `com.youjey` application ID before building, otherwise push notifications
will not work (the rest of the app still runs).

## API surface

All video endpoints require a bearer token:

- `GET /api/youtube/feed` – home grid (supports `category`, `pageToken`, `seeds`, `exclude`, `nonce`)
- `GET /api/youtube/categories`
- `GET /api/yt/search`, `GET /api/yt/suggestions`
- `GET /api/yt/channel/:channelId`, `GET /api/yt/playlist/:playlistId`, `GET /api/yt/subfeed`
- `GET /api/yt/video/:videoId`, `GET /api/yt/related/:videoId`
- `GET /api/yt/sponsorblock/:videoId`, `GET /api/yt/dislikes/:videoId`
- `GET /api/yt/streams/:videoId`, `GET /api/yt/media/:videoId`
- `GET /api/youjey/search|channel|playlist|subfeed`
- `POST /api/shorts/feed`, `POST /api/reels/report`
- `POST /api/login`, `GET /api/user`, `PUT /api/profile`
- `POST /api/upload`, `GET /api/media/:filename`
- `POST /api/devices/token`, `POST /api/devices/token/deactivate`
- `GET /api/health`, `GET /api/version`, `GET /api/config`, `GET /api/fcm/status`

## Deployment

`render.yaml` describes a Render web service that builds the frontend and starts the
backend. `deploy.sh` performs the same steps locally.

## Notes

- The app is a YouTube client; it does not host or re-upload video content.
- All chat, calling, presence, contacts and Watch Together code has been removed.
- `MEMORY.md` records the product rules for this repository.
