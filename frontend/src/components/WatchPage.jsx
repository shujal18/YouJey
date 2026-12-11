import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from '../theme/ThemeContext';
import YoutubePlayer from './YoutubePlayer';
import DownloadMenu from './DownloadMenu';
import { addWatchHistory } from './YoutubeBrowse';
import {
  ArrowLeft, AlertCircle, Bell, Bookmark, BookmarkCheck, Check, ChevronDown,
  ChevronUp, Download, Eye, Maximize2, Minimize2, MoreHorizontal, PanelRightClose,
  PanelRightOpen, RotateCcw, Share2, ThumbsDown, ThumbsUp, Trash2,
} from 'lucide-react';

const API = import.meta.env.VITE_API_URL || '';
const VIDEO_ID = /^[a-zA-Z0-9_-]{11}$/;
const SAVED_KEY = 'youjey_saved_v2';
const SUB_KEY = 'youjey_subscribed_channels_v1';
const LIKE_KEY = 'youjey_liked_videos_v1';

function readLS(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch (e) { return fallback; }
}
function writeLS(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
}
function readList(key) {
  const v = readLS(key, []);
  return Array.isArray(v) ? v : [];
}
function thumbFor(videoId, url) {
  if (typeof url === 'string' && url.trim()) return url.trim();
  return videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '';
}
function fmtDuration(sec) {
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  if (!total) return '';
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
function fmtCount(n) {
  const num = Number(n) || 0;
  if (num >= 1e9) return `${(num / 1e9).toFixed(1)}B`;
  if (num >= 1e6) return `${(num / 1e6).toFixed(1)}M`;
  if (num >= 1e3) return `${(num / 1e3).toFixed(1)}K`;
  return String(num);
}
function fmtDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  try { return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); } catch (e) { return String(value); }
}
function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text);
  } catch (e) {}
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    document.execCommand('copy');
    el.remove();
    return Promise.resolve();
  } catch (e) {
    return Promise.reject(e);
  }
}

function normalizeRelated(item) {
  if (!item || !VIDEO_ID.test(String(item.videoId || ''))) return null;
  return {
    videoId: item.videoId,
    title: item.title || 'Video',
    channelTitle: item.channelTitle || item.channel || '',
    thumbnailUrl: thumbFor(item.videoId, item.thumbnailUrl),
    durationSeconds: Number(item.durationSeconds) || 0,
  };
}

export default function WatchPage({ videoId, initialVideo, onBack, onNavigate }) {
  const { theme } = useTheme();
  const [video, setVideo] = useState(() => ({
    videoId,
    title: (initialVideo && initialVideo.title) || '',
    channelTitle: (initialVideo && (initialVideo.channelTitle || initialVideo.channel)) || '',
    description: '',
    viewCount: 0,
    durationSeconds: Number(initialVideo && initialVideo.durationSeconds) || 0,
    thumbnailUrl: thumbFor(videoId, initialVideo && initialVideo.thumbnailUrl),
    publishedTime: '',
    channelId: '',
    likes: 0,
  }));
  const [related, setRelated] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retryTick, setRetryTick] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [theater, setTheater] = useState(false);
  const [mini, setMini] = useState(false);
  const [downloadOpen, setDownloadOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [toast, setToast] = useState('');
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < 900);
  const [liked, setLiked] = useState(() => readList(LIKE_KEY).includes(videoId));
  const [disliked, setDisliked] = useState(false);
  const [subscribed, setSubscribed] = useState(() => readList(SUB_KEY).includes((initialVideo && initialVideo.channelId) || ''));
  const [saved, setSaved] = useState(() => readList(SAVED_KEY).some((s) => s && s.videoId === videoId));
  const toastTimer = useRef(0);

  const showToast = useCallback((message) => {
    setToast(String(message || '').slice(0, 160));
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 2800);
  }, []);

  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onResize = () => setNarrow(window.innerWidth < 900);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Fetch real metadata + related videos. Playback does not depend on this, so
  // a metadata failure still leaves a working player with a visible warning.
  useEffect(() => {
    if (!VIDEO_ID.test(String(videoId || ''))) return undefined;
    const ctrl = new AbortController();
    let cancelled = false;
    setLoading(true);
    setError('');
    setVideo((prev) => ({
      ...prev,
      videoId,
      title: prev.title || (initialVideo && initialVideo.title) || '',
      channelTitle: prev.channelTitle || (initialVideo && (initialVideo.channelTitle || initialVideo.channel)) || '',
      thumbnailUrl: thumbFor(videoId, (initialVideo && initialVideo.thumbnailUrl) || prev.thumbnailUrl),
    }));

    fetch(`${API}/api/yt/video/${videoId}`, { signal: ctrl.signal, headers: { Accept: 'application/json' } })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data && (data.error || data.detail) ? 'Video details unavailable' : `Video details unavailable (${res.status})`);
        return data;
      })
      .then((d) => {
        if (cancelled) return;
        const mapped = {
          videoId,
          title: d.title || (initialVideo && initialVideo.title) || 'Video',
          channelTitle: d.channel || d.channelTitle || (initialVideo && initialVideo.channelTitle) || '',
          channelId: d.channelId || '',
          description: d.description || '',
          viewCount: Number(d.viewCount) || 0,
          durationSeconds: Number(d.lengthSeconds) || Number(d.durationSeconds) || 0,
          thumbnailUrl: thumbFor(videoId, d.thumbnailUrl),
          publishedTime: d.publishedTime || '',
          likes: Number(d.ryd && d.ryd.likes) || 0,
          playerStatus: d.playerStatus || '',
        };
        setVideo(mapped);
        const list = (Array.isArray(d.related) ? d.related : []).map(normalizeRelated).filter(Boolean);
        const seen = new Set([videoId]);
        const unique = list.filter((v) => { if (seen.has(v.videoId)) return false; seen.add(v.videoId); return true; });
        setRelated(unique.slice(0, 24));
        setSubscribed(readList(SUB_KEY).includes(mapped.channelId));
        addWatchHistory({
          videoId,
          title: mapped.title,
          thumbnailUrl: mapped.thumbnailUrl,
          channelTitle: mapped.channelTitle,
          durationSeconds: mapped.durationSeconds,
        });
        setLoading(false);
      })
      .catch((e) => {
        if (cancelled || e.name === 'AbortError') return;
        setError('Video details could not be loaded. Playback will still be attempted.');
        setLoading(false);
      });

    return () => { cancelled = true; ctrl.abort(); };
  }, [videoId, retryTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Persist local "liked" state.
  useEffect(() => {
    const list = readList(LIKE_KEY);
    const next = list.filter((id) => id !== videoId);
    if (liked) next.unshift(videoId);
    writeLS(LIKE_KEY, next.slice(0, 300));
  }, [liked, videoId]);

  const toggleLike = useCallback(() => {
    setLiked((v) => !v);
    setDisliked(false);
  }, []);
  const toggleDislike = useCallback(() => {
    setDisliked((v) => !v);
    setLiked(false);
  }, []);

  const toggleSubscribe = useCallback(() => {
    const id = video.channelId;
    if (!id) { showToast('Channel information is unavailable for this video'); return; }
    const list = readList(SUB_KEY);
    const next = list.includes(id) ? list.filter((x) => x !== id) : [id, ...list];
    writeLS(SUB_KEY, next.slice(0, 300));
    setSubscribed(next.includes(id));
    showToast(next.includes(id) ? 'Subscribed (saved on this device)' : 'Unsubscribed');
  }, [video.channelId, showToast]);

  const toggleSave = useCallback(() => {
    const list = readList(SAVED_KEY);
    const exists = list.some((s) => s && s.videoId === videoId);
    const next = exists
      ? list.filter((s) => !s || s.videoId !== videoId)
      : [{ videoId, title: video.title, thumbnailUrl: video.thumbnailUrl, channelTitle: video.channelTitle, durationSeconds: video.durationSeconds }, ...list];
    writeLS(SAVED_KEY, next);
    setSaved(!exists);
    showToast(exists ? 'Removed from Library' : 'Saved to Library');
  }, [videoId, video.title, video.thumbnailUrl, video.channelTitle, video.durationSeconds, showToast]);

  const share = useCallback(async () => {
    const url = `${window.location.origin}${window.location.pathname}?v=${videoId}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: video.title || 'YouJey video', url });
        return;
      }
      await copyText(url);
      showToast('Link copied to clipboard');
    } catch (e) {
      showToast('Could not share this video');
    }
  }, [videoId, video.title, showToast]);

  const openRelated = useCallback((item) => {
    if (!item || item.videoId === videoId) return;
    setMini(false);
    if (onNavigate) onNavigate(item);
  }, [videoId, onNavigate]);

  const onEnded = useCallback(() => {
    if (related.length && onNavigate) {
      const next = related.find((v) => v.videoId !== videoId);
      if (next) onNavigate(next);
    }
  }, [related, videoId, onNavigate]);

  const invalid = !VIDEO_ID.test(String(videoId || ''));

  const playerBox = (
    <div
      style={mini ? {
        position: 'fixed', right: 12, bottom: 12, width: 'min(380px, 92vw)', zIndex: 80,
        borderRadius: 12, overflow: 'hidden', background: '#000',
        boxShadow: '0 14px 44px rgba(0,0,0,0.65)', border: `1px solid ${theme.border}`,
      } : { width: '100%', borderRadius: 12, overflow: 'hidden', background: '#000' }}
    >
      {mini && (
        <div style={{ position: 'absolute', top: 6, left: 6, right: 6, zIndex: 3, display: 'flex', justifyContent: 'space-between', pointerEvents: 'none' }}>
          <button
            onClick={() => setMini(false)}
            style={{ pointerEvents: 'auto', display: 'flex', alignItems: 'center', gap: 5, padding: '4px 8px', borderRadius: 14, border: 'none', cursor: 'pointer', background: 'rgba(0,0,0,0.72)', color: '#fff', fontSize: 11, fontWeight: 700 }}
          >
            <Maximize2 size={12} /> Restore
          </button>
          <button
            onClick={() => { setMini(false); if (onBack) onBack(); }}
            aria-label="Close mini player"
            style={{ pointerEvents: 'auto', display: 'flex', alignItems: 'center', justifyContent: 'center', width: 24, height: 24, borderRadius: 12, border: 'none', cursor: 'pointer', background: 'rgba(0,0,0,0.72)', color: '#fff' }}
          >
            <Trash2 size={12} />
          </button>
        </div>
      )}
      <YoutubePlayer
        videoId={videoId}
        poster={video.thumbnailUrl}
        autoPlay
        nextVideo={related[0] || null}
        related={related}
        onNext={openRelated}
        onEnded={onEnded}
        onError={(e) => showToast((e && e.message) || 'Playback failed')}
      />
    </div>
  );

  if (invalid) {
    return (
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, background: theme.background, color: theme.text, padding: 24, textAlign: 'center' }}>
        <AlertCircle size={34} color={theme.primary} />
        <div style={{ fontSize: 17, fontWeight: 800 }}>This video link is not valid</div>
        <div style={{ fontSize: 13, color: theme.textSecondary }}>A YouTube video id must be 11 characters.</div>
        <button onClick={onBack} style={{ marginTop: 6, padding: '9px 18px', borderRadius: 18, border: 'none', background: theme.primary, color: '#fff', fontWeight: 800, cursor: 'pointer' }}>Back to Home</button>
      </div>
    );
  }

  const actionBtn = {
    display: 'inline-flex', alignItems: 'center', gap: 6, padding: '7px 12px', borderRadius: 18,
    border: `1px solid ${theme.border}`, background: theme.card, color: theme.text,
    fontSize: 12.5, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap',
  };
  const activeAction = { ...actionBtn, background: theme.primary, borderColor: theme.primary, color: '#fff' };

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', background: theme.background, color: theme.text, minHeight: '100vh' }}>
      <header style={{
        position: 'sticky', top: 0, zIndex: 20, display: 'flex', alignItems: 'center', gap: 10,
        padding: '8px 14px', background: theme.panelHeader || theme.background,
        borderBottom: `1px solid ${theme.border}`,
      }}>
        <button onClick={onBack} aria-label="Back" title="Back" style={{ padding: 6, display: 'flex', borderRadius: '50%', color: theme.text }}>
          <ArrowLeft size={22} />
        </button>
        <span style={{ fontSize: 18, fontWeight: 900, color: theme.primary, letterSpacing: 0.2 }}>YouJey</span>
        <div style={{ flex: 1 }} />
        <button
          onClick={() => setTheater((v) => !v)}
          aria-label={theater ? 'Exit theater mode' : 'Theater mode'}
          title={theater ? 'Exit theater mode (T)' : 'Theater mode (T)'}
          style={{ padding: 6, display: 'flex', borderRadius: '50%', color: theater ? theme.primary : theme.text }}
        >
          {theater ? <PanelRightOpen size={20} /> : <PanelRightClose size={20} />}
        </button>
        <button
          onClick={() => setMini((v) => !v)}
          aria-label={mini ? 'Exit mini player' : 'Mini player'}
          title={mini ? 'Exit mini player' : 'Mini player'}
          style={{ padding: 6, display: 'flex', borderRadius: '50%', color: mini ? theme.primary : theme.text }}
        >
          {mini ? <Maximize2 size={20} /> : <Minimize2 size={20} />}
        </button>
      </header>

      <div style={{
        display: 'flex', flexDirection: narrow ? 'column' : 'row', gap: narrow ? 18 : 24,
        width: '100%', maxWidth: 1760, margin: '0 auto', padding: narrow ? '12px 10px 28px' : '20px clamp(14px, 2.5vw, 34px) 40px',
        alignItems: 'flex-start', boxSizing: 'border-box',
      }}>
        <div style={{ flex: '1 1 auto', minWidth: 0, width: '100%' }}>
          {playerBox}

          <h1 style={{ margin: '14px 0 6px', fontSize: narrow ? 16 : 19, lineHeight: 1.3, fontWeight: 800 }}>
            {video.title || 'Loading video…'}
          </h1>

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginBottom: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: '1 1 220px' }}>
              <div style={{ width: 40, height: 40, borderRadius: 20, background: theme.primary, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, flexShrink: 0 }}>
                {(video.channelTitle || 'Y').slice(0, 1).toUpperCase()}
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 14, fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {video.channelTitle || 'Unknown channel'}
                </div>
                <div style={{ fontSize: 11.5, color: theme.textSecondary }}>
                  {video.viewCount ? `${fmtCount(video.viewCount)} views` : 'YouTube'}
                  {video.publishedTime ? ` · ${fmtDate(video.publishedTime)}` : ''}
                </div>
              </div>
            </div>

            <button onClick={toggleSubscribe} style={subscribed ? activeAction : actionBtn}>
              <Bell size={15} /> {subscribed ? 'Subscribed' : 'Subscribe'}
            </button>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <div style={{ display: 'flex', border: `1px solid ${theme.border}`, borderRadius: 18, overflow: 'hidden', background: theme.card }}>
              <button onClick={toggleLike} aria-pressed={liked} aria-label="Like" style={{ ...(liked ? activeAction : actionBtn), border: 'none', borderRadius: 0 }}>
                <ThumbsUp size={15} /> {video.likes ? fmtCount(video.likes) : 'Like'}
              </button>
              <div style={{ width: 1, background: theme.border }} />
              <button onClick={toggleDislike} aria-pressed={disliked} aria-label="Dislike" style={{ ...(disliked ? activeAction : actionBtn), border: 'none', borderRadius: 0 }}>
                <ThumbsDown size={15} />
              </button>
            </div>
            <button onClick={share} style={actionBtn}><Share2 size={15} /> Share</button>
            <button onClick={() => setDownloadOpen(true)} style={actionBtn}><Download size={15} /> Download</button>
            <button onClick={toggleSave} aria-pressed={saved} style={saved ? activeAction : actionBtn}>
              {saved ? <BookmarkCheck size={15} /> : <Bookmark size={15} />} {saved ? 'Saved' : 'Save'}
            </button>
            <div style={{ position: 'relative' }}>
              <button onClick={() => setMoreOpen((v) => !v)} aria-label="More options" title="More options" style={actionBtn}>
                <MoreHorizontal size={16} />
              </button>
              {moreOpen && (
                <div style={{ position: 'absolute', right: 0, top: '110%', zIndex: 15, minWidth: 190, background: theme.card, border: `1px solid ${theme.border}`, borderRadius: 10, boxShadow: theme.shadow, overflow: 'hidden' }}>
                  <button onClick={() => { setMoreOpen(false); toggleSave(); }} style={{ width: '100%', textAlign: 'left', padding: '9px 12px', background: 'none', color: theme.text, fontSize: 12.5 }}>{saved ? 'Remove from Library' : 'Save to Library'}</button>
                  <button onClick={() => { setMoreOpen(false); setTheater((v) => !v); }} style={{ width: '100%', textAlign: 'left', padding: '9px 12px', background: 'none', color: theme.text, fontSize: 12.5 }}>{theater ? 'Exit theater mode' : 'Theater mode'}</button>
                  <button onClick={() => { setMoreOpen(false); setMini((v) => !v); }} style={{ width: '100%', textAlign: 'left', padding: '9px 12px', background: 'none', color: theme.text, fontSize: 12.5 }}>{mini ? 'Exit mini player' : 'Mini player'}</button>
                  <button onClick={() => { setMoreOpen(false); if (onBack) onBack(); }} style={{ width: '100%', textAlign: 'left', padding: '9px 12px', background: 'none', color: theme.text, fontSize: 12.5 }}>Back to Home</button>
                </div>
              )}
            </div>
          </div>

          {error && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 12px', marginBottom: 10, borderRadius: 10, background: theme.inputBg, color: theme.textSecondary, fontSize: 12.5 }}>
              <AlertCircle size={15} color={theme.primary} />
              <span style={{ flex: 1 }}>{error}</span>
              <button onClick={() => setRetryTick((n) => n + 1)} style={{ color: theme.primary, fontWeight: 800, display: 'flex', alignItems: 'center', gap: 4 }}>
                <RotateCcw size={13} /> Retry
              </button>
            </div>
          )}

          {loading && !video.description && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, color: theme.textSecondary, fontSize: 12.5, marginBottom: 8 }}>
              <div className="spinner" style={{ width: 16, height: 16 }} /> Loading details…
            </div>
          )}

          <div style={{ background: theme.card, border: `1px solid ${theme.border}`, borderRadius: 12, padding: '11px 13px' }}>
            <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12.5, fontWeight: 700, color: theme.textSecondary, marginBottom: video.description ? 8 : 0 }}>
              {video.viewCount > 0 && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><Eye size={14} /> {fmtCount(video.viewCount)} views</span>}
              {video.durationSeconds > 0 && <span>{fmtDuration(video.durationSeconds)}</span>}
              {video.publishedTime && <span>{fmtDate(video.publishedTime)}</span>}
            </div>
            {video.description ? (
              <>
                <div style={{
                  whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.55, color: theme.text,
                  display: '-webkit-box', WebkitBoxOrient: 'vertical', overflow: 'hidden',
                  WebkitLineClamp: expanded ? 'unset' : 3,
                }}>
                  {video.description}
                </div>
                {video.description.length > 220 && (
                  <button onClick={() => setExpanded((v) => !v)} style={{ marginTop: 6, color: theme.primary, fontWeight: 800, fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    {expanded ? <><ChevronUp size={14} /> Show less</> : <><ChevronDown size={14} /> Show more</>}
                  </button>
                )}
              </>
            ) : (
              <div style={{ fontSize: 12.5, color: theme.textSecondary }}>No description available.</div>
            )}
          </div>
        </div>

        {!theater && (
          <aside style={{ width: narrow ? '100%' : 372, flex: narrow ? '1 1 auto' : '0 0 372px', minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <span style={{ fontSize: 14, fontWeight: 800 }}>Up next</span>
              {!!related.length && <span style={{ fontSize: 11.5, color: theme.textSecondary }}>{related.length} videos</span>}
            </div>
            {related.length === 0 ? (
              <div style={{ padding: '18px 12px', borderRadius: 10, background: theme.card, border: `1px solid ${theme.border}`, color: theme.textSecondary, fontSize: 12.5 }}>
                No recommendations available for this video.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {related.map((item) => (
                  <button
                    key={item.videoId}
                    onClick={() => openRelated(item)}
                    style={{ display: 'flex', gap: 9, textAlign: 'left', padding: 4, borderRadius: 10, background: 'transparent' }}
                  >
                    <div style={{ position: 'relative', width: 158, minWidth: 158, aspectRatio: '16/9', borderRadius: 8, overflow: 'hidden', background: '#000' }}>
                      <img src={item.thumbnailUrl} alt={item.title} loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      {!!item.durationSeconds && (
                        <span style={{ position: 'absolute', right: 4, bottom: 4, background: 'rgba(0,0,0,0.82)', color: '#fff', borderRadius: 3, padding: '0 4px', fontSize: 10, fontWeight: 700 }}>
                          {fmtDuration(item.durationSeconds)}
                        </span>
                      )}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 12.5, fontWeight: 700, lineHeight: 1.3, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                        {item.title}
                      </div>
                      <div style={{ fontSize: 11, color: theme.textSecondary, marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {item.channelTitle}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </aside>
        )}
      </div>

      {toast && (
        <div role="status" style={{ position: 'fixed', left: '50%', bottom: 24, transform: 'translateX(-50%)', zIndex: 120, padding: '9px 14px', borderRadius: 20, background: 'rgba(10,8,16,0.94)', color: '#fff', fontSize: 12.5, fontWeight: 700, boxShadow: '0 8px 28px rgba(0,0,0,0.5)' }}>
          {toast}
        </div>
      )}

      {downloadOpen && (
        <DownloadMenu
          videoId={videoId}
          title={video.title}
          onClose={() => setDownloadOpen(false)}
        />
      )}
    </div>
  );
}
