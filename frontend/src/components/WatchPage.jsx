import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from '../theme/ThemeContext';
import YoutubePlayer from '../components/YoutubePlayer';
import { Bookmark, Check, Download, MoreVertical, PlaySquare, Search, Settings, X, SlidersHorizontal } from 'lucide-react';

const API = import.meta.env.VITE_API_URL || '';

function fmtDuration(sec) {
  if (!sec) return '';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// URL routing: support /watch?v=VIDEO_ID and ?v=VIDEO_ID and back/forward
// ---------------------------------------------------------------------------

function useWatchPage(initialVideoId) {
  const { theme } = useTheme();
  const [playing, setPlaying] = useState(false);
  const [video, setVideo] = useState(null);
  const [related, setRelated] = useState([]);
  const [nextVideo, setNextVideo] = useState(null);
  const [history, setHistory] = useState([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const playerRef = useRef(null);
  const mountedRef = useRef(false);

  // Sync videoId from URL query string or history on mount
  useEffect(() => {
    function getVideoIdFromUrl() {
      try {
        const params = new URLSearchParams(window.location.search);
        const qv = params.get('v');
        if (qv) return qv;
        // Check pathname /watch/:id
        const m = window.location.pathname.match(/\/watch\/([a-zA-Z0-9_-]{11})/);
        if (m) return m[1];
      } catch (e) {}
      return initialVideoId;
    }

    // Run once on mount to capture the initial URL videoId
    const vid = getVideoIdFromUrl();
    if (vid && (!video || video.videoId !== vid)) {
      setVideo({ videoId: vid, title: '', channelTitle: '', durationSeconds: 0, thumbnailUrl: 'https://i.ytimg.com/vi/' + vid + '/hqdefault.jpg' });
    }
  }, [initialVideoId]);

  // History sync: push state on navigate, replace on back/forward
  useEffect(() => {
    const handlePop = (e) => {
      const state = e.state || {};
      // If we have a state object with videoId, restore it
      if (state.videoId) {
        setVideo(state.video);
        setPlaying(state.playing);
        setRelated(state.related);
        setNextVideo(state.nextVideo);
        setHistoryIdx(state.idx);
      } else {
        // No state — just restore what was in history
        const list = history;
        const idx = historyIdx - 1;
        if (idx >= 0 && idx < list.length) {
          const item = list[idx];
          setVideo(item);
          setPlaying(item ? item._playing || false : false);
          setHistoryIdx(idx);
        } else {
          setVideo(null);
          setPlaying(false);
          setHistoryIdx(-1);
        }
      }
    };
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, [history, historyIdx]);

  // Persist playing state into history when video changes
  useEffect(() => {
    if (!video) return;
    // record current position into history
    const list = [...history];
    // remove any entry at or after current index (new video pushes forward)
    const clean = list.slice(0, Math.max(0, historyIdx + 1));
    clean.push({ videoId: video.videoId, title: video.title || '', _playing: playing, at: Date.now() });
    if (clean.length > 60) clean.splice(0, clean.length - 60);
    setHistory(clean);
    setHistoryIdx(clean.length - 1);

    // update URL
    const params = new URLSearchParams();
    params.set('v', video.videoId);
    const newUrl = `${window.location.pathname}?${params.toString()}`;
    // Replace history so back goes to previous video
    try {
      window.history.replaceState({ videoId: video.videoId, playing, related, nextVideo }, '', newUrl);
    } catch (e) {}

    // Also ensure forward clears
    try {
      window.history.forward();
    } catch (e) {}
  }, [video, playing, history, historyIdx]);

  const openWatch = useCallback((v) => {
    setVideo(v);
    setPlaying(true);
    // already handled by the effect above which sets URL + history
  }, []);

  const closeWatch = useCallback(() => {
    setVideo(null);
    setPlaying(false);
    setRelated([]);
    setNextVideo(null);
    // When closing, we pop to the previous video if any, or just clear
    try {
      window.history.back();
    } catch (e) {}
  }, []);

  const loadRelated = useCallback(async (videoId) => {
    try {
      const res = await fetch(`${API}/api/yt/related/${videoId}`, {
        headers: { 'Accept': 'application/json' },
      });
      if (!res.ok) return;
      const data = await res.json();
      // data may be { related: [...] } from videoInfo
      const items = (data && data.related) || (data && data.items) || [];
      const cap = items.length || 0;
      const arr = items.slice(0, Math.min(cap, 8));
      setRelated(arr);
      // also set next video candidate from first related
      if (arr.length) setNextVideo({ videoId: arr[0].videoId, title: arr[0].title || 'Next video', channelTitle: arr[0].channelTitle || '' });
      else setNextVideo(null);
    } catch (e) {
      console.error('watch:related error', e.message);
      setRelated([]);
      setNextVideo(null);
    }
  }, [API]);

  // initial load - fetch related videos
  useEffect(() => {
    if (video && video.videoId) {
      loadRelated(video.videoId).catch(() => {});
    }
  }, [video, loadRelated]);

  // ✅ FIX: Ensure player plays when video changes AND player is mounted
  // This effect runs after the component mounts and whenever video/playing changes
  useEffect(() => {
    if (playerRef.current && playing && video && video.videoId) {
      // Small delay to ensure player is fully initialized
      const delay = mountedRef.current ? 0 : 100;
      const timer = setTimeout(() => {
        if (playerRef.current && playing && video && video.videoId) {
          playerRef.current.play().catch(() => {});
        }
      }, delay);
      return () => clearTimeout(timer);
    }
  }, [playing, video, videoId]);

  // Track when player component mounts
  useEffect(() => {
    mountedRef.current = playerRef.current !== null;
    // Reset after next cycle
    const tid = setTimeout(() => { mountedRef.current = false; }, 2000);
    return () => clearTimeout(tid);
  }, [playerRef.current]);

  // --- recommended video click handler ---
  const onPlayRelated = useCallback((v) => {
    setVideo(v);
    setPlaying(true);
    setHistoryIdx(-1); // new video, reset history stack forward
  }, []);

  return {
    playing, setPlaying, video, setVideo, related, setRelated, nextVideo, setNextVideo,
    playerRef, openWatch, closeWatch, history, historyIdx, setHistory, setHistoryIdx,
  };
}

const WatchPage = ({ initialVideoId }) => {
  const { theme } = useTheme();
  const {
    playing, video, related, nextVideo,
    playerRef, openWatch, closeWatch,
    history, historyIdx, setHistory, setHistoryIdx,
  } = useWatchPage(initialVideoId);

  if (!video || !video.videoId) {
    return null; // will render a friendly message from the caller
  }

  // When video changes, playerRef.current may not be ready yet; we defer play
  useEffect(() => {
    if (playerRef.current && playing) {
      try {
        playerRef.current.play().catch(() => {});
      } catch (e) {}
    }
  }, [playing, video]);

  // --- recommended video click handler ---
  const onPlayRelated = useCallback((v) => {
    setVideo(v);
    setPlaying(true);
    setHistoryIdx(-1); // new video, reset history stack forward
  }, []);

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', background: theme.background, minHeight: '100vh' }}>
      {/* Header / metadata area */}
      <header style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 20px',
        background: theme.panelHeader || theme.background, borderBottom: '1px solid rgba(255,255,255,0.08)',
        color: theme.text,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button
            onClick={closeWatch}
            style={{
              background: 'none', border: 'none', cursor: 'pointer', padding: 4,
            }}
            aria-label="Back"
          >
            <X size={20} color={theme.text} />
          </button>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 16, fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {video.title || 'Video'}
            </div>
            <div style={{ fontSize: 13, color: theme.textSecondary, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {video.channelTitle || ''}
            </div>
          </div>
          <button
            onClick={() => setSettingsOpen((v) => !v)}
            style={{
              background: 'none', border: 'none', cursor: 'pointer', padding: 4,
            }}
            aria-label="Settings"
          >
            <SlidersHorizontal size={18} />
          </button>
        </div>
      </header>

      {/* Main area: player left, recommendations right */}
      <main style={{ display: 'flex', width: '100%', overflow: 'hidden' }}>
        {/* LEFT: Player */}
        <div style={{ flex: 1, minWidth: 0, aspectRatio: '16/9', background: '#000', position: 'relative' }}>
          <YoutubePlayer
            ref={playerRef}
            videoId={video.videoId}
            poster={video.thumbnailUrl}
            autoPlay={playing}
            onEnded={() => {
              // handle ended
              setPlaying(false);
              if (onEndedRef.current) onEndedRef.current();
            }}
            onError={(e) => {
              showToast('Playback failed');
            }}
          />
        </div>

        {/* RIGHT: Recommended videos */}
        <div style={{
          width: '360px', minWidth: '360px', maxWidth: '360px', flexShrink: 0,
          background: theme.sidebarBg || theme.background,
          overflowY: 'auto', borderLeft: '1px solid rgba(255,255,255,0.08)',
        }}>
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 12px',
            borderBottom: '1px solid rgba(255,255,255,0.08)',
            background: theme.panelHeader || theme.background,
            color: theme.text,
          }}>
            <span style={{ fontSize: 13, fontWeight: 700 }}>Up next</span>
            <button
              onClick={() => { setRelated([]); setNextVideo(null); }}
              style={{ background: 'none', border: 'none', color: theme.textSecondary, fontSize: 11, cursor: 'pointer' }}>
              ×
            </button>
          </div>
          {related.length === 0 ? (
            <div style={{ padding: '20px', color: theme.textSecondary, textAlign: 'center' }}>
              No recommendations available
            </div>
          ) : (
            <div style={{ overflowY: 'auto', maxHeight: 'calc(100vh - 200px)' }}>
              {related.map((v, i) => (
                <div
                  key={v.videoId}
                  style={{ cursor: 'pointer', padding: '8px 12px', borderBottom: '1px solid rgba(255,255,255,0.08)' }}
                  onClick={() => onPlayRelated(v)}
                >
                  <img
                    src={v.thumbnailUrl || 'https://i.ytimg.com/vi/' + v.videoId + '/hqdefault.jpg'}
                    style={{ width: '100%', height: 72, objectFit: 'cover', borderRadius: 6 } }
                    alt={v.title}
                  />
                  <div style={{ fontSize: 12, fontWeight: 600, marginTop: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {v.title}
                  </div>
                  <div style={{ fontSize: 11, color: theme.textSecondary, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {v.channelTitle || ''}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>

      {/* Description / meta below player */}
      <section style={{ padding: '12px 20px', color: theme.text, fontSize: 14, lineHeight: 1.5 }}>
        <div style={{ fontWeight: 700, marginBottom: 6 }}>{video.title || ''}</div>
        {video.channelTitle && (
          <div style={{ color: theme.textSecondary, marginBottom: 6 }}>
            Channel: {video.channelTitle}
          </div>
        )}
        {video.durationSeconds && (
          <div style={{ color: theme.textSecondary, fontSize: 12 }}>
            Duration: {fmtDuration(video.durationSeconds)}
          </div>
        )}
        {video.description && (
          <div style={{ marginTop: 8, whiteSpace: 'pre-wrap', color: theme.textSecondary, fontSize: 13 }}>
            {video.description}
          </div>
        )}
        {video.viewCount !== undefined && (
          <div style={{ marginTop: 10, color: theme.textSecondary, fontSize: 12 }}>
            • {video.viewCount.toLocaleString()} views
          </div>
        )}
      </section>
    </div>
  );
};

export default WatchPage;
