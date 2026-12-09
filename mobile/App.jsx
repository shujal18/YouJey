import React, { useEffect, useState, useRef, useCallback } from 'react';
import { SafeAreaView, StatusBar, View, Text, TouchableOpacity, BackHandler, useWindowDimensions } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Clipboard from '@react-native-clipboard/clipboard';
import { loadSession, logout } from './src/services/auth';
import { setAuthToken } from './src/services/downloadsStore';
import { Icon } from './src/components/AppIcon';
import { VideoSessionProvider } from './src/services/VideoSessionContext';
import LoginScreen from './src/screens/LoginScreen';
import HomeScreen from './src/screens/HomeScreen';
import SettingsScreen from './src/screens/SettingsScreen';
import BatteryGuideScreen from './src/screens/BatteryGuideScreen';
import { isAggressiveOem } from './src/services/battery';
import { ThemeProvider, useTheme } from './src/theme/ThemeContext';
import { YouJeyColors } from './src/theme';
import { startPush, stopPush, deactivateToken } from './src/services/notifications';

const APP_LOCK_KEY = '@youjey_app_lock';
const APP_LOCK_PIN_KEY = '@youjey_app_lock_pin';
const BATTERY_GUIDE_SEEN_KEY = '@youjey_battery_guide_seen';

function Shell() {
  const { theme, booted: themeBooted } = useTheme();
  const { width: winW } = useWindowDimensions();
  const keySize = winW < 360 ? 60 : winW < 410 ? 66 : 72;
  const [session, setSession] = useState(null);
  const [booted, setBooted] = useState(false);
  const [initError, setInitError] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [appLockEnabled, setAppLockEnabled] = useState(false);
  const [appLockPIN, setAppLockPIN] = useState('');
  const [showLockScreen, setShowLockScreen] = useState(false);
  const [lockInput, setLockInput] = useState('');
  const [lockError, setLockError] = useState('');
  const [showBatteryGuide, setShowBatteryGuide] = useState(false);

  const homeBackRef = useRef(null);
  const registerHomeBack = useCallback((fn) => { homeBackRef.current = fn; }, []);
  const openSettings = useCallback(() => setShowSettings(true), []);
  const updateSessionUser = useCallback((u) => setSession((prev) => (prev ? { ...prev, user: u } : prev)), []);

  const handleLockKey = (k) => {
    if (k === '⌫') {
      setLockInput(l => l.slice(0, -1));
      setLockError('');
      return;
    }
    if (lockInput.length >= 4) return;
    const next = lockInput + k;
    setLockInput(next);
    setLockError('');
    if (next.length === 4) {
      if (next === appLockPIN) {
        setShowLockScreen(false);
        setLockInput('');
      } else {
        setLockError('Incorrect PIN. Try again.');
        setLockInput('');
      }
    }
  };

  const handleLogin = (user, token) => {
    setSession({ user, token });
    setAuthToken(token);
    startPush(token).catch(() => {});
  };

  const handleLogout = async () => {
    await logout();
    setAuthToken('');
    stopPush();
    try { await deactivateToken(); } catch (e) { console.warn('logout deactivate failed', e); }
    setSession(null);
    setShowSettings(false);
  };

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const s = await loadSession();
        if (!mounted) return;
        setSession(s);
        if (s) {
          setAuthToken(s.token);
          startPush(s.token).catch(() => {});
        }
        const lockEnabled = await AsyncStorage.getItem(APP_LOCK_KEY);
        const pin = await AsyncStorage.getItem(APP_LOCK_PIN_KEY);
        const lockOn = lockEnabled === 'true' && !!pin;
        setAppLockEnabled(lockEnabled === 'true');
        setAppLockPIN(pin || '');
        if (lockOn) {
          setShowLockScreen(true);
        }
        // First time on a phone with an aggressive battery manager (OPPO, realme,
        // vivo, Xiaomi, Huawei...): show the notification/battery setup guide once
        // so closed-app pop-ups actually work. Re-openable anytime from Settings.
        if (s) {
          const seen = await AsyncStorage.getItem(BATTERY_GUIDE_SEEN_KEY);
          if (seen !== '1' && isAggressiveOem()) {
            await AsyncStorage.setItem(BATTERY_GUIDE_SEEN_KEY, '1');
            if (mounted && !lockOn) setShowBatteryGuide(true);
          }
        }
      } catch (e) {
        console.error('App initialization failed:', e);
        if (mounted) setInitError(e.message);
      } finally {
        if (mounted) setBooted(true);
      }
    })();
    return () => { mounted = false; };
  }, []);

  const backStateRef = useRef({
    showSettings: false,
    showBatteryGuide: false,
    showLockScreen: false,
  });
  backStateRef.current = { showSettings, showBatteryGuide, showLockScreen };

  // Android hardware back always moves through app surfaces; it never closes the app.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      const state = backStateRef.current;
      if (state.showBatteryGuide) {
        setShowBatteryGuide(false);
        return true;
      }
      if (state.showLockScreen) return true;
      if (state.showSettings) {
        setShowSettings(false);
        return true;
      }
      if (homeBackRef.current && homeBackRef.current()) return true;
      return true;
    });
    return () => sub.remove();
  }, []);

  // Show loading screen during initialization
  if (!booted || !themeBooted) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: YouJeyColors.primary, justifyContent: 'center', alignItems: 'center' }}>
        <View style={{ alignItems: 'center' }}>
          <View style={{ width: 80, height: 80, borderRadius: 40, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', marginBottom: 20 }}>
            <Icon name="play-circle" size={42} color={YouJeyColors.primary} />
          </View>
          <Text style={{ color: '#fff', fontSize: 24, fontWeight: '700' }}>YouJey</Text>
          <Text style={{ color: 'rgba(255,255,255,0.8)', fontSize: 14, marginTop: 8 }}>Loading...</Text>
        </View>
      </SafeAreaView>
    );
  }

  // Show error state if initialization failed
  if (initError) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.background, justifyContent: 'center', alignItems: 'center', padding: 24 }}>
        <View style={{ alignItems: 'center', padding: 24 }}>
          <Icon name="alert-circle" size={60} color={theme.danger} style={{ marginBottom: 16 }} />
          <Text style={{ fontSize: 18, fontWeight: '700', color: theme.text, textAlign: 'center', marginBottom: 8 }}>Failed to Initialize</Text>
          <Text style={{ color: theme.textSecondary, textAlign: 'center', marginBottom: 24 }}>{initError}</Text>
          <TouchableOpacity onPress={() => { setInitError(null); setBooted(false); }} style={{ backgroundColor: theme.primary, paddingHorizontal: 24, paddingVertical: 12, borderRadius: 10 }}>
            <Text style={{ color: '#fff', fontWeight: '600', fontSize: 16 }}>Retry</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  if (showLockScreen) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.background, justifyContent: 'center', alignItems: 'center', padding: 24 }}>
        <View style={{ width: '100%', maxWidth: 320, backgroundColor: theme.card, borderRadius: 20, padding: 24, borderWidth: 1, borderColor: theme.border }}>
          <Icon name="lock-closed" size={60} color={theme.primary} style={{ alignSelf: 'center', marginBottom: 16 }} />
          <Text style={{ fontSize: 22, fontWeight: '700', color: theme.text, textAlign: 'center', marginBottom: 8 }}>App Lock</Text>
          <Text style={{ fontSize: 14, color: theme.textSecondary, textAlign: 'center', marginBottom: 24 }}>Enter your PIN to unlock YouJey</Text>
          <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 12, marginBottom: 16 }}>
            {[1, 2, 3, 4].map((i) => (
              <View key={i} style={{ width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: lockInput.length >= i ? theme.primary : theme.border, backgroundColor: lockInput.length >= i ? theme.primary : 'transparent' }} />
            ))}
          </View>
          {lockError ? (
            <Text style={{ color: theme.danger, textAlign: 'center', fontSize: 13, marginBottom: 16 }}>{lockError}</Text>
          ) : null}
          <View style={{ flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: 10 }}>
            {['1','2','3','4','5','6','7','8','9','0','⌫'].map((k) => (
              <TouchableOpacity key={k} onPress={() => handleLockKey(k)} style={{ width: keySize, height: keySize, borderRadius: keySize / 2, backgroundColor: theme.card, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: theme.border }}>
                <Text style={{ fontSize: 22, fontWeight: '600', color: theme.text }}>{k}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </SafeAreaView>
    );
  }

  if (!session) {
    return (
      <>
        <StatusBar barStyle="light-content" backgroundColor={YouJeyColors.primary} />
        <SafeAreaView style={{ flex: 1 }}>
          <LoginScreen onLogin={handleLogin} />
        </SafeAreaView>
      </>
    );
  }

  let content;
  if (showSettings) {
    content = (
      <>
        <StatusBar barStyle={theme.isDark ? 'light-content' : 'dark-content'} backgroundColor={theme.background} />
        <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
          <SettingsScreen
            user={session.user}
            token={session.token}
            onBack={() => setShowSettings(false)}
            onLogout={handleLogout}
            setUser={updateSessionUser}
            appLockEnabled={appLockEnabled}
            appLockPIN={appLockPIN}
            onAppLockChange={async (enabled, newPin) => {
              await AsyncStorage.setItem(APP_LOCK_KEY, enabled ? 'true' : 'false');
              if (newPin) await AsyncStorage.setItem(APP_LOCK_PIN_KEY, newPin);
              setAppLockEnabled(enabled);
              setAppLockPIN(newPin || '');
            }}
            onOpenBatteryGuide={() => setShowBatteryGuide(true)}
          />
        </SafeAreaView>
      </>
    );
  } else {
    content = (
      <>
        <StatusBar barStyle={theme.isDark ? 'light-content' : 'dark-content'} backgroundColor={theme.background} />
        <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
          <HomeScreen
            user={session.user}
            token={session.token}
            onOpenSettings={openSettings}
            registerBackHandler={registerHomeBack}
          />
        </SafeAreaView>
      </>
    );
  }

  return (
    <VideoSessionProvider>
      <View style={{ flex: 1 }}>
        {content}
        {showBatteryGuide && (
          <View
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: theme.background, zIndex: 50, elevation: 20 }}
          >
            <BatteryGuideScreen onClose={() => setShowBatteryGuide(false)} />
          </View>
        )}
      </View>
    </VideoSessionProvider>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <RootErrorBoundary>
        <Shell />
      </RootErrorBoundary>
    </ThemeProvider>
  );
}

class RootErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error, info) {
    console.error('Root crash:', error, info);
  }
  render() {
    if (!this.state.error) return this.props.children;
    const msg = (this.state.error && (this.state.error.message || this.state.error.name)) || String(this.state.error || 'Unknown error');
    const full = (this.state.error && this.state.error.stack) ? String(this.state.error.stack) : '';
    const stack = full.split('\n').slice(0, 8).join('\n');
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: '#6C3CE9', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <View style={{ alignItems: 'center', width: '100%' }}>
          <Text style={{ color: '#fff', fontSize: 18, fontWeight: '700', marginBottom: 8 }}>Something went wrong</Text>
          <Text style={{ color: 'rgba(255,255,255,0.92)', fontSize: 13, textAlign: 'center', marginBottom: 6 }}>
            {msg}
          </Text>
          {!!stack && (
            <Text style={{ color: 'rgba(255,255,255,0.65)', fontSize: 11, textAlign: 'center', marginBottom: 8 }}>
              {stack}
            </Text>
          )}
          <TouchableOpacity
            onPress={() => Clipboard.setString(`YouJey error\n\n${msg}\n\n${full}`)}
            style={{ backgroundColor: 'rgba(255,255,255,0.18)', paddingHorizontal: 18, paddingVertical: 10, borderRadius: 10, marginTop: 8 }}
          >
            <Text style={{ color: '#fff', fontWeight: '700', fontSize: 14 }}>Copy error details</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => this.setState({ error: null })}
            style={{ backgroundColor: '#fff', paddingHorizontal: 26, paddingVertical: 12, borderRadius: 10, marginTop: 8 }}
          >
            <Text style={{ color: '#6C3CE9', fontWeight: '700', fontSize: 15 }}>Retry</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }
}
