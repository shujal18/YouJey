# Android push (FCM) in YouJey: behavior and limits

YouJey uses Firebase Cloud Messaging for optional notifications (for example when a
download job finishes). Playback, search, Shorts and the feed do not depend on push.

## What the app does

- **Token registration.** After login the app posts its FCM token, platform and a stable
  per-install `deviceId` to `POST /api/devices/token`. Logout calls
  `POST /api/devices/token/deactivate`. Both are safe to call repeatedly.
- **Channel.** All notifications use the `youjey-notifications` channel, created at
  runtime by the app (high importance so it can pop while backgrounded).
- **Payload.** The backend sends a `notification` block plus `data` for Android tokens so
  Google Play Services can render the tray entry even when the app process is dead.
  Payload extraction (`extractNotifPayload`) only accepts the canonical
  `youjey_notification` type.
- **Permission.** The Android 13+ `POST_NOTIFICATIONS` runtime permission is requested
  once per install (`@youjey_notif_perm_prompted` gate). Users can re-check it plus
  battery/auto-start settings from the in-app notification guide.

## Known platform constraints (Android 6+, target/compile 34)

1. **Doze / App Standby.** High-priority FCM messages may still be delivered while the
   device is dozing, but delivery latency is unbounded. High-priority data-only messages
   are the only push that can wake the app.
2. **Permission denial is invisible to the server.** If the user denies
   `POST_NOTIFICATIONS`, FCM data is still processed but no tray notification appears;
   the backend cannot tell that the permission was revoked.
3. **Process killed.** Tray rendering relies on the Play Services notification block.
   A notification received while the process is dead still appears; any in-app work
   continues on next launch.
4. **Aggressive OEM battery managers.** OPPO/realme/vivo/Xiaomi/Huawei may block
   background delivery unless the user allows auto-start and disables battery
   optimisation. The app shows a one-time setup guide on those devices.

## Test checklist

- Foreground: app open, notification arrives, no duplicate popup.
- Background but process alive: tray notification appears and tapping opens the app.
- Process killed: notification still appears via Play Services.
- Android 13 permission denied: no popup, app continues to work.
- Logout: token is deactivated server-side (`device_tokens.is_active = false`).

## Ops notes

- Configure `FIREBASE_SERVICE_ACCOUNT_B64` (preferred) or
  `FIREBASE_PROJECT_ID` + `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY` in the backend
  environment to enable server-side pushes.
- `mobile/android/app/google-services.json` is intentionally git-ignored. Generate it for
  the `com.youjey` package from the Firebase console before building the Android app.
- Never log full tokens; `maskToken` in `backend/src/fcm.js` masks them.
