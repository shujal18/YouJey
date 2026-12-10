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

## No accounts

- YouJey is account-free: no registration, login, profiles, JWT or user database.
- The app launches straight into the home feed; there is no auth gate to remove or bypass.
- All endpoints are public. Never add auth screens or account tables back.

## Push (optional)

- Push is local-only and optional; nothing is bound to a user account.
- Android notifications use the `youjey-notifications` channel (created by the app).
  Payload extraction only accepts `youjey_notification` data messages.
- Push is not needed for playback. See `docs/android-fcm-limitations.md`.

## Build invariants

- Never commit `google-services.json`, `.env`, `node_modules/` or build output.
- Android package/application ID is `com.youjey`; app name is `YouJey`.
- Prefer client-side caching; there is no backend database in the account-free app.
