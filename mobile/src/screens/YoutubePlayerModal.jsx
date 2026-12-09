// Native player modal: backend-proxied DASH (adaptive HD + AAC) with the same
// muxed progressive proxy as a fallback, quality/speed/audio-only controls,
// backend metadata (RYD + SponsorBlock), chapters, related videos, watch
// history and save/playlist/subscribe actions.
//
// Playback is native only. This modal previously fell back to a YouTube embed
// WebView when a stream failed, which surfaced the iframe player's error 153
// ("player configuration error") and hid the real Media3 failure. It now reports
// the actual error and offers a retry.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, Text, TouchableOpacity, Modal, Image, ScrollView, FlatList,
  StyleSheet, ActivityIndicator, Dimensions, Platform, StatusBar, useWindowDimensions,
} from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import { Icon } from '../components/AppIcon';
import YouJeyVideoPlayer from '../components/video/YouJeyVideoPlayer';
import { VIDEO_ACCENT } from '../components/video/videoConfig';
import { fs } from '../utils/size';
import { thumbUrl } from '../services/downloadsStore';
import { getProxyPlayback, dashProxyUrl, mediaProxyUrl } from '../services/ytPlayback';
import { useVideoSession } from '../services/VideoSessionContext';
import makeYoutubeApi from '../services/youtubeApi';
import {
  addHistory, isBookmarked, toggleBookmark, isSubscribed, toggleSubscribe,
  playlistNames, itemInPlaylist, togglePlaylistItem,
} from '../services/library';

function fmt(sec) {
  if (!sec || sec < 0) return '0:00';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

export default function YoutubePlayerModal({ item: initial, authHeaders, token, onClose, onOpenChannel, onOpenPlaylist, onDownload, dlMap }) {
  const { theme } = useTheme();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const videoSession = useVideoSession();
  const [cur, setCur] = useState(initial);
  const [fullscreen, setFullscreen] = useState(false);
  const topInset = Platform.OS === 'android' ? (StatusBar.currentHeight || 0) : 0;
  const theaterHeight = Math.round(Math.min(
    Math.max(windowWidth * 9 / 16, windowHeight * 0.54),
    Math.max(fs(180), windowHeight - topInset - fs(48)),
  ));
  const playerRef = useRef(null);
  const errorAttemptsRef = useRef(0);

  const [info, setInfo] = useState(null);
  const [loading, setLoading] = useState(true);
  const [stream, setStream] = useState(null);
  const [playing, setPlaying] = useState(true);
  const [pos, setPos] = useState(0);
  const [dur, setDur] = useState(0);
  const [playError, setPlayError] = useState(null);
  const [speed, setSpeed] = useState(1);
  const [maxHeight, setMaxHeight] = useState(720);
  const [streaming, setStreaming] = useState(false);
  const [audioOnly, setAudioOnly] = useState(false);
  const [descOpen, setDescOpen] = useState(false);
  const [showPlaylist, setShowPlaylist] = useState(false);
  const [showDl, setShowDl] = useState(false);
  const [nextVideo, setNextVideo] = useState(null);
  const [useDash, setUseDash] = useState(false);
  const [muxFallback, setMuxFallback] = useState(false);
  const nextTimerRef = useRef(null);
  const recoveringRef = useRef(false);
  const suppressRef = useRef(0);
  const playingRef = useRef(playing);
  const posRef = useRef(0);

  useEffect(() => { playingRef.current = playing; }, [playing]);

  const [saved, setSaved] = useState(isBookmarked(initial.videoId));
  const [subbed, setSubbed] = useState(isSubscribed(initial.channelId));
  const [playlistsDirty, setPlaylistsDirty] = useState(0);

  useEffect(() => {
    playlistNames();
  }, [playlistsDirty]);

  const api = makeYoutubeApi(token);

  const loadVideo = (v) => {
    setCur(v);
    setLoading(true);
    setInfo(null);
    setStream(null);
    setPos(0);
    setDur(0);
    setMaxHeight(720);
    setSpeed(1);
    setPlayError(null);
    setAudioOnly(false);
    setUseDash(false);
    setMuxFallback(false);
    recoveringRef.current = false;
    errorAttemptsRef.current = 0;
    setSaved(isBookmarked(v.videoId));
    setSubbed(isSubscribed(v.channelId));
    addHistory(v).catch(() => {});
    // Playback must not wait for metadata: /api/yt/streams can take several
    // seconds on a cold backend, while metadata is still fetched in parallel.
    // getProxyPlayback falls back to itag=best, so the player can start even if
    // the metadata request fails entirely.
    getProxyPlayback(v.videoId, token, { maxHeight: 720 })
      .then((s) => {
        setStream(s);
        setLoading(false);
      })
      .catch(() => setLoading(false));
    api.video(v.videoId)
      .then((i) => {
        setInfo(i);
        if (i && i.lengthSeconds) setDur(i.lengthSeconds);
      })
      .catch(() => {});
  };

  useEffect(() => {
    loadVideo(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial.videoId]);

  const selectQuality = async (height) => {
    if (height === maxHeight || loading) return;
    setStreaming(true);
    // The quality picker deals in progressive (muxed) tracks. Selecting a
    // height switches off DASH so the requested cap is actually enforced.
    setUseDash(false);
    setMuxFallback(false);
    try {
      const s = await getProxyPlayback(cur.videoId, token, { maxHeight: height });
      if (s) {
        setMaxHeight(height);
        setStream(s);
      }
    } catch (e) {}
    setStreaming(false);
  };

  const handlePlayerTime = useCallback((payload) => {
    const t = Number(payload && payload.currentTime) || 0;
    posRef.current = t;
    setPos(t);
    if (Date.now() < suppressRef.current) return;
    const segs = info?.sponsorSegments || [];
    for (const seg of segs) {
      if (t >= seg.start && t < seg.end) {
        if (playerRef.current) playerRef.current.seek(seg.end, { silent: true });
        return;
      }
    }
  }, [info]);

  const handlePlayerPlayChange = useCallback((nextPlaying) => {
    const value = !!nextPlaying;
    playingRef.current = value;
    setPlaying(value);
    if (Date.now() < suppressRef.current) return;
  }, []);

  const handlePlayerSeek = useCallback((target) => {
    const t = Number(target) || 0;
    posRef.current = t;
    setPos(t);
  }, []);

  const handlePlayerRate = useCallback((rate) => {
    const next = Number(rate) || 1;
    setSpeed(next);
  }, []);

  const cancelNext = () => {
    if (nextTimerRef.current) clearTimeout(nextTimerRef.current);
    nextTimerRef.current = null;
    setNextVideo(null);
  };

  const handleEnd = () => {
    playingRef.current = false;
    const rel = (info?.related || []).find((r) => r && r.videoId && r.type !== 'channel' && r.type !== 'playlist');
    if (!rel || !cur.videoId) return;
    setNextVideo(rel);
    if (nextTimerRef.current) clearTimeout(nextTimerRef.current);
    nextTimerRef.current = setTimeout(() => {
      nextTimerRef.current = null;
      setNextVideo(null);
      loadVideo(rel);
    }, 4000);
  };

  useEffect(() => () => { if (nextTimerRef.current) clearTimeout(nextTimerRef.current); }, []);

  const toggleSaved = async () => {
    setSaved(await toggleBookmark({
      videoId: cur.videoId,
      title: info?.title || cur.title,
      thumbnailUrl: cur.thumbnailUrl,
      durationSeconds: dur || cur.durationSeconds,
      channelTitle: cur.channelTitle || info?.channel,
      channelId: cur.channelId || info?.channelId,
    }));
  };

  const toggleSub = async () => {
    const ch = {
      channelId: cur.channelId || info?.channelId,
      channelTitle: cur.channelTitle || info?.channel,
      avatar: cur.thumbnailUrl || (info?.channel ? '' : ''),
    };
    if (!ch.channelId) return;
    setSubbed(await toggleSubscribe(ch));
  };

  const togglePlaylist = async (name) => {
    await togglePlaylistItem(name, {
      videoId: cur.videoId,
      title: info?.title || cur.title,
      thumbnailUrl: cur.thumbnailUrl,
      durationSeconds: dur || cur.durationSeconds,
      channelTitle: cur.channelTitle || info?.channel,
      channelId: cur.channelId || info?.channelId,
    });
    setPlaylistsDirty((x) => x + 1);
  };

  const dl = dlMap || {};
  const dlState = dl[`${cur.videoId}:video`];
  const dlAud = dl[`${cur.videoId}:audio`];

  const dlIcon = (st) => (!st ? 'download-outline' : st.status === 'done' ? 'checkmark-circle' : st.status === 'error' ? 'close-circle' : 'time-outline');
  const dlColor = (st) => (!st ? theme.text : st.status === 'done' ? theme.primary : st.status === 'error' ? theme.danger : theme.textSecondary);

  // Device-resolved adaptive streams already carry signed googlevideo URLs, so
  // routing them through the backend DASH manifest only adds a bot-checked hop.
  // Use the muxed byte proxy for those instead; keep DASH for proxy-resolved
  // adaptive streams where the manifest is the only way to pair the tracks.
  const deviceAdaptive = stream?.source === 'device' && stream.videoHasAudio === false;
  const needsDashAudio = !!stream?.audioUrl && stream.videoHasAudio === false && !deviceAdaptive;
  const useMuxed = muxFallback || deviceAdaptive;
  const streamSrc = audioOnly
    ? (stream?.audioUrl || stream?.videoUrl)
    : (useMuxed ? mediaProxyUrl(cur.videoId, token, 'best', maxHeight) : (stream?.videoUrl || stream?.audioUrl));
  const dashSrc = dashProxyUrl(cur.videoId, token);
  const usingDash = (useDash || (needsDashAudio && !muxFallback)) && !audioOnly && !deviceAdaptive;
  const sourceUri = usingDash ? dashSrc : streamSrc;
  const sourceType = usingDash ? 'mpd' : 'mp4';

  const recoverPlayback = useCallback(() => {
    if (recoveringRef.current || playError || playingRef.current === false) return;
    recoveringRef.current = true;
    setStreaming(true);
    if (!muxFallback) {
      setMuxFallback(true);
      setUseDash(false);
      setPlayError(null);
      setTimeout(() => { recoveringRef.current = false; setStreaming(false); }, 1500);
      return;
    }
    getProxyPlayback(cur.videoId, token, { maxHeight, retry: true })
      .then((nextStream) => {
        setStream(nextStream);
        errorAttemptsRef.current = 0;
        setMuxFallback(false);
        setUseDash(!!nextStream.audioUrl && !nextStream.videoHasAudio);
      })
      .catch(() => {})
      .finally(() => { recoveringRef.current = false; setStreaming(false); });
  }, [cur.videoId, loading, maxHeight, muxFallback, playError, stream, token]);

  const availableQualities = ['Auto'];
  if (stream?.height && stream.videoHasAudio !== false) availableQualities.push(`${stream.height}p`);

  const handleMinimize = () => {
    if (!sourceUri) return;
    const currentState = playerRef.current && playerRef.current.getState ? playerRef.current.getState() : null;
    videoSession.openSession({
      source: { uri: sourceUri, type: sourceType },
      title: info?.title || cur.title,
      position: posRef.current,
      rate: currentState ? currentState.playbackRate : (speed || 1),
      muted: currentState ? currentState.muted : false,
      volume: currentState ? currentState.volume : 1,
      availableQualities,
      onRetry: recoverPlayback,
      onQualityChange: selectQuality,
    });
    if (onClose) onClose();
  };

  const handleClose = () => {
    if (onClose) onClose();
  };

  const handleFullscreenChange = useCallback((value) => {
    setFullscreen(!!value);
  }, []);

  const handleHardwareBack = useCallback(() => {
    if (fullscreen) {
      setFullscreen(false);
      return;
    }
    handleClose();
  }, [fullscreen, handleClose]);

  return (
    <Modal visible transparent={false} animationType="slide" onRequestClose={handleHardwareBack}>
      <View style={[
        styles.root,
        { backgroundColor: theme.background, paddingTop: fullscreen ? 0 : topInset },
      ]}>
        <View style={[
          styles.videoWrap,
          fullscreen ? styles.videoWrapFullscreen : { height: theaterHeight },
        ]}>
          <YouJeyVideoPlayer
            ref={playerRef}
            style={styles.video}
            fullscreen={fullscreen}
            contentKey={cur.videoId}
            onFullscreenChange={handleFullscreenChange}
            source={{ uri: sourceUri, type: sourceType }}
            title={info?.title || cur.title}
            initialTime={posRef.current}
            initialRate={speed}
            loading={loading || (!sourceUri && !playError)}
            error={playError}
            statusLabel={streaming ? 'Refreshing stream…' : undefined}
            availableQualities={availableQualities}
            onLoad={(meta) => { if (meta && meta.duration) setDur(meta.duration); }}
            onTimeUpdate={handlePlayerTime}
            onPlayChange={handlePlayerPlayChange}
            onSeek={handlePlayerSeek}
            onRateChange={handlePlayerRate}
            onEnd={handleEnd}
            onError={(detail) => {
              errorAttemptsRef.current += 1;
              if (errorAttemptsRef.current > 4) {
                setPlayError(detail || 'Playback failed');
                return;
              }
              if (usingDash) {
                setMuxFallback(true);
                setUseDash(false);
                setPlayError(null);
                return;
              }
              if (!muxFallback && stream) {
                setMuxFallback(true);
                setPlayError(null);
                return;
              }
              setPlayError(detail || 'Playback failed');
            }}
            onRetry={recoverPlayback}
            onQualityChange={selectQuality}
            onMinimize={handleMinimize}
            onBack={handleClose}
          />
        </View>

        {!fullscreen && nextVideo && (
          <TouchableOpacity style={styles.nextBanner} activeOpacity={0.9} onPress={cancelNext}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: '#fff', fontSize: fs(12), fontWeight: '700' }} numberOfLines={1}>
                Up next: {nextVideo.title}
              </Text>
              <Text style={{ color: '#cbb6f5', fontSize: fs(11) }} numberOfLines={1}>
                by {nextVideo.channelTitle} · playing in a moment
              </Text>
            </View>
            <Text style={{ color: theme.primary, fontSize: fs(12), fontWeight: '800', marginLeft: 10 }}>Cancel</Text>
          </TouchableOpacity>
        )}

        {!fullscreen && (
          <ScrollView contentContainerStyle={{ paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
          <View style={styles.titleBlock}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Text style={[styles.title, { color: theme.text, flex: 1 }]} numberOfLines={2}>
                {info?.dearrow?.title || info?.title || cur.title}
              </Text>
              {!!info?.dearrow?.title && info.title !== info.dearrow.title && (
                <Text style={[styles.dearrowTag, { backgroundColor: theme.primaryLight, color: theme.primary }]}>DeArrow</Text>
              )}
            </View>
            <TouchableOpacity
              onPress={() => {
                onClose && onClose();
                onOpenChannel && onOpenChannel({
                  channelId: cur.channelId || info?.channelId,
                  channelTitle: cur.channelTitle || info?.channel,
                  avatar: cur.thumbnailUrl || '',
                });
              }}
            >
              <Text style={[styles.channel, { color: theme.primary }]}>{cur.channelTitle || info?.channel}</Text>
            </TouchableOpacity>
            <View style={styles.metaRow}>
              {info?.viewCount ? <Text style={[styles.meta, { color: theme.textSecondary }]}>{Number(info.viewCount).toLocaleString()} views</Text> : null}
              {info?.publishedTime ? <Text style={[styles.meta, { color: theme.textSecondary }]}>{info.publishedTime}</Text> : null}
              {info?.likeCount ? <Text style={[styles.meta, { color: theme.textSecondary }]}>👍 {info.likeCount}</Text> : null}
              {info?.ryd?.dislikes ? <Text style={[styles.meta, { color: theme.textSecondary }]}>👎 {info.ryd.dislikes.toLocaleString()}</Text> : null}
            </View>

            <View style={styles.toolRow}>
              <TouchableOpacity style={styles.toolBtn} onPress={() => setShowDl(!showDl)}>
                <Icon name={dlState && dlState.status === 'done' ? 'checkmark-circle' : 'download-outline'} size={20} color={theme.text} />
                <Text style={[styles.toolText, { color: theme.text }]}>Download</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.toolBtn} onPress={toggleSaved}>
                <Icon name={saved ? 'bookmark' : 'bookmark-outline'} size={20} color={saved ? theme.primary : theme.text} />
                <Text style={[styles.toolText, { color: theme.text }]}>{saved ? 'Saved' : 'Save'}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.toolBtn} onPress={toggleSub} disabled={!cur.channelId && !info?.channelId}>
                <Icon name={subbed ? 'notifications' : 'notifications-outline'} size={20} color={subbed ? theme.primary : theme.text} />
                <Text style={[styles.toolText, { color: theme.text }]}>{subbed ? 'Subscribed' : 'Subscribe'}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.toolBtn} onPress={() => setShowPlaylist(!showPlaylist)}>
                <Icon name="list-outline" size={20} color={theme.text} />
                <Text style={[styles.toolText, { color: theme.text }]}>Playlist</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.toolBtn} onPress={() => setAudioOnly(!audioOnly)} disabled={!stream?.audioUrl}>
                <Icon name="headset-outline" size={20} color={audioOnly ? theme.primary : theme.text} />
                <Text style={[styles.toolText, { color: theme.text }]}>Audio</Text>
              </TouchableOpacity>
            </View>

            {showPlaylist && (
              <View style={[styles.playlistPanel, { backgroundColor: theme.inputBg }]}>
                <Text style={[styles.playlistTitle, { color: theme.text }]}>Add to playlist</Text>
                {playlistNames().length === 0 ? (
                  <Text style={{ color: theme.textSecondary, fontSize: fs(12) }}>Create a playlist in Library first.</Text>
                ) : (
                  playlistNames().map((name) => (
                    <TouchableOpacity key={name} style={styles.playlistRow} onPress={() => togglePlaylist(name)}>
                      <Icon name={itemInPlaylist(name, cur.videoId) ? 'checkmark-circle' : 'ellipse-outline'} size={18} color={itemInPlaylist(name, cur.videoId) ? theme.primary : theme.textSecondary} />
                      <Text style={{ color: theme.text, fontSize: fs(13), fontWeight: '600', marginLeft: 8 }}>{name}</Text>
                    </TouchableOpacity>
                  ))
                )}
              </View>
            )}

            {showDl && (
              <View style={[styles.playlistPanel, { backgroundColor: theme.inputBg }]}>
                <Text style={[styles.playlistTitle, { color: theme.text }]}>Save to downloads</Text>
                <TouchableOpacity style={styles.playlistRow} onPress={() => { onDownload && onDownload(cur, { mode: 'video' }); }}>
                  <Icon name={dlIcon(dlState)} size={18} color={dlColor(dlState)} />
                  <Text style={{ color: theme.text, fontSize: fs(13), fontWeight: '600', marginLeft: 8 }}>Video (480p)</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.playlistRow} onPress={() => { onDownload && onDownload(cur, { mode: 'audio' }); }}>
                  <Icon name={dlIcon(dlAud)} size={18} color={dlColor(dlAud)} />
                  <Text style={{ color: theme.text, fontSize: fs(13), fontWeight: '600', marginLeft: 8 }}>Audio (m4a)</Text>
                </TouchableOpacity>
              </View>
            )}

            {dur > 0 && (
              <View style={styles.progressRow}>
                <Text style={[styles.progressText, { color: theme.textSecondary }]}>{fmt(pos)}</Text>
                <View style={styles.progressTrack}>
                  <View style={[styles.progressFill, { width: `${dur ? Math.min(100, (pos / dur) * 100) : 0}%` }]} />
                </View>
                <Text style={[styles.progressText, { color: theme.textSecondary }]}>{fmt(dur)}</Text>
              </View>
            )}

            {!!info?.sponsorSegments && info.sponsorSegments.length > 0 && (
              <Text style={{ color: theme.textSecondary, fontSize: fs(11), marginTop: 8 }}>
                ⏭ SponsorBlock: {info.sponsorSegments.length} segment{info.sponsorSegments.length > 1 ? 's' : ''} will be skipped
              </Text>
            )}

            {!!info?.description && (
              <View style={[styles.descBox, { backgroundColor: theme.inputBg }]}>
                <Text style={[styles.desc, { color: theme.text }]} numberOfLines={descOpen ? 0 : 4}>
                  {info.description}
                </Text>
                <TouchableOpacity onPress={() => setDescOpen(!descOpen)}>
                  <Text style={{ color: theme.primary, fontSize: fs(12), fontWeight: '700', marginTop: 4 }}>
                    {descOpen ? 'Show less' : 'Show more'}
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </View>

          {!!info?.chapters && info.chapters.length > 0 && (
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: theme.text }]}>Chapters</Text>
              {info.chapters.map((ch, i) => (
                <TouchableOpacity
                  key={i}
                  style={styles.chapterRow}
                  onPress={() => {
                    if (!playerRef.current || playError) return;
                    playerRef.current.seek(ch.start);
                  }}
                >
                  <Text style={[styles.chapterTime, { color: theme.primary }]}>{fmt(ch.start)}</Text>
                  <Text style={[styles.chapterTitle, { color: theme.text }]} numberOfLines={2}>{ch.title}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}

          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: theme.text }]}>Up next</Text>
            {loading || !info ? (
              <ActivityIndicator color={theme.primary} style={{ marginVertical: 20 }} />
            ) : info.related && info.related.length ? (
              <FlatList
                data={info.related}
                keyExtractor={(r, i) => r.videoId || r.playlistId || `r${i}`}
                scrollEnabled={false}
                renderItem={({ item: r }) => {
                  if (r.type === 'playlist') {
                    return (
                      <TouchableOpacity style={styles.relRow} onPress={() => { onClose && onClose(); onOpenPlaylist && onOpenPlaylist(r.playlistId); }}>
                        <View style={styles.relThumbWrap}>
                          <Image source={{ uri: thumbUrl(r) }} style={styles.relThumb} resizeMode="cover" />
                          <View style={styles.relPlayBadge}>
                            <Icon name="play" size={12} color="#fff" />
                          </View>
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.relText, { color: theme.text }]} numberOfLines={2}>{r.title}</Text>
                          <Text style={{ color: theme.textSecondary, fontSize: fs(11) }} numberOfLines={1}>{r.channelTitle}</Text>
                        </View>
                        <Icon name="list" size={15} color={theme.textSecondary} />
                      </TouchableOpacity>
                    );
                  }
                  if (r.type === 'channel') {
                    return (
                      <TouchableOpacity style={styles.relRow} onPress={() => { onClose && onClose(); onOpenChannel && onOpenChannel(r); }}>
                        <Image source={{ uri: thumbUrl(r) }} style={styles.relAvatar} resizeMode="cover" />
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.relText, { color: theme.text }]} numberOfLines={1}>{r.channelTitle}</Text>
                          <Text style={{ color: theme.textSecondary, fontSize: fs(11) }}>{r.subscribers}</Text>
                        </View>
                      </TouchableOpacity>
                    );
                  }
                  return (
                    <TouchableOpacity style={styles.relRow} onPress={() => loadVideo(r)}>
                      <View style={styles.relThumbWrap}>
                        <Image source={{ uri: thumbUrl(r) }} style={styles.relThumb} resizeMode="cover" />
                        <View style={styles.relDur}>
                          <Text style={{ color: '#fff', fontSize: fs(10), fontWeight: '700' }}>{fmt(r.durationSeconds)}</Text>
                        </View>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.relText, { color: theme.text }]} numberOfLines={2}>{r.title}</Text>
                        <Text style={{ color: theme.textSecondary, fontSize: fs(11) }} numberOfLines={1}>{r.channelTitle}</Text>
                      </View>
                    </TouchableOpacity>
                  );
                }}
              />
            ) : (
              <Text style={{ color: theme.textSecondary, fontSize: fs(13), textAlign: 'center', marginTop: 16 }}>No related videos.</Text>
            )}
          </View>
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  videoWrap: { backgroundColor: '#000' },
  videoWrapFullscreen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 100,
    elevation: 30,
  },
  video: { flex: 1 },
  videoLoading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  streamingBadge: { position: 'absolute', top: 8, right: 8, backgroundColor: 'rgba(16,11,26,0.7)', borderRadius: 14, padding: 8 },
  nextBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(16,11,26,0.95)',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  dearrowTag: { fontSize: fs(9), fontWeight: '900', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 8, marginLeft: 8 },
  titleBlock: { paddingHorizontal: 16, paddingTop: 12 },
  title: { fontSize: fs(16), fontWeight: '800', lineHeight: 22 },
  channel: { fontSize: fs(14), fontWeight: '700', marginTop: 8 },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 6 },
  meta: { fontSize: fs(12) },
  toolRow: { flexDirection: 'row', marginTop: 14, gap: 14 },
  toolBtn: { alignItems: 'center', gap: 3, minWidth: 40 },
  toolText: { fontSize: fs(11), fontWeight: '600' },
  playlistPanel: { borderRadius: 12, padding: 12, marginTop: 12 },
  playlistTitle: { fontSize: fs(13), fontWeight: '800', marginBottom: 8 },
  playlistRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6 },
  playerControls: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 12,
    paddingHorizontal: 12,
    paddingTop: 18,
    paddingBottom: 10,
    backgroundColor: 'rgba(6,4,12,0.86)',
  },
  seekHit: { height: 22, justifyContent: 'center' },
  seekTrack: { height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.28)' },
  seekFill: { height: 4, borderRadius: 2, backgroundColor: VIDEO_ACCENT },
  seekKnob: {
    position: 'absolute',
    top: -3,
    width: 10,
    height: 10,
    marginLeft: -5,
    borderRadius: 5,
    backgroundColor: '#fff',
    shadowColor: '#000',
    shadowOpacity: 0.5,
    shadowRadius: 3,
    elevation: 3,
  },
  controlRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  controlBtn: { width: 30, height: 32, alignItems: 'center', justifyContent: 'center' },
  playBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: 'rgba(255,255,255,0.16)' },
  controlTime: { color: '#fff', fontSize: fs(10), fontWeight: '700', flex: 1, marginHorizontal: 2 },
  bufferBadge: { position: 'absolute', top: '45%', left: '50%', marginLeft: -14, marginTop: -14, zIndex: 11 },
  playerSettingsPanel: {
    position: 'absolute',
    right: 10,
    top: 58,
    zIndex: 13,
    width: Math.min(340, Dimensions.get('window').width - 24),
    padding: 14,
    borderRadius: 14,
    backgroundColor: 'rgba(12,10,18,0.94)',
  },
  playerSettingsHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  playerSettingsTitle: { fontSize: fs(14), fontWeight: '800' },
  playerSettingsGroup: { fontSize: fs(11), fontWeight: '700', marginTop: 8, marginBottom: 6 },
  playerSettingsOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  playerSettingsOption: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 14 },
  playerSettingsNote: { fontSize: fs(10), marginTop: 8 },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 },
  progressText: { fontSize: fs(11), fontWeight: '600' },
  progressTrack: { flex: 1, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.15)', overflow: 'hidden' },
  progressFill: { height: 4, borderRadius: 2, backgroundColor: VIDEO_ACCENT },
  descBox: { borderRadius: 12, padding: 12, marginTop: 12 },
  desc: { fontSize: fs(12), lineHeight: 18 },
  section: { paddingHorizontal: 16, marginTop: 22 },
  sectionTitle: { fontSize: fs(15), fontWeight: '800', marginBottom: 10 },
  chapterRow: { flexDirection: 'row', paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(255,255,255,0.08)' },
  chapterTime: { fontSize: fs(12), fontWeight: '700', width: 52 },
  chapterTitle: { flex: 1, fontSize: fs(13) },
  relRow: { flexDirection: 'row', marginBottom: 12, gap: 10 },
  relThumbWrap: { width: 150, height: 84, borderRadius: 10, overflow: 'hidden', backgroundColor: '#000' },
  relThumb: { width: '100%', height: '100%' },
  relText: { fontSize: fs(13), fontWeight: '700' },
  relDur: { position: 'absolute', right: 4, bottom: 4, backgroundColor: 'rgba(16,11,26,0.85)', borderRadius: 4, paddingHorizontal: 4, paddingVertical: 1 },
  relPlayBadge: { position: 'absolute', right: 4, bottom: 4, backgroundColor: 'rgba(16,11,26,0.7)', borderRadius: 10, width: 20, height: 20, alignItems: 'center', justifyContent: 'center' },
  relAvatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#000' },
  wtChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
    borderRadius: 14,
    paddingHorizontal: 9,
    paddingVertical: 4,
    marginTop: 8,
  },
  wtChipText: { fontSize: fs(11), fontWeight: '800' },
  wtBubble: {
    position: 'absolute',
    top: 10,
    left: 24,
    right: 24,
    zIndex: 9,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: 'rgba(0,0,0,0.62)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.85)',
  },
  wtBubbleText: { color: '#fff', fontSize: fs(12), flexShrink: 1 },
  wtGuestChip: {
    position: 'absolute',
    left: 10,
    bottom: 78,
    zIndex: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(0,0,0,0.62)',
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  wtGuestText: { color: '#fff', fontSize: fs(10), fontWeight: '700' },
  wtWaiting: {
    position: 'absolute',
    left: 24,
    right: 24,
    bottom: 12,
    zIndex: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: 'rgba(0,0,0,0.6)',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  wtWaitingText: { color: '#fff', fontSize: fs(12), fontWeight: '700' },
  wtLeftOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 10,
    backgroundColor: 'rgba(8,5,14,0.88)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  wtLeftTitle: { color: '#fff', fontSize: fs(15), fontWeight: '800', textAlign: 'center' },
  wtLeftSub: { color: 'rgba(255,255,255,0.7)', fontSize: fs(12), marginTop: 4 },
  wtLeftBtn: { borderRadius: 20, paddingHorizontal: 16, paddingVertical: 9 },
  wtLeftBtnText: { color: '#fff', fontSize: fs(13), fontWeight: '700' },
  wtLeftGhost: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.45)' },
  wtPanel: { borderRadius: 12, padding: 12, marginTop: 12 },
  wtPanelHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  wtPanelTitle: { fontSize: fs(13), fontWeight: '800' },
  wtLeaveText: { fontSize: fs(12), fontWeight: '800' },
  wtReactions: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 8 },
  wtReactionBtn: { paddingHorizontal: 5, paddingVertical: 3, borderRadius: 10 },
  wtChatList: { maxHeight: 150, marginBottom: 8 },
  wtChatMsg: { fontSize: fs(12), lineHeight: 17, marginBottom: 4 },
  wtChatEmpty: { fontSize: fs(12) },
  wtChatRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  wtInput: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 7,
    fontSize: fs(12),
  },
  wtSend: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  wtHostNote: { fontSize: fs(11), marginTop: 8 },
  wtInviteOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 30,
    elevation: 30,
    backgroundColor: 'rgba(8,5,14,0.62)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  wtInviteCard: {
    width: '100%',
    maxWidth: 420,
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
  },
  wtInviteTitle: { fontSize: fs(14), lineHeight: 20, flexShrink: 1 },
  wtInviteSub: { fontSize: fs(12), marginTop: 8 },
  wtInviteBtn: { borderRadius: 18, paddingHorizontal: 16, paddingVertical: 8 },
  wtInviteAccept: { color: '#fff', fontSize: fs(13), fontWeight: '800' },
  wtInviteDecline: { fontSize: fs(13), fontWeight: '700' },
  wtInviteGhost: { borderWidth: 1 },
});