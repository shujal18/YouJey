# YouJey — product rules

YouJey is a standalone YouTube client for web and Android. There is **no chat, calling,
presence, contacts or Watch Together** code. Anything that implies a messaging product is
out of scope.

## Core rules

- Video only. Home feed, search, Shorts, playback, library, downloads.
- The backend is an Express API in `backend/src`; the web client is `frontend/src`; the
  Android app is `mobile/`.
- YouTube data comes from the innertube layer (`backend/src/ytInner.js`) with an optional
  Data API fallback (`backend/src/youtube.js`, requires `YOUTUBE_API_KEY`).
- Playback uses the backend stream/media proxies. The mobile app plays natively (Media3);
  the web app uses DASH (`dashjs`) and the proxy.
- Local-only user state (history, bookmarks, playlists, subscriptions) lives on the client
  (`mobile/src/services/library.js`, `frontend/src/services/recommendation.js`).

## Accounts

- JWT auth (`backend/src/auth.js`). Demo accounts are `tom`/`tom4` and `jerry`/`jerry22`;
  replace them before any public deployment.
- Profile pictures upload to `POST /api/upload` and are stored in Postgres
  (`stored_media`), served from `GET /api/media/:filename`.

## Push (optional)

- The app registers its FCM token and a stable `deviceId` at
  `POST /api/devices/token`, and deactivates it on logout.
- Android notifications use the `youjey-notifications` channel (created by the app).
  Payload extraction only accepts `youjey_notification` data messages.
- Push is not needed for playback. See `docs/android-fcm-limitations.md`.

## Build invariants

- Never commit `google-services.json`, `.env`, `node_modules/` or build output.
- Android package/application ID is `com.youjey`; app name is `YouJey`.
- Prefer client-side caching before adding backend tables; the minimal schema is created
  in `initDBMinimal()` in `backend/src/server.js`.
