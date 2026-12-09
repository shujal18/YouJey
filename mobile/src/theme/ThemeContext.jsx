import React, { createContext, useCallback, useContext, useState, useEffect, useMemo } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

export function hexBlend(a, b, t) {
  const pa = /^#([0-9a-fA-F]{6})$/.exec(a || '');
  const pb = /^#([0-9a-fA-F]{6})$/.exec(b || '');
  if (!pa || !pb) return a;
  const ca = [1, 3, 5].map((i) => parseInt(pa[1].slice(i - 1, i + 1), 16));
  const cb = [1, 3, 5].map((i) => parseInt(pb[1].slice(i - 1, i + 1), 16));
  const m = ca.map((v, i) => Math.round(v + (cb[i] - v) * t));
  return `#${m.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

const ThemeContext = createContext();

export const lightTheme = {
  isDark: false,
  background: '#F8F7FC',
  card: '#FFFFFF',
  text: '#1A1720',
  textSecondary: '#6B6773',
  primary: '#6C3CE9',
  primaryDeep: '#4E22B8',
  primaryLight: '#EEE8FF',
  border: '#E6E2F0',
  inputBg: '#F0EDF8',
  navBg: '#FFFFFF',
  sentBubble: '#6C3CE9',
  sentText: '#FFFFFF',
  receivedBubble: '#1e2529',
  receivedText: '#E8EAEC',
  composerBg: '#FFFFFF',
  danger: '#E53935',
  online: '#7C4DFF',
  readBlue: '#A5D6FF',
};

export const darkTheme = {
  isDark: true,
  // YouJey premium dark purple palette - consistent with web app
  background: '#100B1A',
  card: '#1F1630',
  text: '#F4F1FA',
  textSecondary: '#9D93B3',
  primary: '#8B5CF6',
  primaryDeep: '#7C3AED',
  primaryLight: '#2A2040',
  border: '#2E2A38',
  inputBg: '#262033',
  navBg: '#1F1630',
  sentBubble: '#8B5CF6',
  sentText: '#FFFFFF',
  receivedBubble: '#1e2529',
  receivedText: '#E8EAEC',
  composerBg: '#1F1630',
  danger: '#F2555A',
  online: '#8B5CF6',
  readBlue: '#A5D6FF',
};

const THEME_KEY = '@youjey_theme';

export function ThemeProvider({ children }) {
  const [mode, setMode] = useState('dark');
  const [booted, setBooted] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const savedMode = await AsyncStorage.getItem(THEME_KEY);
        if (savedMode) setMode(savedMode);
      } catch (e) {
        console.warn('theme load failed', e);
      } finally {
        setBooted(true);
      }
    })();
  }, []);

  const changeMode = useCallback((m) => {
    setMode(m);
    AsyncStorage.setItem(THEME_KEY, m).catch(() => {});
  }, []);

  const theme = useMemo(() => {
    const base = mode === 'dark' ? darkTheme : lightTheme;
    return {
      ...base,
      sentBubble: base.primary,
      sentText: '#FFFFFF',
      receivedBubble: '#1e2529',
      receivedText: '#E8EAEC',
    };
  }, [mode]);

  const value = useMemo(() => ({
    theme, mode, setMode: changeMode, booted,
  }), [theme, mode, changeMode, booted]);

  return (
    <ThemeContext.Provider value={value}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) return { theme: lightTheme, mode: 'dark', setMode: () => {} };
  return context;
}