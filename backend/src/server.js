require('dotenv').config();
const express = require('express');
const http = require('http');
const cors = require('cors');
const { fcmEnabled } = require('./fcm');
const shortsFeed = require('./shortsFeed');
const path = require('path');
const os = require('os');
const { Readable } = require('stream');

const app = express();
const server = http.createServer(app);

app.use(cors());
app.use(express.json());

const FRONTEND_DIST = path.join(__dirname, '..', '..', 'frontend', 'dist');
const fs = require('fs');
if (fs.existsSync(FRONTEND_DIST)) {
  app.use(express.static(FRONTEND_DIST));
  console.log('✓ Serving built frontend from', FRONTEND_DIST);
}

// YouTube (Home video grid) feed — regular-length videos, not Shorts.
app.get('/api/youtube/feed', async (req, res) => {
  const { category = 'recommended', pageToken } = req.query;
  const valid = yt.homeCategories().map((c) => c.id);
  if (category === 'recommended') {
    const username = req.ip || 'local';
    const seeds = parseSeedList(req.query.seeds);
    const exclude = parseSeedList(req.query.exclude).filter((v) => YTID.test(v));
    const nonce = Number(req.query.nonce) || 0;
    const force = req.query.refresh === 'true' || req.query.force === 'true';
    try {
      const rec = await recommendedFeed(username, seeds, exclude, nonce, pageToken, force);
      return res.json({
        videos: rec.videos.map((v) => ({
          videoId: v.videoId,
          title: v.title,
          thumbnailUrl: v.thumbnailUrl,
          durationSeconds: v.durationSeconds,
          category: 'recommended',
          channelTitle: v.channelTitle,
          publishedAt: v.publishedAt,
          source: 'recommended',
        })),
        cached: rec.cached,
        category: 'recommended',
        nextPageToken: rec.nextToken,
        hasMore: rec.hasMore,
        source: 'recommended',
      });
    } catch (e) {
      console.error('youtube:recommended error', e.message);
      try {
        const result = await yt.home('trending', pageToken || null);
        return res.json({
          videos: result.videos.map((v) => ({ ...v, category: 'recommended', source: 'innertube' })),
          cached: false,
          category: 'recommended',
          nextPageToken: result.nextToken || null,
          hasMore: !!result.hasMore,
          source: 'innertube',
        });
      } catch (e2) {
        return res.status(502).json({ error: 'feed unavailable', detail: e2.message.slice(0, 160) });
      }
    }
  }
  if (!valid.includes(category)) {
    return res.status(400).json({ error: 'Invalid category' });
  }
  try {
    const result = await yt.home(category, pageToken || null);
    return res.json({
      videos: result.videos.map((v) => ({
        videoId: v.videoId,
        title: v.title,
        thumbnailUrl: v.thumbnailUrl,
        durationSeconds: v.durationSeconds,
        category,
        channelTitle: v.channelTitle,
        publishedAt: v.publishedAt,
        source: 'innertube',
      })),
      cached: false,
      category,
      nextPageToken: result.nextToken || null,
      hasMore: !!result.hasMore,
      source: 'innertube',
    });
  } catch (e) {
    console.error('youtube:feed innertube error', e.message);
    if (!process.env.YOUTUBE_API_KEY) {
      return res.status(502).json({ error: 'feed unavailable', detail: e.message.slice(0, 160) });
    }
    try {
      const { getVideosFeed, getQuotaStatus } = require('./youtube');
      const result = await getVideosFeed(category, req.query.refresh === 'true', pageToken);
      return res.json({
        videos: result.videos.map((v) => ({
          videoId: v.videoId,
          title: v.title,
          thumbnailUrl: v.thumbnailUrl,
          durationSeconds: v.durationSeconds,
          category: v.category,
          channelTitle: v.channelTitle,
          publishedAt: v.publishedAt,
          source: v.source,
        })),
        cached: result.cached,
        category,
        nextPageToken: result.nextPageToken || null,
        hasMore: !!result.hasMore,
        source: result.source,
        warning: result.warning,
        quota: getQuotaStatus(),
      });
    } catch (e2) {
      console.error('youtube:feed error', e2.message);
      return res.status(500).json({ error: 'Server error' });
    }
  }
});

// YouTube categories list.
app.get('/api/youtube/categories', async (req, res) => {
  try {
    res.json({ categories: yt.homeCategories() });
  } catch (e) {
    console.error('youtube:categories error', e.message);
    res.status(500).json({ error: 'Server error' });
  }
});

// --- LibreTube-style innertube API (no Data API quota) ----------------------
// Search, channels, playlists, watch pages and related videos run through the
// direct innertube scraper in ytInner.js. Mobile resolves its own signed
// streams via getStreams (same device IP as the innertube call). Signed
// googlevideo URLs are IP-bound, so for the web the bytes are proxied through
// /api/yt/media (see below) rather than handed to the browser directly.
const yt = require('./ytInner');
const mux = require('./mux');
const ytFormat = require('./ytFormat');
const YTID = /^[a-zA-Z0-9_-]{11}$/;
const ID = /^[a-zA-Z0-9_-]+$/;
const YT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// ---- personalised recommendations -------------------------------------------
// Search/watch history lives on the device (localStorage). The client sends its
// recent queries + watched ids with the feed request; the server turns those
// into fresh searches, rotates them, and remembers what it already served so a
// user never sees the same card twice in a row.
const REC_PAGE = 12;
const REC_TTL_MS = 10 * 60 * 1000;
const REC_DEFAULT_SEEDS = ['recommended videos', 'popular videos', 'trending videos', 'best videos'];
const recState = new Map(); // username -> { key, pool, idx, at, served:Set }

function parseSeedList(raw) {
  if (!raw) return [];
  let arr = raw;
  if (typeof raw === 'string') {
    const t = raw.trim();
    if (!t) return [];
    if (t.startsWith('[')) {
      try { arr = JSON.parse(t); } catch (e) { arr = t.split(','); }
    } else {
      arr = t.split(',');
    }
  }
  if (!Array.isArray(arr)) return [];
  const out = [];
  const seen = new Set();
  for (const v of arr) {
    if (typeof v !== 'string') continue;
    const s = v.trim().slice(0, 120);
    if (!s) continue;
    const k = s.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
    if (out.length >= 20) break;
  }
  return out;
}

function parseIdList(raw) {
  if (!raw) return [];
  let arr = raw;
  if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    try { arr = JSON.parse(raw); } catch (e) { arr = raw.split(','); }
  }
  const list = Array.isArray(arr) ? arr : String(arr).split(',');
  return list
    .map((v) => String(v || '').trim())
    .filter((v) => YTID.test(v))
    .slice(0, 300);
}

function recQueries(seeds, nonce) {
  const list = (seeds && seeds.length ? seeds : REC_DEFAULT_SEEDS).slice(0, 8);
  const start = list.length ? Math.abs(Number(nonce) || 0) % list.length : 0;
  const chosen = [];
  for (let i = 0; i < list.length && chosen.length < 4; i += 1) {
    chosen.push(list[(start + i) % list.length]);
  }
  return chosen;
}

function shuffleInPlace(list) {
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = list[i]; list[i] = list[j]; list[j] = t;
  }
  return list;
}

async function recommendedFeed(username, seeds, exclude, nonce, pageToken, force = false) {
  const key = (seeds.length ? seeds.slice(0, 8) : REC_DEFAULT_SEEDS).join('|').toLowerCase();
  const continuation = typeof pageToken === 'string' && pageToken.startsWith('rec:');
  const requestedIdx = continuation ? parseInt(String(pageToken).slice(4), 10) || 0 : 0;
  let st = recState.get(username);
  const sameKey = !!st && st.key === key;
  if (!sameKey) {
    st = { key, pool: [], idx: 0, at: Date.now(), served: new Set() };
    recState.set(username, st);
  }
  // Normal opens and background refreshes reuse the fresh pool and just hand
  // back the next slice. Only an explicit refresh pays for new search calls.
  const fresh = sameKey && Date.now() - st.at <= REC_TTL_MS && st.pool.length > 0;
  let rebuild = !fresh || st.idx >= st.pool.length;
  if (force) rebuild = true;

  if (rebuild) {
    const queries = recQueries(seeds, nonce);
    const results = await Promise.allSettled(queries.map((q) => yt.search(q, null, 'videos')));
    const excluded = new Set([...exclude, ...st.served]);
    const items = [];
    const seen = new Set();
    for (const r of results) {
      if (!r || r.status !== 'fulfilled' || !r.value) continue;
      for (const it of r.value.items || []) {
        if (!it || it.type !== 'video') continue;
        if (!YTID.test(it.videoId || '')) continue;
        if ((Number(it.durationSeconds) || 0) < 91) continue;
        if (seen.has(it.videoId) || excluded.has(it.videoId)) continue;
        seen.add(it.videoId);
        items.push(it);
      }
    }
    shuffleInPlace(items);
    if (items.length < REC_PAGE) {
      try {
        const h = await yt.home('trending', null);
        for (const v of h.videos || []) {
          if (seen.has(v.videoId) || excluded.has(v.videoId)) continue;
          seen.add(v.videoId);
          items.push(v);
        }
      } catch (e) { /* ignore */ }
    }
    // If everything was already served, reset the memory so the feed is never
    // empty - better to repeat an old favourite than to show nothing.
    if (!items.length && st.served.size) {
      st.served = new Set();
      try {
        const h = await yt.home('trending', null);
        for (const v of h.videos || []) {
          if (exclude.includes(v.videoId)) continue;
          items.push(v);
        }
      } catch (e) { /* ignore */ }
    }
    st.pool = items;
    st.idx = Math.min(requestedIdx, st.pool.length);
    st.at = Date.now();
  }

  const slice = st.pool.slice(st.idx, st.idx + REC_PAGE);
  for (const v of slice) st.served.add(v.videoId);
  if (st.served.size > 400) st.served = new Set([...st.served].slice(-300));
  st.idx += slice.length;
  const hasMore = st.idx < st.pool.length;
  return { videos: slice, nextToken: hasMore ? `rec:${st.idx}` : null, hasMore, cached: !rebuild };
}

app.get('/api/yt/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 200);
    if (!q) return res.status(400).json({ error: 'q is required' });
    const filter = String(req.query.filter || 'all').slice(0, 20);
    const token = String(req.query.token || '').slice(0, 4000) || null;
    const result = await yt.search(q, token, filter);
    res.json(result);
  } catch (e) {
    console.error('yt:search error', e.message);
    res.status(502).json({ error: 'search unavailable', detail: e.message.slice(0, 200) });
  }
});

app.get('/api/yt/suggestions', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 100);
    if (!q) return json({ suggestions: [] });
    const suggestions = await yt.suggestions(q);
    res.json({ suggestions });
  } catch (e) {
    console.error('yt:suggestions error', e.message);
    res.json({ suggestions: [] });
  }
});

app.get('/api/yt/channel/:channelId', async (req, res) => {
  try {
    const channelId = String(req.params.channelId || '');
    if (!/^UC[a-zA-Z0-9_-]{22}$/.test(channelId)) return res.status(400).json({ error: 'Invalid channel id' });
    const tab = String(req.query.tab || 'videos').slice(0, 20);
    const token = String(req.query.token || '').slice(0, 4000) || null;
    const skipCache = req.query.refresh === 'true';
    const result = await yt.channel(channelId, tab, token, skipCache);
    res.json(result);
  } catch (e) {
    console.error('yt:channel error', e.message);
    res.status(502).json({ error: 'channel unavailable', detail: e.message.slice(0, 200) });
  }
});

app.get('/api/yt/playlist/:playlistId', async (req, res) => {
  try {
    const playlistId = String(req.params.playlistId || '');
    if (!ID.test(playlistId) || playlistId.startsWith('VL')) {
      return res.status(400).json({ error: 'Invalid playlist id' });
    }
    const token = String(req.query.token || '').slice(0, 4000) || null;
    const skipCache = req.query.refresh === 'true';
    const result = await yt.playlist(playlistId, token, skipCache);
    res.json(result);
  } catch (e) {
    console.error('yt:playlist error', e.message);
    res.status(502).json({ error: 'playlist unavailable', detail: e.message.slice(0, 200) });
  }
});

app.get('/api/yt/subfeed', async (req, res) => {
  try {
    const ids = String(req.query.channels || '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^UC[a-zA-Z0-9_-]{22}$/.test(s))
      .slice(0, 15);
    if (!ids.length) return res.json({ items: [], hasMore: false });
    const per = Math.max(1, Math.min(6, Number(req.query.per) || 4));
    const cap = Math.max(1, Math.min(40, Number(req.query.cap) || 24));
    const skipCache = req.query.refresh === 'true';
    const out = [];
    for (let i = 0; i < ids.length; i += 4) {
      await Promise.all(ids.slice(i, i + 4).map(async (cid) => {
        try {
          const c = await yt.channel(cid, 'videos', null, skipCache);
          const items = (c.items || []).filter((x) => x.type === 'video').slice(0, per);
          if (c.channelTitle || c.avatar) {
            items.forEach((x) => {
              x.channelId = cid;
              if (c.channelTitle) x.channel = x.channelTitle || c.channelTitle;
              if (c.avatar && !x.avatar) x.avatar = c.avatar;
            });
          }
          out.push(...items);
        } catch (e) {
          console.error(`yt:subfeed channel ${cid} error`, e.message);
        }
      }));
    }
    out.sort((a, b) => {
      const ta = Date.parse(a.publishedAt || '');
      const tb = Date.parse(b.publishedAt || '');
      if (Number.isFinite(ta) && Number.isFinite(tb)) return tb - ta;
      return 0;
    });
    const seen = new Set();
    const items = [];
    for (const it of out) {
      if (!it.videoId || seen.has(it.videoId)) continue;
      seen.add(it.videoId);
      items.push(it);
      if (items.length >= cap) break;
    }
    res.json({ items, hasMore: false });
  } catch (e) {
    console.error('yt:subfeed error', e.message);
    res.status(502).json({ error: 'subfeed unavailable', detail: e.message.slice(0, 200) });
  }
});

app.get('/api/yt/video/:videoId', async (req, res) => {
  try {
    const videoId = String(req.params.videoId || '');
    if (!YTID.test(videoId)) return res.status(400).json({ error: 'Invalid video id' });
    const skipCache = req.query.refresh === 'true';
    const info = await yt.videoInfo(videoId, null, skipCache);
    const [sponsor, ryd, dearrow] = await Promise.all([
      yt.sponsorSegments(videoId),
      yt.dislikes(videoId).catch(() => null),
      yt.dearrow(videoId).catch(() => null),
    ]);
    info.sponsorSegments = sponsor;
    info.ryd = ryd;
    info.dearrow = dearrow;
    res.json(info);
  } catch (e) {
    console.error('yt:video error', e.message);
    res.status(502).json({ error: 'video unavailable', detail: e.message.slice(0, 200) });
  }
});

app.get('/api/yt/captions/:videoId', async (req, res) => {
  try {
    const videoId = String(req.params.videoId || '');
    if (!YTID.test(videoId)) return res.status(400).json({ error: 'Invalid video id' });
    const wantsVtt = req.query.lang != null || req.query.index != null;
    if (wantsVtt) {
      const vtt = await yt.captionVtt(videoId, { lang: req.query.lang, index: req.query.index });
      res.set('Content-Type', 'text/vtt; charset=utf-8');
      res.set('Cache-Control', 'private, max-age=3600');
      return res.send(vtt);
    }
    const tracks = await yt.captionTracks(videoId);
    res.set('Cache-Control', 'private, max-age=600');
    return res.json({ tracks });
  } catch (e) {
    console.error('yt:captions error', e.message);
    if (req.query.lang != null || req.query.index != null) {
      return res.status(502).json({ error: 'captions unavailable', detail: String(e.message).slice(0, 160) });
    }
    return res.json({ tracks: [] });
  }
});

app.get('/api/yt/related/:videoId', async (req, res) => {
  try {
    const videoId = String(req.params.videoId || '');
    if (!YTID.test(videoId)) return res.status(400).json({ error: 'Invalid video id' });
    const token = String(req.query.token || '').slice(0, 4000) || null;
    if (!token) return res.status(400).json({ error: 'token is required' });
    res.json(await yt.videoInfo(videoId, token, true));
  } catch (e) {
    console.error('yt:related error', e.message);
    res.status(502).json({ error: 'related unavailable', detail: e.message.slice(0, 200) });
  }
});

app.get('/api/yt/sponsorblock/:videoId', async (req, res) => {
  try {
    const videoId = String(req.params.videoId || '');
    if (!YTID.test(videoId)) return res.status(400).json({ error: 'Invalid video id' });
    res.json({ segments: await yt.sponsorSegments(videoId) });
  } catch (e) {
    console.error('yt:sponsorblock error', e.message);
    res.json({ segments: [] });
  }
});

app.get('/api/yt/dislikes/:videoId', async (req, res) => {
  try {
    const videoId = String(req.params.videoId || '');
    if (!YTID.test(videoId)) return res.status(400).json({ error: 'Invalid video id' });
    const data = await yt.dislikes(videoId);
    if (!data) return res.json({ dislikes: null });
    res.json(data);
  } catch (e) {
    console.error('yt:dislikes error', e.message);
    res.json({ dislikes: null });
  }
});

// ---- YouTube stream resolution + media proxy --------------------------------
// Signed googlevideo URLs embed the requester's egress IP (the `ip=` query
// param), so a browser on a different network cannot fetch them directly (403).
// The web client therefore streams bytes through this proxy: the URL is
// re-resolved server-side (same egress IP) and the client's Range requests are
// forwarded. Mobile keeps resolving streams on-device and does not use these.

function mediaAuth(req, res, next) {
  // Account-free: playback and media proxying are public. Requests are still
  // rate-limited by the proxy itself; no identity is required.
  next();
}

function pickFormat(streams, itag, maxHeight = 0) {
  const all = [...(streams.formats || []), ...(streams.adaptiveFormats || [])];
  if (itag && String(itag) !== 'best') {
    const f = all.find((x) => String(x.itag) === String(itag));
    if (f) return f;
  }
  const muxed = (streams.formats || []).filter((f) => f.hasVideo && f.hasAudio);
  const capped = maxHeight > 0
    ? muxed.filter((f) => !f.height || f.height <= maxHeight)
    : muxed;
  if (capped.length) return capped.sort((a, b) => (b.height || 0) - (a.height || 0))[0];
  if (muxed.length) return muxed.sort((a, b) => (b.height || 0) - (a.height || 0))[0];
  return (streams.formats || [])[0] || all[0] || null;
}

async function ytdlpStreams(videoId) {
  const yf = await ytFormat.getFormats(videoId);
  const progressive = [];
  const adaptive = [];
  for (const f of yf.formats) {
    const isM4a = f.ext === 'm4a' || /mp4a/.test(f.acodec || '');
    const mimeType = f.hasVideo
      ? (/webm/.test(f.ext) ? 'video/webm' : 'video/mp4')
      : (isM4a ? 'audio/mp4' : 'audio/webm');
    const entry = {
      itag: `ytdlp:${f.formatId}`,
      ytdlpFormatId: f.formatId,
      url: f.url,
      hasVideo: f.hasVideo,
      hasAudio: f.hasAudio,
      mimeType,
      codecs: f.hasVideo ? (f.vcodec || '') : (f.acodec || ''),
      bitrate: f.hasVideo ? Math.round((f.tbr || 0) * 1000) : Math.round((f.abr || 0) * 1000),
      contentLength: f.filesize || 0,
      width: f.width,
      height: f.height,
      fps: f.fps,
    };
    if (f.hasVideo && f.hasAudio) progressive.push(entry);
    else adaptive.push(entry);
  }
  if (!progressive.length && !adaptive.length) throw new Error('no formats');
  const progressiveByHeight = new Map();
  for (const f of progressive.sort((a, b) => /avc1/.test(b.codecs || '') - /avc1/.test(a.codecs || ''))) {
    if (!progressiveByHeight.has(f.height || 0)) progressiveByHeight.set(f.height || 0, f);
  }
  return {
    videoId,
    status: 'OK',
    reason: '',
    expiresInSeconds: 0,
    hlsManifestUrl: '',
    dashManifestUrl: '',
    formats: [...progressiveByHeight.values()],
    adaptiveFormats: adaptive,
  };
}

async function downloadStreams(videoId) {
  try {
    const streams = await yt.playerStreams(videoId, true);
    if (streams && streams.status === 'OK' && (
      (streams.formats && streams.formats.length) || (streams.adaptiveFormats && streams.adaptiveFormats.length)
    )) return streams;
  } catch (e) {}
  return ytdlpStreams(videoId);
}

app.get('/api/yt/streams/:videoId', async (req, res) => {
  try {
    const videoId = String(req.params.videoId || '');
    if (!YTID.test(videoId)) return res.status(400).json({ error: 'Invalid video id' });

    // For downloads we prefer yt-dlp: it is the only path that reliably resolves
    // current signatures/proof-of-origin and merges adaptive tracks. For plain
    // playback metadata we try innertube first (fast) and fall back to yt-dlp.
    const preferYtdlp = req.query.download === '1' || req.query.probe === '1' || req.query.source === 'ytdlp';
    let streams = null;
    let usedYtdlp = false;

    const getInnertube = async () => {
      const s = await Promise.race([
        yt.playerStreams(videoId, req.query.refresh === 'true'),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 2500)),
      ]);
      if (!s || s.status !== 'OK' || (!(s.formats && s.formats.length) && !(s.adaptiveFormats && s.adaptiveFormats.length))) {
        throw new Error('unplayable');
      }
      return s;
    };

    const getYtdlp = () => ytdlpStreams(videoId);

    if (preferYtdlp) {
      try { streams = await getYtdlp(); usedYtdlp = true; }
      catch (e) { try { streams = await getInnertube(); } catch (e2) { streams = null; } }
    } else {
      try { streams = await getInnertube(); }
      catch (e) {
        try { streams = await getYtdlp(); usedYtdlp = true; } catch (e2) { streams = null; }
      }
    }
    if (!streams) {
      return res.status(502).json({ error: 'streams unavailable', detail: 'no playable formats' });
    }

    const strip = (f) => { const { url, ...rest } = f; return rest; };
    // The best audio-only track is what a video-only (HD) download would be
    // remuxed with; the client adds its size to each option so the "with audio"
    // figures are accurate. Only AAC-in-MP4 audio can be remuxed into the MP4
    // delivered to the user.
    let defaultAudio = streams.adaptiveFormats
      .filter((f) => f.hasAudio && !f.hasVideo && /mp4a/.test(f.codecs || f.mimeType || ''))
      .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
    if (!defaultAudio) {
      defaultAudio = streams.adaptiveFormats
        .filter((f) => f.hasAudio && !f.hasVideo)
        .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
    }
    // Opt-in gate probe (used by the download menu): YouTube serves some
    // adaptive files only up to a prefix without a PO token, in which case HD
    // remuxing falls back to the progressive stream. One 1-byte tail request
    // tells us which case this video is. yt-dlp's downloader handles the gate
    // itself, so never mark those formats as gated.
    let gated = false;
    if (req.query.probe === '1' && !usedYtdlp) {
      const top = streams.adaptiveFormats
        .filter((f) => f.hasVideo && !f.hasAudio && f.url && f.contentLength > 0)
        .sort((a, b) => (b.height || 0) - (a.height || 0))[0];
      if (top) {
        try {
          const ac = new AbortController();
          const to = setTimeout(() => ac.abort(), 2500);
          try {
            const r = await fetch(top.url, {
              headers: { 'User-Agent': YT_UA, Accept: '*/*', Range: `bytes=${top.contentLength - 1}-${top.contentLength - 1}` },
              signal: ac.signal,
            });
            try { await r.body?.cancel?.(); } catch (e) {}
            gated = r.status === 403 || r.status === 410;
          } finally {
            clearTimeout(to);
          }
        } catch (e) { /* treat unknown/timeout as not gated */ }
      }
    }
    res.json({
      videoId,
      status: streams.status,
      reason: streams.reason,
      canMux: usedYtdlp ? true : mux.available(),
      gated,
      defaultAudio: defaultAudio ? strip(defaultAudio) : null,
      formats: streams.formats.map(strip),
      adaptiveFormats: streams.adaptiveFormats.map(strip),
    });
  } catch (e) {
    console.error('yt:streams error', e.message);
    res.status(502).json({ error: 'streams unavailable', detail: e.message.slice(0, 200) });
  }
});

// Streams a completed temp file to the client as an attachment and deletes it
// once sent. Used for remuxed/extracted downloads that can't be piped straight
// through from YouTube.
function streamDownloadFile(res, filePath, filename, contentType) {
  let size;
  try { size = fs.statSync(filePath).size; } catch (e) { return res.status(502).json({ error: 'download failed' }); }
  res.set('Content-Type', contentType || 'application/octet-stream');
  res.set('Content-Length', String(size));
  res.set('Cache-Control', 'private, no-store');
  res.set('Content-Disposition', `attachment; filename="${filename}"`);
  const rs = fs.createReadStream(filePath);
  let cleaned = false;
  const done = () => {
    if (cleaned) return;
    cleaned = true;
    mux.cleanup(filePath);
  };
  rs.on('close', done);
  rs.on('error', () => { try { res.destroy(); } catch (e) {} done(); });
  res.on('close', done);
  rs.pipe(res);
}

app.get('/api/yt/media/:videoId', mediaAuth, async (req, res) => {
  const videoId = String(req.params.videoId || '');
  if (!YTID.test(videoId)) return res.status(400).json({ error: 'Invalid video id' });
  const itag = req.query.itag ? String(req.query.itag).slice(0, 10) : '18';
  const maxHeight = parseInt(req.query.maxHeight || '0', 10) || 0;
  const download = req.query.download === '1';
  const wantMux = req.query.mux === '1';

  // Forward an upstream response to the client (playback Range proxy and the
  // progressive-download shortcut both use this).
  const proxyUpstream = (upstream, fmt) => {
    res.status(upstream.status);
    res.set('Accept-Ranges', 'bytes');
    res.set('Content-Type', fmt.mimeType || 'video/mp4');
    const cl = upstream.headers.get('content-length');
    const cr = upstream.headers.get('content-range');
    if (cl) res.set('Content-Length', cl);
    if (cr) res.set('Content-Range', cr);
    // Segments for a given (videoId, itag) are immutable, so let the browser
    // cache byte ranges: seeking/replaying then avoids re-hitting YouTube, which
    // is the main cause of "laggy" scrub behaviour. Downloads stay uncached.
    res.set('Cache-Control', download ? 'private, no-store' : 'private, max-age=1800');
    if (download) {
      const ext = /audio\//.test(fmt.mimeType || '') ? 'm4a' : 'mp4';
      res.set('Content-Disposition', `attachment; filename="youjey-${videoId}-${fmt.itag}.${ext}"`);
    }
    if (req.method === 'HEAD') return res.end();
    const nodeStream = Readable.fromWeb(upstream.body);
    nodeStream.on('error', () => { try { res.destroy(); } catch (e) {} });
    nodeStream.pipe(res);
  };

  const fetchPlain = (url) => fetch(url, { headers: { 'User-Agent': YT_UA, Accept: '*/*' } });

  // A download request. Progressive formats stream straight through; adaptive
  // (HD video-only / audio-only) formats are pulled in bounded chunks and, for
  // video, remuxed with the best audio track. YouTube gate-limits some adaptive
  // files to a prefix (PO token required) - those fall back to the muxed 360p.
  const downloadFormat = async (streams, fmt) => {
    const bestProgressive = () => (streams.formats || [])
      .filter((f) => f.hasVideo && f.hasAudio)
      .sort((a, b) => (b.height || 0) - (a.height || 0))[0];
    const bestAudio = () => (streams.adaptiveFormats || [])
      .filter((f) => f.hasAudio && !f.hasVideo && /mp4a/.test(f.codecs || f.mimeType || ''))
      .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];

    if (!fmt || !fmt.url) return res.status(502).json({ error: 'no playable stream' });

    // Muxed progressive (e.g. itag 18): small enough to stream the whole file.
    if (fmt.hasVideo && fmt.hasAudio) {
      const upstream = await fetchPlain(fmt.url);
      if (!upstream.ok && upstream.status !== 206) {
        try { await upstream.body?.cancel?.(); } catch (e) {}
        return res.status(502).json({ error: 'upstream error', status: upstream.status });
      }
      return proxyUpstream(upstream, fmt);
    }

    if (!mux.available()) {
      try {
        const out = await mux.downloadToFile(fmt.url, fmt.contentLength, mux.tmpFile());
        const ext = fmt.hasVideo ? 'mp4' : 'm4a';
        return streamDownloadFile(res, out, `youjey-${videoId}-${fmt.itag}.${ext}`, fmt.mimeType);
      } catch (e) {
        return res.status(502).json({ error: 'download failed', detail: String(e.message).slice(0, 120) });
      }
    }

    // Video-only adaptive -> remux with the best audio track (HD with audio).
    if (fmt.hasVideo && !fmt.hasAudio) {
      if (wantMux) {
        const audio = bestAudio();
        if (audio && audio.url) {
          try {
            const out = await mux.muxToFile(fmt, audio);
            return streamDownloadFile(res, out, `youjey-${videoId}-${fmt.itag}-muxed.mp4`, 'video/mp4');
          } catch (e) {
            if (!e.gated) console.warn('yt:mux failed', String(e.message).slice(0, 160));
            // Gate-limited or failed: fall back to the muxed progressive below.
          }
        }
        const prog = bestProgressive();
        if (prog) {
          const upstream = await fetchPlain(prog.url);
          if (!upstream.ok && upstream.status !== 206) {
            try { await upstream.body?.cancel?.(); } catch (e) {}
            return res.status(502).json({ error: 'upstream error', status: upstream.status });
          }
          return proxyUpstream(upstream, prog);
        }
      }
      // Fall back to muxed progressive
      const prog = bestProgressive();
      if (prog) {
        const upstream = await fetchPlain(prog.url);
        if (!upstream.ok && upstream.status !== 206) {
          try { await upstream.body?.cancel?.(); } catch (e) {}
          return res.status(502).json({ error: 'upstream error', status: upstream.status });
        }
        return proxyUpstream(upstream, prog);
      }
      return res.status(502).json({ error: 'no playable stream' });
    }

    // Audio-only
    if (!fmt.hasVideo && fmt.hasAudio) {
      const upstream = await fetchPlain(fmt.url);
      if (!upstream.ok && upstream.status !== 206) {
        try { await upstream.body?.cancel?.(); } catch (e) {}
        return res.status(502).json({ error: 'upstream error', status: upstream.status });
      }
      const ext = 'm4a';
      res.set('Content-Disposition', `attachment; filename="youjey-${videoId}-${fmt.itag}.${ext}"`);
      return proxyUpstream(upstream, fmt);
    }

    return res.status(502).json({ error: 'no playable stream' });
  };

  // Resolve the requested representation. Playback prefetches fast from
  // innertube, falling back to yt-dlp when signatures are gated.
  try {
    let streams = null;
    try {
      const s = await yt.playerStreams(videoId, req.query.refresh === 'true');
      if (s && s.status === 'OK' && (
        (s.formats && s.formats.length) || (s.adaptiveFormats && s.adaptiveFormats.length)
      )) streams = s;
    } catch (e) { /* fall through to yt-dlp */ }
    if (!streams) streams = await ytdlpStreams(videoId);

    const fmt = pickFormat(streams, itag, maxHeight);
    if (!fmt || !fmt.url) return res.status(502).json({ error: 'no playable stream' });

    if (download || wantMux) return await downloadFormat(streams, fmt);

    // Playback proxy. Forward the browser's Range header so <video>/dash.js can
    // seek, and pass through 206 + Content-Range untouched.
    const headers = { 'User-Agent': YT_UA, Accept: '*/*' };
    if (req.headers.range) headers.Range = req.headers.range;
    const upstream = await fetch(fmt.url, { headers });
    if (!upstream.ok && upstream.status !== 206) {
      try { await upstream.body?.cancel?.(); } catch (e) {}
      const status = upstream.status === 403 || upstream.status === 410 ? upstream.status : 502;
      return res.status(status).json({ error: 'upstream error', status: upstream.status });
    }
    res.status(upstream.status === 206 ? 206 : 200);
    res.set('Accept-Ranges', 'bytes');
    res.set('Content-Type', fmt.mimeType || 'video/mp4');
    res.set('Cache-Control', 'private, max-age=1800');
    const cl = upstream.headers.get('content-length');
    const cr = upstream.headers.get('content-range');
    if (cl) res.set('Content-Length', cl);
    if (cr) res.set('Content-Range', cr);
    if (req.method === 'HEAD') {
      try { await upstream.body?.cancel?.(); } catch (e) {}
      return res.end();
    }
    const nodeStream = Readable.fromWeb(upstream.body);
    nodeStream.on('error', () => { try { res.destroy(); } catch (e) {} });
    return nodeStream.pipe(res);
  } catch (e) {
    console.error('yt:media error', e.message);
    return res.status(502).json({ error: 'media unavailable', detail: String(e.message).slice(0, 120) });
  }
});

// Adaptive DASH manifest for the in-browser player. Segment BaseURLs point at
// the public /api/yt/media byte proxy, so no auth or signed googlevideo URL is
// exposed to the client.
app.get('/api/yt/dash/:videoId', async (req, res) => {
  const videoId = String(req.params.videoId || '');
  if (!YTID.test(videoId)) return res.status(400).json({ error: 'Invalid video id' });
  try {
    const result = await yt.dashMpd(videoId, null);
    // dashMpd returns { mpd, ...metadata }; the route must serve the XML itself.
    const xml = typeof result === 'string' ? result : (result && result.mpd) || '';
    if (!xml) return res.status(502).json({ error: 'dash unavailable' });
    res.set('Content-Type', 'application/dash+xml; charset=utf-8');
    res.set('Cache-Control', 'private, max-age=300');
    res.send(xml);
  } catch (e) {
    console.error('yt:dash error', e.message);
    res.status(502).json({ error: 'dash unavailable', detail: String(e.message).slice(0, 200) });
  }
});

// ---- Download jobs (public, account-free) -----------------------------------
// The web download menu creates a job, polls its status and then saves the
// finished file. Jobs live only in memory; each finished file is deleted as
// soon as it has been handed to the browser.
const downloadJobs = new Map();
const DOWNLOAD_JOB_TTL_MS = 30 * 60 * 1000;

function publicDownloadJob(job) {
  return {
    jobId: job.jobId,
    videoId: job.videoId,
    kind: job.kind,
    title: job.title,
    status: job.status,
    phase: job.phase,
    progress: job.progress,
    bytesDone: job.bytesDone,
    bytesTotal: job.bytesTotal,
    downloadUrl: job.status === 'done' ? `/api/yt/downloads/${job.jobId}/file` : null,
    error: job.error || '',
  };
}

function pruneDownloadJobs() {
  const now = Date.now();
  for (const [id, job] of downloadJobs) {
    if (now - job.createdAt < DOWNLOAD_JOB_TTL_MS) continue;
    try { if (job.dest) fs.unlinkSync(job.dest); } catch (e) {}
    downloadJobs.delete(id);
  }
}

app.post('/api/yt/downloads', async (req, res) => {
  pruneDownloadJobs();
  const body = req.body || {};
  const videoId = String(body.videoId || '');
  if (!YTID.test(videoId)) return res.status(400).json({ error: 'Invalid video id' });
  const kind = body.kind === 'audio' ? 'audio' : 'video';
  const ext = kind === 'audio' ? (body.ext === 'webm' ? 'webm' : 'm4a') : 'mp4';
  const height = Math.max(0, Math.min(4320, parseInt(body.height, 10) || 0));
  const jobId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const dest = path.join(os.tmpdir(), `youjey-dl-${jobId}.${ext}`);
  const job = {
    jobId,
    videoId,
    kind,
    title: String(body.title || '').slice(0, 160),
    status: 'resolving',
    phase: kind === 'audio' ? 'Extracting audio…' : 'Downloading video…',
    progress: 0,
    bytesDone: 0,
    bytesTotal: Math.max(0, Number(body.size) || 0),
    dest,
    ext,
    createdAt: Date.now(),
    cancelled: false,
  };
  downloadJobs.set(jobId, job);
  res.json(publicDownloadJob(job));

  const timer = setInterval(() => {
    try {
      const st = fs.statSync(job.dest);
      job.bytesDone = st.size;
      if (job.bytesTotal > 0) {
        job.progress = Math.min(95, Math.round((st.size / job.bytesTotal) * 100));
      }
    } catch (e) {}
  }, 1000);
  if (timer.unref) timer.unref();

  (async () => {
    try {
      job.status = 'downloading';
      await ytFormat.downloadFormat(
        videoId,
        { kind, height, audioExt: ext },
        dest,
        { isCancelled: () => job.cancelled },
      );
      if (job.cancelled) {
        job.status = 'cancelled';
        job.phase = 'Cancelled';
        try { fs.unlinkSync(dest); } catch (e) {}
        return;
      }
      job.status = 'done';
      job.phase = 'Ready';
      job.progress = 100;
      try {
        const st = fs.statSync(dest);
        job.bytesDone = st.size;
        job.bytesTotal = st.size;
      } catch (e) {}
    } catch (e) {
      job.status = job.cancelled ? 'cancelled' : 'error';
      job.phase = job.cancelled ? 'Cancelled' : 'Download failed';
      job.error = job.cancelled ? '' : String(e.message || 'download failed').slice(0, 200);
    } finally {
      clearInterval(timer);
    }
  })();
});

app.get('/api/yt/downloads/:jobId', (req, res) => {
  const job = downloadJobs.get(String(req.params.jobId || ''));
  if (!job) return res.status(404).json({ error: 'Unknown download job' });
  res.json(publicDownloadJob(job));
});

app.post('/api/yt/downloads/:jobId/cancel', (req, res) => {
  const job = downloadJobs.get(String(req.params.jobId || ''));
  if (!job) return res.status(404).json({ error: 'Unknown download job' });
  job.cancelled = true;
  if (job.status === 'resolving' || job.status === 'downloading') {
    job.status = 'cancelled';
    job.phase = 'Cancelled';
  }
  res.json(publicDownloadJob(job));
});

app.get('/api/yt/downloads/:jobId/file', (req, res) => {
  const job = downloadJobs.get(String(req.params.jobId || ''));
  if (!job || job.status !== 'done' || !job.dest || !fs.existsSync(job.dest)) {
    return res.status(404).json({ error: 'Download not ready' });
  }
  const filename = job.kind === 'audio'
    ? `youjey-${job.videoId}.${job.ext}`
    : `youjey-${job.videoId}.mp4`;
  res.download(job.dest, filename, () => {
    try { fs.unlinkSync(job.dest); } catch (e) {}
    downloadJobs.delete(job.jobId);
  });
});

// Health check endpoint
app.get('/api/health', (req, res) => {
  res.json({ app: 'YouJey', status: 'running' });
});

// Public, harmless config the clients need at runtime. Only the Web Push PUBLIC key
// (VAPID) is exposed - it is designed to be shared; the private half never leaves the
// Firebase project / env vars.
app.get('/api/config', (req, res) => {
  // Everything here is browser-safe (public credentials designed to ship to clients).
  const config = {};
  for (const [key, envName] of [
    ['vapidPublicKey', 'FIREBASE_PUBLIC_VAPID_KEY'],
    ['firebaseApiKey', 'FIREBASE_API_KEY'],
    ['firebaseProjectId', 'FIREBASE_PROJECT_ID'],
    ['firebaseMessagingSenderId', 'FIREBASE_MESSAGING_SENDER_ID'],
    ['firebaseAppId', 'FIREBASE_APP_ID'],
  ]) {
    if (process.env[envName]) config[key] = process.env[envName];
  }
  res.json(config);
});

// Startup FCM diagnostics - logs whether server-side push credentials exist.
function logFcmStartupStatus() {
  const hasB64 = !!process.env.FIREBASE_SERVICE_ACCOUNT_B64;
  const hasParts = !!(process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY);
  if (hasB64 || hasParts) {
    try {
      const creds = hasB64
        ? JSON.parse(Buffer.from(process.env.FIREBASE_SERVICE_ACCOUNT_B64, 'base64').toString('utf8'))
        : { project_id: process.env.FIREBASE_PROJECT_ID };
      console.log(`[FCM] Firebase Admin ENABLED for project: ${creds.project_id || creds.projectId || 'unknown'}`);
    } catch (e) {
      console.log('[FCM] Firebase Admin ENABLED (project ID not parseable from env)');
    }
  } else {
    console.log('[FCM] Firebase Admin DISABLED - no server-side credentials configured');
    console.log('[FCM] Missing Render env vars: FIREBASE_SERVICE_ACCOUNT_B64 (preferred) OR FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY');
    console.log('[FCM] Android google-services.json cannot replace server credentials');
  }
}

// YouJey: simplified version endpoint
app.get('/api/version', (req, res) => {
  res.json({
    version: 'v1.0.0',
    deployment: process.env.RENDER_DEPLOYMENT_ID || null,
    app: 'YouJey',
    now: new Date().toISOString(),
  });
});

// Public list of Shorts categories (no auth).
app.get('/api/shorts/categories', (req, res) => {
  try {
    res.json({ categories: shortsFeed.categories() });
  } catch (e) {
    console.error('shorts:categories error', e.message);
    res.status(500).json({ error: 'Server error' });
  }
});

// Shorts feed - YouTube short videos. Public and account-free: GET is used by
// the simple fallback path, POST is kept for older clients.
async function shortsFeedHandler(req, res) {
  try {
    const body = req.method === 'POST' ? (req.body || {}) : {};
    const category = body.category || req.query.category || 'trending';
    const excludeRaw = body.exclude != null ? body.exclude : req.query.exclude;
    const result = await shortsFeed.feed(category, req.query.nextToken, req.query.refresh, {
      key: req.ip || 'local',
      exclude: parseIdList(excludeRaw),
    });
    res.json(result);
  } catch (e) {
    console.error('shorts:feed error', e.message);
    res.status(502).json({ error: 'shorts feed unavailable', detail: e.message.slice(0, 200) });
  }
}
app.get('/api/shorts/feed', shortsFeedHandler);
app.post('/api/shorts/feed', shortsFeedHandler);

// Shorts refresh - returns a curated 50-clip cycle from the client's local
// recommendation seeds. No account or session is involved.
app.post('/api/shorts/refresh', async (req, res) => {
  try {
    const body = req.body || {};
    const category = body.category || req.query.category || 'trending';
    const nonce = String(body.nonce || body.requestId || '');
    const result = await shortsFeed.cycle(category, {
      key: req.ip || 'local',
      seeds: parseSeedList(body.seeds),
      exclude: parseIdList(body.exclude),
      nonce,
      force: /^refresh-/.test(nonce),
    });
    res.json(result);
  } catch (e) {
    console.error('shorts:refresh error', e.message);
    res.status(502).json({ error: 'shorts refresh unavailable', detail: e.message.slice(0, 200) });
  }
});

// YouJey: reels report (shared "this clip will not play" signal)
app.post('/api/reels/report', (req, res) => {
  try {
    const { category, videoIds } = req.body || {};
    if (!Array.isArray(videoIds) || !videoIds.length) {
      return res.status(400).json({ error: 'videoIds required' });
    }
    const c = shortsFeed.isKnownCategory(category) ? category : 'trending';
    const valid = videoIds
      .filter((id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(id))
      .slice(0, 20);

    const uid = String(req.ip || 'local');
    const now = Date.now();
    const r = reelsReportRate.get(uid);
    if (r) {
      if (now - r.start > 60000) {
        reelsReportRate.set(uid, { start: now, count: 1 });
      } else if (r.count >= 30) {
        return res.status(429).json({ error: 'Too many reel reports' });
      } else {
        r.count += 1;
      }
    } else {
      reelsReportRate.set(uid, { start: now, count: 1 });
    }

    valid.forEach((id) => shortsFeed.markFailed(c, id, 'client_report'));
    res.json({ ok: true, marked: valid.length });
  } catch (e) {
    console.error('reels:report error', e.message);
    res.status(500).json({ error: 'Failed to process reel report' });
  }
});

// ---------------------------------------------------------------------------
// YouJey: YouTube feed categories
app.get('/api/youtube/categories', async (req, res) => {
  try {
    res.json({ categories: yt.homeCategories() });
  } catch (e) {
    console.error('youtube:categories error', e.message);
    res.status(500).json({ error: 'Server error' });
  }
});

// ---------------------------------------------------------------------------
// YouJey: Search endpoint
// ---------------------------------------------------------------------------
app.get('/api/youjey/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 200);
    if (!q) return res.status(400).json({ error: 'q is required' });
    const filter = String(req.query.filter || 'all').slice(0, 20);
    const result = await yt.search(q, null, filter);
    res.json(result);
  } catch (e) {
    console.error('youjey:search error', e.message);
    res.status(502).json({ error: 'search unavailable', detail: e.message.slice(0, 200) });
  }
});

// ---------------------------------------------------------------------------
// YouJey: Channel info endpoint
// ---------------------------------------------------------------------------
app.get('/api/youjey/channel/:channelId', async (req, res) => {
  try {
    const channelId = String(req.params.channelId || '');
    if (!/^UC[a-zA-Z0-9_-]{22}$/.test(channelId)) return res.status(400).json({ error: 'Invalid channel id' });
    const tab = String(req.query.tab || 'videos').slice(0, 20);
    const token = String(req.query.token || '').slice(0, 4000) || null;
    const skipCache = req.query.refresh === 'true';
    const result = await yt.channel(channelId, tab, token, skipCache);
    res.json(result);
  } catch (e) {
    console.error('youjey:channel error', e.message);
    res.status(502).json({ error: 'channel unavailable', detail: e.message.slice(0, 200) });
  }
});

// ---------------------------------------------------------------------------
// YouJey: Playlist endpoint
// ---------------------------------------------------------------------------
app.get('/api/youjey/playlist/:playlistId', async (req, res) => {
  try {
    const playlistId = String(req.params.playlistId || '');
    if (!ID.test(playlistId) || playlistId.startsWith('VL')) {
      return res.status(400).json({ error: 'Invalid playlist id' });
    }
    const token = String(req.query.token || '').slice(0, 4000) || null;
    const skipCache = req.query.refresh === 'true';
    const result = await yt.playlist(playlistId, token, skipCache);
    res.json(result);
  } catch (e) {
    console.error('youjey:playlist error', e.message);
    res.status(502).json({ error: 'playlist unavailable', detail: e.message.slice(0, 200) });
  }
});

// ---------------------------------------------------------------------------
// YouJey: Subfeed endpoint (channels we follow)
// ---------------------------------------------------------------------------
app.get('/api/youjey/subfeed', async (req, res) => {
  try {
    const ids = String(req.query.channels || '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^UC[a-zA-Z0-9_-]{22}$/.test(s))
      .slice(0, 15);
    if (!ids.length) return res.json({ items: [], hasMore: false });
    const per = Math.max(1, Math.min(6, Number(req.query.per) || 4));
    const cap = Math.max(1, Math.min(40, Number(req.query.cap) || 24));
    const skipCache = req.query.refresh === 'true';
    const out = [];
    for (let i = 0; i < ids.length; i += 4) {
      await Promise.all(ids.slice(i, i + 4).map(async (cid) => {
        try {
          const c = await yt.channel(cid, 'videos', null, skipCache);
          const items = (c.items || []).filter((x) => x.type === 'video').slice(0, per);
          if (c.channelTitle || c.avatar) {
            items.forEach((x) => {
              x.channelId = cid;
              if (c.channelTitle) x.channel = x.channelTitle || c.channelTitle;
              if (c.avatar && !x.avatar) x.avatar = c.avatar;
            });
          }
          out.push(...items);
        } catch (e) {
          console.error(`youjey:subfeed channel ${cid} error`, e.message);
        }
      }));
    }
    out.sort((a, b) => {
      const ta = Date.parse(a.publishedAt || '');
      const tb = Date.parse(b.publishedAt || '');
      if (Number.isFinite(ta) && Number.isFinite(tb)) return tb - ta;
      return 0;
    });
    const seen = new Set();
    const items = [];
    for (const it of out) {
      if (!it.videoId || seen.has(it.videoId)) continue;
      seen.add(it.videoId);
      items.push(it);
      if (items.length >= cap) break;
    }
    res.json({ items, hasMore: false });
  } catch (e) {
    console.error('youjey:subfeed error', e.message);
    res.status(502).json({ error: 'subfeed unavailable', detail: e.message.slice(0, 200) });
  }
});

// ---------------------------------------------------------------------------
// YouJey: FCM status endpoint (simplified - removed chat-specific)
// ---------------------------------------------------------------------------
app.get('/api/fcm/status', async (req, res) => {
  try {
    const adminEnabled = fcmEnabled();
    const projectId = adminEnabled ? (() => {
      try {
        if (process.env.FIREBASE_SERVICE_ACCOUNT_B64) {
          return JSON.parse(Buffer.from(process.env.FIREBASE_SERVICE_ACCOUNT_B64, 'base64').toString('utf8')).project_id;
        }
        return process.env.FIREBASE_PROJECT_ID;
      } catch (e) { return 'unknown'; }
    })() : null;

    res.json({
      firebaseAdmin: adminEnabled ? 'ENABLED' : 'DISABLED',
      firebaseProjectId: projectId,
      note: adminEnabled ? 'FCM is configured. Test push with /api/devices/tokens/sendtest' : 'Set FIREBASE_SERVICE_ACCOUNT_B64 (or FIREBASE_PROJECT_ID/CLIENT_EMAIL/PRIVATE_KEY) in Render env vars to enable FCM.',
    });
  } catch (e) {
    console.error('fcm:status error', e.message);
    res.status(500).json({ error: 'Server error' });
  }
});

// Serve the built web client for any non-API route. This makes /, /shorts and
// deep links work when the React SPA is deployed behind this backend.
app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/')) return next();
  const indexPath = path.join(FRONTEND_DIST, 'index.html');
  if (fs.existsSync(indexPath)) return res.sendFile(indexPath);
  res.status(200).type('html').send(
    '<!doctype html><meta charset="utf-8"><title>YouJey</title>' +
    '<body style="font-family:system-ui;background:#100B1A;color:#f4f1fa;display:flex;align-items:center;justify-content:center;height:100vh;margin:0">' +
    '<div style="text-align:center;max-width:520px;padding:24px">' +
    '<h1 style="color:#8B5CF6;margin:0 0 8px">YouJey</h1>' +
    '<p>The web client is not built on this server yet.</p>' +
    '<p style="color:#9d93b3;font-size:14px">The backend API is running. Build <code>frontend/</code> so <code>frontend/dist</code> exists, then redeploy.</p>' +
    '<p style="color:#9d93b3;font-size:14px">API health: <a style="color:#8B5CF6" href="/api/health">/api/health</a></p>' +
    '</div></body>'
  );
});

// ---------------------------------------------------------------------------
// YouJey: Startup
// ---------------------------------------------------------------------------
function startServer() {
  logFcmStartupStatus();

  server.listen(process.env.PORT || 10000, () => {
    console.log(`🚀 YouJey backend running on port ${process.env.PORT || 10000}`);
    console.log(`📝 Application ID: YouJey`);
    console.log(`🔓 Auth: none (account-free app)`);
    console.log(`📺 YouTube: All endpoints preserved`);
  });
}

startServer();

module.exports = { app, server };