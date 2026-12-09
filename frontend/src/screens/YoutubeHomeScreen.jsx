// YouTube surface container: Home feed (categories + shorts strip + continue
// watching + subscriptions), in-surface Search / Channel / Playlist / Library
// sub-screens and the full player modal.
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from '../theme/ThemeContext';
import YoutubePlayer from '../components/YoutubePlayer';
import YoutubeBrowse from '../components/YoutubeBrowse';
import DownloadMenu from '../components/DownloadMenu';
import { getRecommendationSeeds, getWatchedVideoIds } from '../services/recommendation';
import { addWatchHistory } from '../components/YoutubeBrowse';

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
const quickReactions = ['😂', '🔥', '❤️', '👍', '😮', '👏'];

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

const CategoryChips = memo(function CategoryChips({ category, onSelect, theme }) {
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
});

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
  const nextPageTokenRef = useRef(null);
  const [error, setError] = useState('');
  const [shortsStrip, setShortsStrip] = useState([]);
  const [dlMap, setDlMap] = useState({});
  const [subFeed, setSubFeed] = useState([]);
  const [snap, setSnap] = useState(null);
  const [categories] = useState(FALLBACK_CATEGORIES);
  const [headerReady, setHeaderReady] = useState(false);
  const [shortsSignalTick, setShortsSignalTick] = useState(0);

  const requestIdRef = useRef(0);
  const nonceRef = useRef(0);
  const aliveRef = useRef(true);
  const inFlightRef = useRef(new Set());
  const cacheWritesRef = useRef(new Map());
  const dlSigRef = useRef('');
  const snapSigRef = useRef('');
  const refreshTickRef = useRef(refreshTick);
  const shortsTickRef = useRef(refreshTick);
  const shortsSignalTickRef = useRef(shortsSignalTick);
  const shortsAuthRef = useRef(null);
  const shortsFetchedAtRef = useRef(0);
  const shortsInFlightRef = useRef(false);
  const subTickRef = useRef(refreshTick);
  const subAuthRef = useRef(null);
  const subKeyRef = useRef(null);
  const subFetchedAtRef = useRef(0);
  const subInFlightRef = useRef(false);
  const subLoadedRef = useRef(false);
  const loadMoreInFlightRef = useRef(false);
  const lastInitialWatchRef = useRef(null);
  const recChangedRef = useRef({ timer: null, lastRun: 0 });

  const [view, setView] = useState('home');
  const [channelRoute, setChannelRoute] = useState(null);
  const [playlistRoute, setPlaylistRoute] = useState(null);
  const [watch, setWatch] = useState(null);
  const backStateRef = useRef({ watch, view });
  backStateRef.current = { watch, view };

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      inFlightRef.current.clear();
      shortsInFlightRef.current = false;
      subInFlightRef.current = false;
      loadMoreInFlightRef.current = false;
      flushWatchWrites();
    };
  }, []);

  useEffect(() => {
    if (typeof registerBackHandler !== 'function') return undefined;
    const onBack = () => {
      const state = backStateRef.current;
      if (state.watch) {
        setWatch(null);
        return true;
      }
      if (state.view !== 'home') {
        setView('home');
        return true;
      }
      return false;
    };
    registerBackHandler(onBack);
    return () => {
      if (typeof registerBackHandler === 'function') registerBackHandler(null);
    };
  }, [registerBackHandler]);

  useEffect(() => {
    let cancelled = false;
    const show = () => { if (!cancelled && aliveRef.current) setHeaderReady(true); };
    if (Platform.OS === 'ios' || Platform.OS === 'android') {
      const handle = InteractionManager.runAfterInteractions(show);
      return () => {
        cancelled = true;
        if (handle && typeof handle.cancel === 'function') handle.cancel();
      };
    }
    const timer = setTimeout(show, 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, []);

  const authHeaders = useMemo(() => ({ Authorization: `Bearer ${token}` }), [token]);

  useEffect(() => subscribe((list) => {
    const m = {};
    list.forEach((e) => {
      if (e.status === 'done' || e.status === 'downloading' || e.status === 'resolving' || e.status === 'error') {
        m[`${e.videoId}:${e.kind || 'video'}`] = e;
      }
    });
    const sig = JSON.stringify(m);
    if (sig === dlSigRef.current) return;
    dlSigRef.current = sig;
    if (aliveRef.current) setDlMap(m);
  }), []);

  const updateSnap = useCallback((next) => {
    const value = next || {};
    const sig = JSON.stringify([
      (value.history || []).slice(0, 10).map((h) => h.videoId),
      (value.subs || []).map((s) => s.channelId),
    ]);
    if (sig === snapSigRef.current) return;
    snapSigRef.current = sig;
    setSnap(next);
  }, []);

  useEffect(() => {
    initLibrary().then(() => {
      if (aliveRef.current) updateSnap(storeSnapshot());
    }).catch(() => {});
    const unsub = subscribeLibrary((next) => {
      if (aliveRef.current) updateSnap(next);
    });
    return () => { unsub(); };
  }, [updateSnap]);

  const fetchPage = useCallback(
    async (cat, pageToken, opts = {}) => {
      if (!aliveRef.current) return;
      const replace = !!opts.replace;
      const background = !!opts.background;
      const force = !!opts.force;
      const key = `${cat}|${pageToken || ''}|${replace ? 'r' : 'p'}|${force ? 'f' : ''}`;
      if (inFlightRef.current.has(key)) return;
      inFlightRef.current.add(key);
      try {
        if (replace) requestIdRef.current += 1;
        if (force) nonceRef.current += 1;
        const reqId = requestIdRef.current;
        try {
          if (aliveRef.current) {
            setError('');
            if (replace && !background) setLoading(true);
            else if (!replace) setLoadingMore(true);
          }
          const q = [`category=${encodeURIComponent(cat)}`, `refresh=${force ? 'true' : 'false'}`];
          if (pageToken) q.push(`pageToken=${encodeURIComponent(pageToken)}`);
          if (cat === 'recommended') {
            const { seeds, watched } = await getSignals();
            if (seeds.length) q.push(`seeds=${encodeURIComponent(JSON.stringify(seeds))}`);
            if (watched.length) q.push(`exclude=${encodeURIComponent(JSON.stringify(watched))}`);
            q.push(`nonce=${nonceRef.current}`);
          }
          const res = await fetch(`${SERVER_URL}/api/youtube/feed?${q.join('&')}`, { headers: authHeaders });
          const data = await res.json();
          if (!aliveRef.current || reqId !== requestIdRef.current) return;
          const nextVideos = replace ? (data.videos || []) : null;
          setVideos((prev) => (replace ? (data.videos || []) : [...prev, ...(data.videos || [])]));
          nextPageTokenRef.current = data.nextPageToken || null;
          setHasMore(!!data.hasMore);
          if (data.videos && data.videos.length === 0 && !replace) setHasMore(false);
          if (data.warning) setError(data.warning);
          if (replace) {
            const cacheKey = `${FEED_CACHE_KEY}_${cat}`;
            const payload = JSON.stringify({
              videos: nextVideos || [],
              nextPageToken: data.nextPageToken || null,
              hasMore: !!data.hasMore,
              ts: Date.now(),
            });
            if (rememberWrite(cacheWritesRef, cacheKey, payload)) {
              await writeStored(cacheKey, payload);
            }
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
    },
    [authHeaders]
  );

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const raw = await readStored(`${FEED_CACHE_KEY}_${category}`);
        if (!active || !aliveRef.current) return;
        const cached = parseCache(raw);
        if (cached && Array.isArray(cached.videos) && cached.videos.length) {
          setVideos(cached.videos);
          nextPageTokenRef.current = cached.nextPageToken || null;
          setHasMore(!!cached.hasMore);
          setLoading(false);
          if (isFresh(cached.ts, FEED_CACHE_TTL)) return;
          fetchPage(category, null, { replace: true, background: true });
          return;
        }
      } catch (e) {}
      if (active && aliveRef.current) fetchPage(category, null, { replace: true });
    })();
    return () => { active = false; };
  }, [category, fetchPage]);

  useEffect(() => {
    if (refreshTick === refreshTickRef.current) return;
    refreshTickRef.current = refreshTick;
    fetchPage(category, null, { replace: true, background: true });
  }, [refreshTick, category, fetchPage]);

  useEffect(() => {
    let cancelled = false;
    const show = () => { if (!cancelled && aliveRef.current) setHeaderReady(true); };
    if (Platform.OS === 'ios' || Platform.OS === 'android') {
      const handle = InteractionManager.runAfterInteractions(show);
      return () => {
        cancelled = true;
        if (handle && typeof handle.cancel === 'function') handle.cancel();
      };
    }
    const timer = setTimeout(show, 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, []);

  const recChangedHandler = useCallback(() => {
    if (!aliveRef.current) return;
    if (category === 'recommended') fetchPage(category, null, { replace: true, background: true });
    setShortsSignalTick((tick) => tick + 1);
  }, [category, fetchPage]);

  useEffect(() => {
    const unsub = subscribeRecommendationChanged(recChangedHandler);
    return () => {
      unsub();
      if (recChangedRef.current.timer) clearTimeout(recChangedRef.current.timer);
      recChangedRef.current.timer = null;
    };
  }, [category, fetchPage]);

  useEffect(() => {
    let active = true;
    const authChanged = shortsAuthRef.current !== null && shortsAuthRef.current !== authHeaders;
    shortsAuthRef.current = authHeaders;
    const tickChanged = refreshTick !== shortsTickRef.current;
    const forced = tickChanged || authChanged;
    shortsTickRef.current = refreshTick;
    shortsSignalTickRef.current = shortsSignalTick;
    (async () => {
      try {
        const raw = await readStored(STRIP_CACHE_KEY);
        const cached = parseCache(raw);
        if (active && aliveRef.current && Array.isArray(cached?.items)) {
          setShortsStrip(cached.items.slice(0, MAX_STRIP));
          shortsFetchedAtRef.current = cached.ts || Date.now();
        }
      } catch (e) {}
      if (!active || !aliveRef.current) return;
      if (!forced && Date.now() - shortsFetchedAtRef.current < STRIP_CACHE_TTL) return;
      if (shortsInFlightRef.current) return;
      shortsInFlightRef.current = true;
      try {
        const { seeds, watched } = await getSignals();
        const q = ['category=trending', 'refresh=false'];
        if (seeds.length) q.push(`seeds=${encodeURIComponent(JSON.stringify(seeds))}`);
        if (watched.length) q.push(`exclude=${encodeURIComponent(JSON.stringify(watched))}`);
        const res = await fetch(`${SERVER_URL}/api/shorts/feed?${q.join('&')}`, { headers: authHeaders });
        const d = await res.json();
        if (!active || !aliveRef.current || !Array.isArray(d.items)) return;
        const items = d.items.slice(0, MAX_STRIP);
        setShortsStrip(items);
        shortsFetchedAtRef.current = Date.now();
        const payload = JSON.stringify({ items, ts: Date.now() });
        if (rememberWrite(cacheWritesRef, STRIP_CACHE_KEY, payload)) {
          await writeStored(STRIP_CACHE_KEY, payload);
        }
      } catch (e) {} finally {
        shortsInFlightRef.current = false;
      }
    })();
    return () => { active = false; };
  }, [authHeaders, refreshTick, shortsSignalTick]);

  const subIdsKey = useMemo(() => {
    const ids = (snap?.subs || []).map((s) => s.channelId).filter(Boolean).slice(0, MAX_SUB_IDS);
    return [...new Set(ids)].sort().join(',');
  }, [snap]);

  useEffect(() => {
    if (!subIdsKey) {
      setSubFeed([]);
      return undefined;
    }
    let active = true;
    const authChanged = subAuthRef.current !== null && subAuthRef.current !== authHeaders;
    subAuthRef.current = authHeaders;
    const keyChanged = subKeyRef.current !== null && subKeyRef.current !== subIdsKey;
    subKeyRef.current = subIdsKey;
    const tickChanged = refreshTick !== subTickRef.current;
    subTickRef.current = refreshTick;
    const forced = authChanged || keyChanged || tickChanged;
    (async () => {
      if (!subLoadedRef.current) {
        subLoadedRef.current = true;
        try {
          const raw = await readStored(SUBFEED_CACHE_KEY);
          const cached = parseCache(raw);
          if (active && aliveRef.current && Array.isArray(cached?.items)) {
            setSubFeed(cached.items);
            subFetchedAtRef.current = cached.ts || Date.now();
          }
        } catch (e) {}
      }
      if (!active || !aliveRef.current) return;
      if (!forced && Date.now() - subFetchedAtRef.current < SUBFEED_TTL) return;
      if (forced && !keyChanged && !authChanged && Date.now() - subFetchedAtRef.current < REFRESH_COOLDOWN) return;
      if (subInFlightRef.current) return;
      subInFlightRef.current = true;
      try {
        const res = await fetch(`${SERVER_URL}/api/yt/subfeed?channels=${encodeURIComponent(subIdsKey)}&per=4&cap=20`, { headers: authHeaders });
        const d = res.ok ? await res.json() : { items: [] };
        if (!active || !aliveRef.current) return;
        const items = d.items || [];
        setSubFeed(items);
        subFetchedAtRef.current = Date.now();
        const payload = JSON.stringify({ items, ts: Date.now() });
        if (rememberWrite(cacheWritesRef, SUBFEED_CACHE_KEY, payload)) {
          await writeStored(SUBFEED_CACHE_KEY, payload);
        }
      } catch (e) {} finally {
        subInFlightRef.current = false;
      }
    })();
    return () => { active = false; };
  }, [subIdsKey, authHeaders, refreshTick]);

  const loadMore = useCallback(() => {
    if (loadMoreInFlightRef.current || !hasMore || loadingMore || loading) return;
    const pageToken = nextPageTokenRef.current;
    if (!pageToken) return;
    loadMoreInFlightRef.current = true;
    Promise.resolve(fetchPage(category, pageToken, {})).finally(() => {
      loadMoreInFlightRef.current = false;
    });
  }, [hasMore, loadingMore, loading, category, fetchPage]);

  const startDownload = useCallback((v, opts) => {
    console.log('[Download] enqueue', v.videoId);
    enqueue(v, opts).catch(() => {});
  }, []);

  const openWatch = useCallback((item) => {
    setWatch(item);
    if (item && item.videoId) {
      recordWatched({
        videoId: item.videoId,
        title: item.title || '',
        channelTitle: item.channelTitle || '',
        thumbnailUrl: item.thumbnailUrl || '',
        durationSeconds: item.durationSeconds || 0,
      }).catch(() => {});
    }
  }, []);

  const closeWatch = useCallback(() => setWatch(null), []);
  const goHome = useCallback(() => setView('home'), []);
  const goSearch = useCallback(() => setView('search'), []);
  const goLibrary = useCallback(() => setView('library'), []);

  const openChannel = useCallback((item) => {
    setChannelRoute(item && (item.channelId || item.channelTitle) ? {
      channelId: item.channelId || '',
      channelTitle: item.channelTitle || item.title || '',
      avatar: item.avatar || item.thumbnailUrl || '',
    } : item);
    setView('channel');
  }, []);

  const openPlaylist = useCallback((pl) => {
    const route = typeof pl === 'string' ? { playlistId: pl } : pl;
    setPlaylistRoute(route);
    setView('playlist');
  }, []);

  const sub =
    view === 'search' ? (
      <YoutubeSearchScreen
        token={token}
        onBack={goHome}
        onPlay={openWatch}
        onOpenChannel={openChannel}
        onOpenPlaylist={openPlaylist}
        dlMap={dlMap}
      />
    ) : view === 'channel' && channelRoute ? (
      <YoutubeChannelScreen
        token={token}
        channelId={channelRoute.channelId}
        onBack={goHome}
        onPlay={openWatch}
        onOpenPlaylist={openPlaylist}
        dlMap={dlMap}
      />
    ) : view === 'playlist' && playlistRoute ? (
      <YoutubePlaylistScreen
        token={token}
        playlist={playlistRoute}
        onBack={goHome}
        onPlay={openWatch}
        onOpenChannel={openChannel}
        dlMap={dlMap}
      />
    ) : view === 'library' ? (
      <YoutubeLibraryScreen
        token={token}
        onBack={goHome}
        onPlay={openWatch}
        onOpenChannel={openChannel}
        onOpenPlaylist={openPlaylist}
        dlMap={dlMap}
        onDownload={startDownload}
      />
    ) : null;

  const { width } = useWindowDimensions();
  const cardW = (width - 32 - 12) / 2;
  const historyArr = useMemo(() => (snap?.history || []).slice(0, 10), [snap]);
  const subsArr = useMemo(() => (snap?.subs || []).slice(0, 12), [snap]);
  const sectionLabel = useMemo(() => {
    const label = categories.find((c) => c.id === category)?.label || 'Recommended for you';
    return label === 'Recommended for you' ? label : `${label} videos`;
  }, [categories, category]);

  const videoKey = useCallback((v) => v.videoId, []);
  const renderVideoCard = useCallback(({ item }) => (
    <VideoCard item={item} width={cardW} dlMap={dlMap} onPress={openWatch} onDownload={startDownload} />
  ), [cardW, dlMap, openWatch, startDownload]);

  const renderHistoryItem = useCallback(({ item }) => (
    <TouchableOpacity style={{ width: 140 }} activeOpacity={0.85} onPress={() => openWatch(item)}>
      <Image source={{ uri: thumbUrl(item) }} style={styles.continueThumb} resizeMode="cover" />
      <Text style={{ color: theme.text, fontSize: fs(12), fontWeight: '600', marginTop: 4 }} numberOfLines={2}>{item.title}</Text>
    </TouchableOpacity>
  ), [theme.text, openWatch]);

  const renderSubscription = useCallback(({ item }) => (
    <TouchableOpacity style={{ width: 64, alignItems: 'center' }} activeOpacity={0.85} onPress={() => openChannel(item)}>
      {item.avatar ? (
        <Image source={{ uri: item.avatar }} style={styles.subAvatar} resizeMode="cover" />
      ) : (
        <View style={[styles.subAvatar, { backgroundColor: theme.inputBg, alignItems: 'center', justifyContent: 'center' }]}>
          <Icon name="person" size={22} color={theme.textSecondary} />
        </View>
      )}
      <Text style={{ color: theme.textSecondary, fontSize: fs(10), marginTop: 4, textAlign: 'center' }} numberOfLines={2}>
        {item.channelTitle || item.title}
      </Text>
    </TouchableOpacity>
  ), [openChannel, theme.inputBg, theme.textSecondary]);

  const renderSubFeedItem = useCallback(({ item }) => (
    <VideoCard item={item} width={200} dlMap={dlMap} onPress={openWatch} onDownload={startDownload} showChannel />
  ), [dlMap, openWatch, startDownload]);

  const listHeader = useMemo(() => (
    <View>
      {headerReady && historyArr.length > 0 && (
        <View style={styles.strip}>
          <Text style={[styles.stripTitle, { color: theme.text }]}>Continue watching</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.stripContent}>
            {historyArr.map((h) => <React.Fragment key={h.videoId}>{renderHistoryItem({ item: h })}</React.Fragment>)}
          </ScrollView>
        </View>
      )}

      {headerReady && subsArr.length > 0 && (
        <View style={styles.strip}>
          <Text style={[styles.stripTitle, { color: theme.text }]}>Subscriptions</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.subsContent}>
            {subsArr.map((s) => <React.Fragment key={s.channelId}>{renderSubscription({ item: s })}</React.Fragment>)}
          </ScrollView>
        </View>
      )}

      {headerReady && subFeed.length > 0 && (
        <View style={styles.strip}>
          <Text style={[styles.stripTitle, { color: theme.text }]}>New from your subscriptions</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.stripContent}>
            {subFeed.map((v) => <React.Fragment key={v.videoId}>{renderSubFeedItem({ item: v })}</React.Fragment>)}
          </ScrollView>
        </View>
      )}

      {headerReady && shortsStrip.length > 0 && (
        <TouchableOpacity onPress={onChangeToShorts} activeOpacity={0.85}>
          <View style={[styles.shortsHeaderRow, { marginTop: 6 }]}>
            <Icon name="play-circle" size={18} color={theme.primary} />
            <Text style={[styles.shortsHeader, { color: theme.text }]}>Shorts</Text>
            <Text style={{ color: theme.textSecondary, fontSize: fs(12) }}>→ watch full screen</Text>
          </View>
          <View style={styles.shortsRow}>
            {shortsStrip.map((s) => (
              <Image key={s.videoId} source={{ uri: thumbUrl(s) }} style={styles.shortsThumb} resizeMode="cover" />
            ))}
          </View>
        </TouchableOpacity>
      )}
      <Text style={[styles.sectionTitle, { color: theme.text }]}>{sectionLabel}</Text>
    </View>
  ), [headerReady, historyArr, subsArr, subFeed, shortsStrip, theme, onChangeToShorts, sectionLabel, renderHistoryItem, renderSubscription, renderSubFeedItem]);

  const emptyComponent = useMemo(() => (
    !loading ? (
      <Text style={{ color: theme.textSecondary, textAlign: 'center', marginTop: 30 }}>No videos yet.</Text>
    ) : null
  ), [loading, theme.textSecondary]);

  const footerComponent = useMemo(() => (
    loadingMore ? <ActivityIndicator color={theme.primary} style={{ marginVertical: 16 }} /> : null
  ), [loadingMore, theme.primary]);

  const retry = useCallback(() => fetchPage(category, null, { replace: true, force: true }), [category, fetchPage]);

  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      {sub ? (
        sub
      ) : (
        <>
          <View style={[styles.header, { backgroundColor: theme.background }]}>
            <TouchableOpacity onPress={goHome} style={[styles.headerBtn, { marginRight: 8 }]} accessibilityLabel="Home">
              <Icon name="home-outline" size={24} color={theme.primary} />
            </TouchableOpacity>
            <View style={{ flex: 1 }}>
              <Text style={[styles.brand, { color: theme.primary }]}>YouJey</Text>
              <Text style={[styles.tagline, { color: theme.textSecondary }]}>YouTube inside</Text>
            </View>
            <TouchableOpacity onPress={goSearch} style={styles.headerBtn}>
              <Icon name="search" size={22} color={theme.primary} />
            </TouchableOpacity>
            <TouchableOpacity onPress={goLibrary} style={[styles.headerBtn, { marginLeft: 12 }]}>
              <Icon name="library-outline" size={22} color={theme.primary} />
            </TouchableOpacity>
            <TouchableOpacity onPress={goHome} style={[styles.headerBtn, { marginLeft: 12 }]}>
              <Icon name="grid-outline" size={22} color={theme.primary} />
            </TouchableOpacity>
            <TouchableOpacity onPress={onOpenSettings} style={[styles.headerBtn, { marginLeft: 12 }]}>
              <Icon name="settings-outline" size={22} color={theme.primary} />
            </TouchableOpacity>
          </View>

          {loading && videos.length === 0 ? (
            <View style={styles.center}>
              <ActivityIndicator color={theme.primary} />
            </View>
          ) : error && videos.length === 0 ? (
            <View style={styles.center}>
              <Text style={{ color: theme.textSecondary, paddingHorizontal: 30, textAlign: 'center' }}>{error}</Text>
              <TouchableOpacity style={styles.retry} onPress={retry}>
                <Text style={{ color: theme.primary, fontWeight: '700' }}>Retry</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <FlatList
              data={videos}
              keyExtractor={videoKey}
              numColumns={2}
              columnWrapperStyle={styles.row}
              renderItem={renderVideoCard}
              initialNumToRender={12}
              maxToRenderPerBatch={8}
              updateCellsBatchingPeriod={30}
              windowSize={7}
              removeClippedSubviews={Platform.OS === 'android'}
              onEndReached={loadMore}
              onEndReachedThreshold={0.5}
              ListHeaderComponent={listHeader}
              ListEmptyComponent={emptyComponent}
              ListFooterComponent={footerComponent}
              contentContainerStyle={styles.feedContent}
              showsVerticalScrollIndicator={false}
            />
          )}
        </>
      )}

      {!!watch && (
        <YoutubePlayerModal
          item={watch}
          authHeaders={authHeaders}
          token={token}
          onClose={closeWatch}
          onOpenChannel={openChannel}
          onOpenPlaylist={openPlaylist}
          dlMap={dlMap}
          onDownload={startDownload}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 8,
  },
  brand: { fontSize: fs(22), fontWeight: '900', letterSpacing: 0.2 },
  tagline: { fontSize: fs(11), marginTop: -1 },
  headerBtn: { padding: 4 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  retry: { marginTop: 14, paddingHorizontal: 20, paddingVertical: 8, borderRadius: 18 },
  strip: { marginTop: 18 },
  stripTitle: { fontSize: fs(15), fontWeight: '800', marginBottom: 10, paddingHorizontal: 16 },
  stripContent: { paddingHorizontal: 16, gap: 10 },
  subsContent: { paddingHorizontal: 16, gap: 14 },
  continueThumb: { width: 140, height: 79, borderRadius: 10, backgroundColor: '#000' },
  subAvatar: { width: 58, height: 58, borderRadius: 29, backgroundColor: '#000' },
  sectionTitle: { fontSize: fs(15), fontWeight: '800', marginHorizontal: 16, marginTop: 16, marginBottom: 8 },
  row: { gap: 12, marginBottom: 12 },
  feedContent: { paddingHorizontal: 16, paddingBottom: 12 },
  shortsHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16 },
  shortsHeader: { fontSize: fs(16), fontWeight: '800' },
  shortsRow: { flexDirection: 'row', paddingHorizontal: 16, marginTop: 10, gap: 8 },
  shortsThumb: { width: 92, height: 126, borderRadius: 10, backgroundColor: '#000' },
});

// Remove the old YouJey brand reference from header
// Brand now shows "YouJey" instead of "YouJey"