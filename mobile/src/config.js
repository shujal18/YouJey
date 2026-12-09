/**
 * YouJey backend configuration.
 *
 * Set SERVER_URL to your deployed Render backend URL.
 * Current live backend: https://youjey.onrender.com
 */
export const SERVER_URL = "https://youjey.onrender.com";

export function absUrl(url) {
  if (url === null || url === undefined) return '';
  const raw = String(url).trim();
  if (!raw) return '';
  if (/^(https?:\/\/|file:\/\/|content:\/\/|data:|blob:)/i.test(raw)) return raw;
  if (raw.startsWith('/uploads/')) return SERVER_URL + raw;
  if (raw.startsWith('/')) return `file://${raw}`;
  return raw;
}

export const mediaUri = absUrl;

