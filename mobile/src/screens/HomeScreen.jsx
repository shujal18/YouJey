// YouJey mobile shell: three tabs — Home (YouTube feed), Shorts and Downloads.
// No chat, contacts, calls or presence.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import ReelsScreen from './ReelsScreen';
import YoutubeHomeScreen from './YoutubeHomeScreen';
import DownloadsScreen from './DownloadsScreen';
import BottomTabBar from '../components/BottomTabBar';

export default function HomeScreen({ user, token, onOpenSettings, registerBackHandler }) {
  const { theme } = useTheme();
  const [tab, setTab] = useState('home');
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const youtubeBackRef = useRef(null);
  const registerYoutubeBack = useCallback((fn) => { youtubeBackRef.current = fn; }, []);
  const [reelsRefreshTick, setReelsRefreshTick] = useState(0);
  const [homeRefreshTick, setHomeRefreshTick] = useState(0);

  const switchTab = useCallback((next) => {
    if (tabRef.current === next) return;
    setTab(next);
    if (next === 'shorts') setReelsRefreshTick((t) => t + 1);
    if (next === 'home') setHomeRefreshTick((t) => t + 1);
  }, []);

  const openHomeTab = useCallback(() => switchTab('home'), [switchTab]);
  const openShortsTab = useCallback(() => switchTab('shorts'), [switchTab]);

  useEffect(() => {
    if (typeof registerBackHandler !== 'function') return undefined;
    const onBack = () => {
      if (youtubeBackRef.current && youtubeBackRef.current()) return true;
      if (tabRef.current !== 'home') {
        setTab('home');
        return true;
      }
      return true;
    };
    registerBackHandler(onBack);
    return () => {
      if (typeof registerBackHandler === 'function') registerBackHandler(null);
    };
  }, [registerBackHandler]);

  return (
    <View style={{ flex: 1, backgroundColor: theme.background }}>
      {tab === 'home' && (
        <YoutubeHomeScreen
          token={token}
          refreshTick={homeRefreshTick}
          onOpenSettings={onOpenSettings}
          onChangeToShorts={openShortsTab}
          registerBackHandler={registerYoutubeBack}
        />
      )}

      {tab === 'shorts' && (
        <ReelsScreen token={token} user={user} refreshTick={reelsRefreshTick} onBack={openHomeTab} />
      )}

      {tab === 'downloads' && (
        <DownloadsScreen onBack={openHomeTab} />
      )}

      {tab !== 'shorts' && (
        <BottomTabBar active={tab} onChange={switchTab} theme={theme} />
      )}
    </View>
  );
}
