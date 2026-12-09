import { Platform } from 'react-native';
import { check, request, PERMISSIONS, RESULTS } from 'react-native-permissions';

const media = (Platform.OS === 'android'
  ? (Platform.Version >= 33 ? PERMISSIONS.ANDROID.READ_MEDIA_IMAGES : PERMISSIONS.ANDROID.READ_EXTERNAL_STORAGE)
  : PERMISSIONS.IOS.PHOTO_LIBRARY);

export async function ensureMediaPermission() {
  if (Platform.OS === 'web') return true;
  try {
    const r = await check(media);
    if (r === RESULTS.GRANTED) return true;
    const req = await request(media);
    return req === RESULTS.GRANTED || req === RESULTS.LIMITED;
  } catch (e) {
    console.warn('media permission check failed', e);
    return false;
  }
}
