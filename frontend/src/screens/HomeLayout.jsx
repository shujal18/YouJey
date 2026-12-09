// YouJey web home layout: YouTube feed (categories + shorts strip + feed grid),
// in-surface Search / Library browser, the full player modal and Settings.
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../services/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import YoutubePlayer from '../components/YoutubePlayer';
import YoutubeBrowse, { addWatchHistory } from '../components/YoutubeBrowse';
import DownloadMenu from '../components/DownloadMenu';
import SettingsScreen from './SettingsScreen';
import ReelsScreen from './ReelsScreen';
import { getRecommendationSeeds, getWatchedVideoIds } from '../services/recommendation';
import { Bookmark, Check, Download, MoreVertical, PlaySquare, Search, Settings, X } from 'lucide-react';

const API = import.meta.env.VITE_API_URL || '';

const FALLBACK_CATEGORIES = [
  { id: 'recommended', label: 'For You' },
  { id: 'music', label: 'Music' },
  { id: 'comedy', label: 'Comedy' },
  { id: 'gaming', label: 'Gaming' },
  { id: 'tech', label: 'Tech' },
  { id: 'news', label: 'News' },
];

const SAVED_KEY = 'youjey_saved_v2';
const FEED_TTL = 5 * 60 * 1000;
const SHORTS_TTL = 10 * 60 * 1000;
const SIGNALS_TTL = 20 * 1000;
const REFRESH_COOLDOWN = 20 * 1000;
const CACHE_CAP = 12;
const SCROLLBAR_HIDE = '::-webkit-scrollbar{display:none}';

let signals = null;
const feedCache = new Map();
const shortsCache = new Map();

function getSaved() {
  try { return JSON.parse(localStorage.getItem(SAVED_KEY) || '[]'); } catch (e) { return []; }
}

function saveList(list) {
  try { localStorage.setItem(SAVED_KEY, JSON.stringify(list)); } catch (e) {}
}

function readCache(map, key) {
  const raw = map.get(key);
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' ? value : null;
  } catch (e) {
    return null;
  }
}

function writeCache(map, key, value) {
  const raw = JSON.stringify(value);
  if (map.get(key) === raw) return;
  map.set(key, raw);
  if (map.size > CACHE_CAP) map.delete(map.keys().next().value);
}

function getSignals(force) {
  const now = Date.now();
  if (!force && signals && now - signals.at < SIGNALS_TTL) return signals;
  signals = { seeds: getRecommendationSeeds(8), watched: getWatchedVideoIds(250), at: now };
  return signals;
}

function invalidateSignals() {
  signals = null;
}

function sanitizeVideoId(videoId) {
  if (!videoId || typeof videoId !== 'string') return null;
  const t = videoId.trim();
  return /^[a-zA-Z0-9_-]{11}$/.test(t) ? t : null;
}

function thumbnailUrlFor(item) {
  if (item && typeof item.thumbnailUrl === 'string' && item.thumbnailUrl.trim()) return item.thumbnailUrl.trim();
  const vid = item && sanitizeVideoId(item.videoId);
  return vid ? `https://i.ytimg.com/vi/${vid}/hqdefault.jpg` : '';
}

function dedupeVideos(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).filter((v) => {
    if (!v || !v.videoId || seen.has(v.videoId)) return false;
    seen.add(v.videoId);
    return true;
  });
}

function fmtDuration(sec) {
  if (!sec) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

export default function HomeLayout() {
  const { token, logout } = useAuth();
  const { theme } = useTheme();
  const [screen, setScreen] = useState('home');
  const [refreshTick, setRefreshTick] = useState(0);

  if (screen === 'settings') {
    return <SettingsScreen onLogout={logout} onBack={() => setScreen('home')} />;
  }

  if (screen === 'shorts') {
    return <ReelsScreen token={token} refreshTick={refreshTick} onBack={() => setScreen('home')} />;
  }

  return (
    <YoutubeHomeScreenInner
      token={token}
      refreshTick={refreshTick}
      onOpenSettings={() => setScreen('settings')}
      onChangeToShorts={() => {
        setRefreshTick((n) => n + 1);
        setScreen('shorts');
      }}
    />
  );
}

const headerBtnStyle = { background: 'none', border: 'none', cursor: 'pointer', padding: 4, display: 'flex', alignItems: 'center' };

function WatchModal({ item, token, onClose, related, onNext }) {
  const { theme } = useTheme();
  const [showDownload, setShowDownload] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const vid = sanitizeVideoId(item.videoId);
  const handleClose = useCallback(() => onClose(), [onClose]);

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 60, display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'rgba(8,5,14,0.72)', padding: 'clamp(8px, 2vw, 20px)',
    }} onClick={handleClose}>
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          display: 'flex', flexDirection: 'column', background: theme.background, borderRadius: 14, overflow: 'hidden',
          width: '100%', maxWidth: 980, maxHeight: 'clamp(88vh, 95vh, 100dvh)', boxShadow: theme.frameShadow,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', padding: '10px 12px', gap: 10, background: theme.panelHeader || theme.background, position: 'relative' }}>
          <button onClick={handleClose} style={headerBtnStyle}><X size={22} color={theme.text} /></button>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: theme.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.title}</div>
            <div style={{ fontSize: 12, color: theme.textSecondary }}>{item.channelTitle}</div>
          </div>

          <div style={{ position: 'relative' }}>
            <button
              onClick={() => setMenuOpen((o) => !o)}
              style={{ width: 38, height: 38, borderRadius: 20, border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', background: theme.panelBg, color: theme.text }}
              aria-label="Video options"
              title="Video options"
            >
              <MoreVertical size={18} />
            </button>
            {menuOpen && (
              <div style={{ position: 'absolute', top: 50, right: 12, minWidth: 190, background: theme.panelBg, borderRadius: 12, overflow: 'hidden', boxShadow: '0 10px 30px rgba(0,0,0,0.5)', border: `1px solid ${theme.border}`, zIndex: 5 }}>
                <button
                  onClick={() => { setMenuOpen(false); if (vid) setShowDownload(true); }}
                  disabled={!vid}
                  style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', border: 'none', cursor: vid ? 'pointer' : 'not-allowed', padding: '12px 14px', fontSize: 13, fontWeight: 600, background: 'transparent', color: theme.text, opacity: vid ? 1 : 0.5 }}
                >
                  <Download size={16} /> Download
                </button>
              </div>
            )}
          </div>
        </div>

        <div style={{ background: '#000', width: '100%', position: 'relative' }}>
          {vid ? (
            <YoutubePlayer videoId={vid} token={token} poster={thumbnailUrlFor(item)} related={related} onNext={onNext} />
          ) : (
            <div style={{ color: theme.textSecondary, textAlign: 'center', padding: 30 }}>Video unavailable</div>
          )}
        </div>

        {showDownload && vid && (
          <DownloadMenu videoId={vid} token={token} title={item.title} onClose={() => setShowDownload(false)} />
        )}
      </div>
    </div>
  );
}

function CategoryChips({ category, onSelect, theme }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, padding: '0 14px' }}>
      {FALLBACK_CATEGORIES.map((c) => {
        const active = c.id === category;
        return (
          <button key={c.id} onClick={() => onSelect(c.id)} style={{
            padding: '6px 13px', borderRadius: 16, border: 'none', cursor: 'pointer',
            background: active ? theme.primary : theme.inputBg,
            color: active ? '#fff' : theme.textSecondary, fontSize: 12, fontWeight: 600,
          }}>
            {c.label}
          </button>
        );
      })}
    </div>
  );
}

const ShortsStrip = memo(function ShortsStrip({ items, onClick, theme }) {
  if (!items.length) return null;
  return (
    <button onClick={onClick} style={{ display: 'block', width: '100%', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left', padding: 0, marginTop: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '0 14px' }}>
        <PlaySquare size={18} color={theme.primary} />
        <span style={{ fontSize: 16, fontWeight: 800, color: theme.text }}>Shorts</span>
        <span style={{ fontSize: 12, color: theme.textSecondary }}>→ watch full screen</span>
      </div>
      <div style={{ display: 'flex', gap: 8, padding: '0 14px', marginTop: 10, overflowX: 'auto', scrollbarWidth: 'none', msOverflowStyle: 'none', WebkitOverflowScrolling: 'touch' }}>
        <style>{SCROLLBAR_HIDE}</style>
        {items.map((s) => (
          <img key={s.videoId} src={thumbnailUrlFor(s)} alt="short" style={{ width: 92, height: 126, borderRadius: 10, objectFit: 'cover', background: '#000', flexShrink: 0 }} loading="lazy" />
        ))}
      </div>
    </button>
  );
});

const FeedCard = memo(function FeedCard({ video, isSaved, onOpen, onToggleSave, theme }) {
  return (
    <div data-yt-card={video.videoId} style={{ cursor: 'pointer' }} onClick={() => onOpen(video)}>
      <div style={{ position: 'relative', width: '100%', aspectRatio: '16/9', borderRadius: 12, overflow: 'hidden', background: '#000', minWidth: 0 }}>
        <img src={thumbnailUrlFor(video)} alt={video.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} loading="lazy" />
        <div style={{ position: 'absolute', right: 6, bottom: 6, background: 'rgba(16,11,26,0.85)', borderRadius: 4, padding: '1px 5px', fontSize: 10, color: '#fff', fontWeight: 700 }}>
          {fmtDuration(video.durationSeconds)}
        </div>
        <button
          onClick={(e) => { e.stopPropagation(); onToggleSave(video); }}
          style={{
            position: 'absolute', left: 6, top: 6, width: 24, height: 24, borderRadius: 12, border: 'none', cursor: 'pointer',
            background: isSaved ? theme.primary : 'rgba(16,11,26,0.7)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
          aria-label="Save for offline"
        >
          {isSaved ? <Check size={14} /> : <Download size={14} />}
        </button>
      </div>
      <div style={{ fontSize: 13, fontWeight: 600, marginTop: 6, padding: '0 2px', color: theme.text, lineHeight: 1.25, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
        {video.title}
      </div>
      <div style={{ fontSize: 11, color: theme.textSecondary, marginTop: 2, padding: '0 2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {video.channelTitle}
      </div>
    </div>
  );
});

function YoutubeHomeScreenInner({ token, refreshTick = 0, onOpenSettings, onChangeToShorts }) {
  const { theme } = useTheme();
  const [category, setCategory] = useState('recommended');
  const [videos, setVideos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState('');
  const [watch, setWatch] = useState(null);
  const [mode, setMode] = useState('home');
  const [browseView, setBrowseView] = useState('search');
  const [shortsStrip, setShortsStrip] = useState([]);
  const [saved, setSaved] = useState(getSaved);
  const nextPageTokenRef = useRef(null);
  const requestIdRef = useRef(0);
  const servedIdsRef = useRef(new Set());
  const recNonceRef = useRef(0);
  const aliveRef = useRef(true);
  const inFlightRef = useRef(new Set());
  const loadMoreInFlightRef = useRef(false);
  const lastScrollAtRef = useRef(0);
  const lastFetchAtRef = useRef(0);
  const refreshTickRef = useRef(refreshTick);
  const shortsTickRef = useRef(refreshTick);
  const shortsFetchedAtRef = useRef(0);
  const shortsInFlightRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      inFlightRef.current.clear();
      loadMoreInFlightRef.current = false;
    };
  }, []);

  const authHeaders = useMemo(() => ({ Authorization: `Bearer ${token}` }), [token]);

  const fetchPage = useCallback(async (cat, pageToken, opts = {}) => {
    if (!aliveRef.current) return;
    const replace = !!opts.replace;
    const background = !!opts.background;
    const key = `${cat}|${pageToken || ''}|${replace ? 'r' : 'p'}`;
    if (inFlightRef.current.has(key)) return;
    inFlightRef.current.add(key);
    try {
      if (replace) requestIdRef.current += 1;
      const reqId = requestIdRef.current;
      try {
        setError('');
        if (replace && !background) setLoading(true);
        else if (!replace) setLoadingMore(true);
        const q = [`category=${encodeURIComponent(cat)}`, `refresh=${opts.refresh ? 'true' : 'false'}`];
        if (pageToken) q.push(`pageToken=${encodeURIComponent(pageToken)}`);
        if (cat === 'recommended') {
          const { seeds, watched } = getSignals(!!opts.refresh);
          const exclude = new Set([...watched, ...servedIdsRef.current]);
          if (seeds.length) q.push(`seeds=${encodeURIComponent(JSON.stringify(seeds))}`);
          if (exclude.size) q.push(`exclude=${encodeURIComponent(JSON.stringify([...exclude].slice(-300)))}`);
          q.push(`nonce=${replace ? recNonceRef.current++ : recNonceRef.current}`);
        }
        const res = await fetch(`${API}/api/youtube/feed?${q.join('&')}`, { headers: authHeaders });
        const data = await res.json();
        if (!aliveRef.current || reqId !== requestIdRef.current) return;
        const page = dedupeVideos(data.videos);
        if (cat === 'recommended') {
          page.forEach((v) => servedIdsRef.current.add(v.videoId));
          if (servedIdsRef.current.size > 400) {
            servedIdsRef.current = new Set([...servedIdsRef.current].slice(-320));
          }
        }
        setVideos((prev) => {
          if (replace) return page;
          const seen = new Set(prev.map((v) => v.videoId));
          return [...prev, ...page.filter((v) => !seen.has(v.videoId))];
        });
        nextPageTokenRef.current = data.nextPageToken || null;
        setHasMore(!!data.hasMore);
        if (data.warning) setError(data.warning);
        if (replace) {
          lastFetchAtRef.current = Date.now();
          writeCache(feedCache, `${token}|${cat}`, {
            videos: page,
            nextPageToken: data.nextPageToken || null,
            hasMore: !!data.hasMore,
            ts: Date.now(),
          });
        }
      } catch (e) {
        if (aliveRef.current && reqId === requestIdRef.current && replace && !background) {
          setError('Could not load the feed right now.');
        }
      } finally {
        if (aliveRef.current && reqId === requestIdRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    } finally {
      inFlightRef.current.delete(key);
    }
  }, [authHeaders, token]);

  useEffect(() => {
    const cached = readCache(feedCache, `${token}|${category}`);
    if (cached && Array.isArray(cached.videos) && cached.videos.length) {
      setVideos(cached.videos);
      nextPageTokenRef.current = cached.nextPageToken || null;
      setHasMore(!!cached.hasMore);
      setLoading(false);
      if (Date.now() - cached.ts < FEED_TTL) return undefined;
      fetchPage(category, null, { replace: true, background: true });
      return undefined;
    }
    fetchPage(category, null, { replace: true });
    return undefined;
  }, [category, fetchPage, token]);

  useEffect(() => {
    if (refreshTick === refreshTickRef.current) return;
    refreshTickRef.current = refreshTick;
    if (Date.now() - lastFetchAtRef.current < REFRESH_COOLDOWN) return;
    invalidateSignals();
    fetchPage(category, null, { replace: true, refresh: true, background: true });
  }, [refreshTick, category, fetchPage]);

  useEffect(() => {
    let active = true;
    const tickChanged = refreshTick !== shortsTickRef.current;
    shortsTickRef.current = refreshTick;
    const cacheKey = `${token}|shorts`;
    (async () => {
      const cached = readCache(shortsCache, cacheKey);
      if (active && cached && Array.isArray(cached.items) && cached.items.length) {
        setShortsStrip(cached.items.slice(0, 8));
        shortsFetchedAtRef.current = cached.ts || Date.now();
      }
      if (!active || !aliveRef.current) return;
      if (!tickChanged && Date.now() - shortsFetchedAtRef.current < SHORTS_TTL) return;
      if (tickChanged && Date.now() - shortsFetchedAtRef.current < REFRESH_COOLDOWN) return;
      if (shortsInFlightRef.current) return;
      shortsInFlightRef.current = true;
      try {
        const { seeds, watched } = getSignals(tickChanged);
        const exclude = new Set([...watched, ...servedIdsRef.current]);
        const q = ['category=trending', 'refresh=false'];
        if (seeds.length) q.push(`seeds=${encodeURIComponent(JSON.stringify(seeds))}`);
        if (exclude.size) q.push(`exclude=${encodeURIComponent(JSON.stringify([...exclude].slice(-300)))}`);
        const res = await fetch(`${API}/api/shorts/feed?${q.join('&')}`, { headers: authHeaders });
        const d = await res.json();
        if (!active || !aliveRef.current || !Array.isArray(d.items)) return;
        const items = d.items.slice(0, 8);
        setShortsStrip(items);
        shortsFetchedAtRef.current = Date.now();
        writeCache(shortsCache, cacheKey, { items, ts: Date.now() });
      } catch (e) {} finally {
        shortsInFlightRef.current = false;
      }
    })();
    return () => { active = false; };
  }, [authHeaders, refreshTick, token]);

  const savedIds = useMemo(() => new Set(saved.map((s) => s.videoId)), [saved]);
  const dlMap = useMemo(() => Object.fromEntries(saved.map((s) => [s.videoId, true])), [saved]);

  const toggleSave = useCallback((v) => {
    const list = getSaved();
    const idx = list.findIndex((x) => x.videoId === v.videoId);
    if (idx >= 0) list.splice(idx, 1); else list.unshift({ videoId: v.videoId, title: v.title, thumbnailUrl: thumbnailUrlFor(v), channelTitle: v.channelTitle, durationSeconds: v.durationSeconds });
    saveList(list);
    setSaved(list);
  }, []);

  const openWatch = useCallback((v) => {
    addWatchHistory(v);
    setWatch(v);
  }, []);

  const openBrowseVideo = useCallback((v) => setWatch(v), []);
  const openNext = useCallback((v) => {
    addWatchHistory(v);
    setWatch(v);
  }, []);
  const closeWatch = useCallback(() => setWatch(null), []);
  const openBrowse = useCallback((view) => { setBrowseView(view); setMode('browse'); }, []);
  const openSearch = useCallback(() => openBrowse('search'), [openBrowse]);
  const openLibrary = useCallback(() => openBrowse('library'), [openBrowse]);

  const loadMore = useCallback(() => {
    if (loadMoreInFlightRef.current || !hasMore || loadingMore || loading) return;
    const pageToken = nextPageTokenRef.current;
    if (!pageToken) return;
    loadMoreInFlightRef.current = true;
    Promise.resolve(fetchPage(category, pageToken, {})).finally(() => {
      loadMoreInFlightRef.current = false;
    });
  }, [hasMore, loadingMore, loading, category, fetchPage]);

  const handleScroll = useCallback((e) => {
    const target = e && e.target;
    if (!target) return;
    const now = Date.now();
    if (now - lastScrollAtRef.current < 120) return;
    lastScrollAtRef.current = now;
    if (target.scrollTop + target.clientHeight >= target.scrollHeight - 300) loadMore();
  }, [loadMore]);

  const retry = useCallback(() => fetchPage(category, null, { replace: true }), [category, fetchPage]);

  if (mode !== 'home') {
    return (
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', background: theme.background, padding: '10px 14px' }}>
        <YoutubeBrowse
          token={token}
          key={browseView}
          initialView={browseView}
          onPlay={openBrowseVideo}
          onDownload={toggleSave}
          dlMap={dlMap}
        />
        {!!watch && (
          <WatchModal item={watch} token={token} onClose={closeWatch} related={videos} onNext={openNext} />
        )}
      </div>
    );
  }

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', overflowX: 'hidden', background: theme.background }}>
      <div style={{ display: 'flex', alignItems: 'center', padding: '10px 14px', background: theme.background }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 21, fontWeight: 900, color: theme.primary, letterSpacing: 0.2 }}>YouJey</div>
          <div style={{ fontSize: 11, color: theme.textSecondary }}>YouTube inside</div>
        </div>
        <button onClick={openSearch} style={headerBtnStyle} title="Search">
          <Search size={21} color={theme.primary} />
        </button>
        <button onClick={openLibrary} style={{ ...headerBtnStyle, marginLeft: 12 }} title="Library">
          <Bookmark size={20} color={theme.primary} />
        </button>
        <button onClick={onOpenSettings} style={{ ...headerBtnStyle, marginLeft: 12 }} title="Settings">
          <Settings size={20} color={theme.primary} />
        </button>
      </div>

      {loading && videos.length === 0 ? (
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div className="spinner" style={{ width: 34, height: 34, border: '3px solid rgba(255,255,255,0.2)', borderTopColor: theme.primary, borderRadius: '50%' }} />
        </div>
      ) : error && videos.length === 0 ? (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', color: theme.textSecondary, padding: 30, textAlign: 'center' }}>
          {error}
          <button onClick={retry} style={{ marginTop: 14, color: theme.primary, fontWeight: 700, background: 'none', border: 'none', cursor: 'pointer' }}>Retry</button>
        </div>
      ) : (
        <div
          style={{ flex: 1, overflowY: 'auto', paddingBottom: 12 }}
          onScroll={handleScroll}
        >
          <CategoryChips category={category} onSelect={setCategory} theme={theme} />

          <ShortsStrip items={shortsStrip} onClick={onChangeToShorts} theme={theme} />

          <div style={{ fontSize: 15, fontWeight: 800, margin: '16px 14px 8px', color: theme.text }}>
            {category === 'recommended' ? 'Recommended for you' : `${FALLBACK_CATEGORIES.find((c) => c.id === category)?.label || ''} videos`}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, padding: '0 8px' }}>
            {videos.map((v) => (
              <FeedCard key={v.videoId} video={v} isSaved={savedIds.has(v.videoId)} onOpen={openWatch} onToggleSave={toggleSave} theme={theme} />
            ))}
          </div>

          {loadingMore && (
            <div style={{ display: 'flex', justifyContent: 'center', padding: 14 }}>
              <div className="spinner" style={{ width: 24, height: 24, border: '3px solid rgba(255,255,255,0.2)', borderTopColor: theme.primary, borderRadius: '50%' }} />
            </div>
          )}
        </div>
      )}

      {!!watch && (
        <WatchModal item={watch} token={token} onClose={closeWatch} related={videos} onNext={openNext} />
      )}
    </div>
  );
}
