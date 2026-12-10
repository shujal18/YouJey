import { Platform, PermissionsAndroid } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import messaging from '@react-native-firebase/messaging';
import notifee, { AndroidImportance, AndroidVisibility, AndroidCategory, EventType } from '@notifee/react-native';

export const NOTIFICATION_CHANNEL_ID = 'youjey-notifications';
export const NOTIFEE_PRESS_ACTION = 'open-youjey';

const NOTIF_PREFS_KEY = '@youjey_notif_prefs';

/**
 * Per-user notification preferences. `enabled` gates ALL popups (in-app banner +
 * system notification); `sound` and `vibration` are informational toggles kept in
 * sync with the native high-importance channel. Defaults: everything on.
 */
const DEFAULT_NOTIF_PREFS = { enabled: true, sound: true, vibration: true };
export async function getNotifPrefs() {
  try {
    const raw = await AsyncStorage.getItem(NOTIF_PREFS_KEY);
    if (raw) return { ...DEFAULT_NOTIF_PREFS, ...JSON.parse(raw) };
  } catch (e) {}
  return { ...DEFAULT_NOTIF_PREFS };
}
export async function setNotifPrefs(patch) {
  const next = { ...DEFAULT_NOTIF_PREFS, ...(await getNotifPrefs()), ...patch };
  try {
    await AsyncStorage.setItem(NOTIF_PREFS_KEY, JSON.stringify(next));
  } catch (e) {}
  return next;
}

// Never log full FCM tokens (they are bearer credentials).
function maskToken(t) {
  if (!t) return '';
  if (t.length <= 12) return '***';
  return `${t.slice(0, 8)}…${t.slice(-4)}`;
}

let tokenUnsub = null;

// Stable per-install device id (survives user switches, dies with app data). Lets the
// backend replace the OLD token of THIS device when Firebase rotates the token, instead
// of leaving the superseded token active.
const DEVICE_ID_KEY = '@youjey_device_id';
const DEVICE_SEQ_KEY = '@youjey_device_seq';
let cachedDeviceId = null;
export async function getDeviceId() {
  if (cachedDeviceId) return cachedDeviceId;
  try {
    let id = await AsyncStorage.getItem(DEVICE_ID_KEY);
    if (!id) {
      id = `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      await AsyncStorage.setItem(DEVICE_ID_KEY, id);
    }
    cachedDeviceId = id;
    return id;
  } catch (e) {
    return 'unknown';
  }
}

// Monotonic per-device sequence for app-state reports, persisted across app restarts so
// a stale event emitted by a previous process can never overwrite a newer foreground
// report on the server (out-of-order guard).
export async function nextDeviceSeq() {
  try {
    const raw = await AsyncStorage.getItem(DEVICE_SEQ_KEY);
    const next = (raw ? parseInt(raw, 10) : 0) + 1;
    await AsyncStorage.setItem(DEVICE_SEQ_KEY, String(next));
    return next;
  } catch (e) {
    return Date.now();
  }
}

/**
 * Extract our notification payload from a RemoteMessage. YouJey only sends
 * generic `youjey_notification` data pushes; chat and nudge payloads have been
 * removed along with the messaging product.
 */
export function extractNotifPayload(remoteMessage) {
  if (!remoteMessage) return null;
  const d = (remoteMessage.data && typeof remoteMessage.data === 'object') ? remoteMessage.data : {};
  const num = (v) => (/^[1-9]\d*$/.test(String(v)) ? parseInt(v, 10) : null);
  if (d.type && d.type !== 'youjey_notification') return null;
  return {
    kind: 'notification',
    notificationId: num(d.notificationId || d.id),
    senderId: num(d.senderId),
    senderUsername: d.senderUsername,
    senderName: d.senderName,
    receiverId: num(d.receiverId),
    message: d.body || (remoteMessage.notification && remoteMessage.notification.body) || '',
    title: d.title || (remoteMessage.notification && remoteMessage.notification.title) || '',
  };
}

async function ensureNotifeeChannel() {
  try {
    let existing = null;
    try {
      existing = await notifee.getChannel(NOTIFICATION_CHANNEL_ID);
    } catch (e) {}
    if (existing && existing.importance < AndroidImportance.HIGH) {
      // Android cannot raise an existing channel's importance in place - an old
      // build that created it as LOW silently kills heads-up popups forever.
      // Recreate it as HIGH (drops any current notifications on that channel).
      try {
        await notifee.deleteChannel(NOTIFICATION_CHANNEL_ID);
      } catch (e) {}
      console.log(`[FCM] channel '${NOTIFICATION_CHANNEL_ID}' was importance=${existing.importance}, recreating as HIGH`);
      existing = null;
    }
    if (!existing) {
      await notifee.createChannel({
        id: NOTIFICATION_CHANNEL_ID,
        name: 'Notifications',
        importance: AndroidImportance.HIGH,
        sound: 'default',
        vibration: true,
        visibility: AndroidVisibility.PUBLIC,
      });
      existing = await notifee.getChannel(NOTIFICATION_CHANNEL_ID);
      console.log(`[FCM] channel '${NOTIFICATION_CHANNEL_ID}' created (importance=${existing && existing.importance}, vibration=${existing && existing.vibration})`);
    } else {
      console.log(`[FCM] channel '${NOTIFICATION_CHANNEL_ID}' already exists (importance=${existing.importance})`);
    }
  } catch (e) {
    console.warn('ensureNotifeeChannel failed:', e.message);
  }
}

/**
 * Post a real Android system notification (heads-up pop-up, sound, vibration),
 * like WhatsApp/Messenger. This works even while the app is in the foreground
 * and does not depend on Google Play services / push delivery, so it also covers
 * the OPPO/ColorOS case where remote FCM banners are suppressed.
 */
export async function showSystemNotification(payload) {
  if (!payload || Platform.OS !== 'android') return;
  try {
    const prefs = await getNotifPrefs();
    if (prefs.enabled === false) return;
    const ignoreSound = prefs.sound === false;
    await ensureNotifeeChannel();
    await notifee.displayNotification({
      id: payload.notificationId ? `youjey-n-${payload.notificationId}` : undefined,
      title: payload.title || payload.senderName || 'YouJey',
      body: payload.message || '',
      data: {
        // Carry the canonical type through so a tap anywhere in the app resolves
        // consistently. All fields use the same canonical names as FCM data so
        // extractNotifPayload / press handlers behave identically for every source.
        type: payload.type || 'youjey_notification',
        senderId: payload.senderId != null ? String(payload.senderId) : undefined,
        receiverId: payload.receiverId != null ? String(payload.receiverId) : undefined,
        senderUsername: payload.senderUsername != null ? String(payload.senderUsername) : undefined,
        senderName: payload.senderName != null ? String(payload.senderName) : undefined,
        title: payload.title != null ? String(payload.title) : undefined,
        body: payload.message != null ? String(payload.message) : undefined,
      },
      android: {
        channelId: NOTIFICATION_CHANNEL_ID,
        smallIcon: 'ic_stat_youjey',
        color: '#6C3CE9',
        importance: AndroidImportance.HIGH,
        category: AndroidCategory.RECOMMENDATION,
        visibility: AndroidVisibility.PUBLIC,
        sound: ignoreSound ? undefined : 'default',
        pressAction: { id: NOTIFEE_PRESS_ACTION },
      },
    });
  } catch (e) {
    console.warn('showSystemNotification failed:', e.message);
  }
}

/** Called when the user taps a system notification while the app is in the foreground. */
export function onSystemNotificationPressed(cb) {
  let unsub = null;
  try {
    unsub = notifee.onForegroundEvent(({ type, detail }) => {
      if (type !== EventType.PRESS) return;
      const pressId = detail.pressAction && detail.pressAction.id;
      if (pressId !== NOTIFEE_PRESS_ACTION) return;
      const n = detail.notification;
      const d = (n && n.data) || {};
      if (!d.senderId) return;
      cb({
        senderId: parseInt(d.senderId, 10) || undefined,
        receiverId: d.receiverId ? parseInt(d.receiverId, 10) : undefined,
        title: n.title || '',
        message: n.body || '',
      });
    });
  } catch (e) {
    console.warn('onSystemNotificationPressed failed:', e.message);
  }
  return () => {
    try {
      if (unsub) unsub();
    } catch (e) {}
  };
}

/** Resolve the system notification that launched the app (cold start/background tap). */
export async function checkInitialSystemNotification() {
  if (Platform.OS !== 'android') return null;
  try {
    const initial = await notifee.getInitialNotification();
    const n = initial && initial.notification;
    const d = (n && n.data) || {};
    if (!d || !d.senderId) return null;
    return {
      senderId: parseInt(d.senderId, 10) || undefined,
      receiverId: d.receiverId ? parseInt(d.receiverId, 10) : undefined,
      title: n.title || '',
      message: n.body || '',
    };
  } catch (e) {
    return null;
  }
}

async function requestNotificationPermission() {
  if (Platform.OS !== 'android') return true;
  if (Platform.Version >= 33) {
    try {
      const already = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
      if (already) return true;
      const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
      if (granted === PermissionsAndroid.RESULTS.GRANTED) return true;
      console.warn('POST_NOTIFICATIONS not granted:', granted);
      return false;
    } catch (e) {
      console.warn('POST_NOTIFICATIONS request failed:', e.message);
      return false;
    }
  }
  return true;
}

// Fresh token guaranteed: getToken() always reflects Firebase's CURRENT token, never
// a cached/stale one. If Firebase rotated the token (reinstall, expiry, cleared app
// data) this is where we learn about it.
function currentToken() {
  return messaging().getToken();
}

/**
 * Request permission and create the local notification channel, warming the FCM
 * token. YouJey is account-free, so nothing is registered against a user; push
 * delivery is optional and never required to use the app.
 * Idempotent: safe to call on every app boot.
 */
export async function startPush() {
  if (Platform.OS !== 'android') return false;
  try {
    await ensureNotifeeChannel();
    // Android 13+ POST_NOTIFICATIONS: ask at MOST once per install (no dialog spam on
    // every boot). Later grants/revokes are always honored via a silent check. Older
    // Android (6-12) has no runtime permission and is always "granted".
    let hasPerm = Platform.Version < 33;
    try {
      const prompted = await AsyncStorage.getItem('@youjey_notif_perm_prompted');
      if (!prompted) {
        hasPerm = await requestNotificationPermission();
        await AsyncStorage.setItem('@youjey_notif_perm_prompted', '1');
      } else if (Platform.Version >= 33) {
        hasPerm = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
      }
    } catch (e) {
      console.warn('notification permission gate failed:', e.message);
    }
    try {
      await notifee.requestPermission();
    } catch (e) {
      console.warn('notifee requestPermission failed:', e.message);
    }

    if (tokenUnsub) {
      tokenUnsub();
      tokenUnsub = null;
    }

    const token = await currentToken();
    console.log(`[FCM] getToken succeeded: ${maskToken(token)}`);
    if (!token) {
      console.warn('[FCM] getToken returned empty - Firebase messaging not ready');
      return false;
    }
    console.log(`[FCM] POST_NOTIFICATIONS ${hasPerm ? 'GRANTED' : 'DENIED'} on Android ${Platform.Version}`);
    if (!hasPerm) {
      console.warn('[FCM] POST_NOTIFICATIONS denied on Android 13+ - banners/sound will NOT show. Ask the user to enable notifications in App Settings.');
    }
    return true;
  } catch (e) {
    // Firebase not configured (no google-services.json) or FCM unavailable.
    console.warn('Push notifications unavailable:', e.message);
    return false;
  }
}

export function stopPush() {
  if (tokenUnsub) {
    tokenUnsub();
    tokenUnsub = null;
  }
}

/**
 * Account-free: there is no server-side token binding to deactivate. Kept as a
 * no-op so existing callers stay valid.
 */
export async function deactivateToken() {}

/**
 * Subscribe to foreground pushes. Returns an unsubscribe function.
 */
export function onForegroundMessage(cb) {
  try {
    return messaging().onMessage((remoteMessage) => {
      const payload = extractNotifPayload(remoteMessage);
      if (!payload) return;
      cb(payload);
    });
  } catch (e) {
    return () => {};
  }
}

/** Resolve the notification that opened the app from a cold start, if any. */
export function checkInitialNotification() {
  try {
    return messaging()
      .getInitialNotification()
      .then((m) => extractNotifPayload(m));
  } catch (e) {
    return Promise.resolve(null);
  }
}

/** Called when the user taps a notification while the app is running/backgrounded. */
export function onNotificationOpened(cb) {
  try {
    return messaging().onNotificationOpenedApp((remoteMessage) => {
      const payload = extractNotifPayload(remoteMessage);
      if (payload) cb(payload);
    });
  } catch (e) {
    return () => {};
  }
}

/**
 * Android background/headless handler. YouJey pushes are DATA-ONLY, so this headless
 * JS task renders the tray notification with Notifee even when the app is
 * backgrounded or terminated. Must be registered at module scope (see index.js).
 */
export function registerBackgroundHandler() {
  try {
    messaging().setBackgroundMessageHandler(async (remoteMessage) => {
      console.log('[FCM] background handler invoked:', JSON.stringify({
        hasNotification: !!remoteMessage?.notification,
        hasData: !!remoteMessage?.data,
        dataKeys: remoteMessage?.data ? Object.keys(remoteMessage.data) : [],
        messageId: remoteMessage?.messageId,
        type: remoteMessage?.data?.type,
      }));
      // If a caller sends a `notification` payload, Android already rendered it in
      // the tray — don't create a duplicate.
      if (remoteMessage && remoteMessage.notification) {
        const d = remoteMessage.data || {};
        console.log(`[FCM] background (system-rendered notification, no JS render) type=${d.type}`);
        return;
      }
      try {
        const payload = extractNotifPayload(remoteMessage);
        if (payload) {
          await showSystemNotification(payload);
        } else if (remoteMessage && remoteMessage.data) {
          const d = remoteMessage.data;
          await showSystemNotification({ title: d.title || 'YouJey', message: d.body || '' });
        }
      } catch (e) {
        console.warn('background render failed:', e.message);
      }
    });
  } catch (e) {
    console.warn('Background message handler unavailable:', e.message);
  }
  try {
    notifee.onBackgroundEvent(async () => {});
  } catch (e) {
    console.warn('Notifee background handler unavailable:', e.message);
  }
}