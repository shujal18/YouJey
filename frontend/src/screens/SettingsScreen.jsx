import React, { useState } from 'react';
import { useTheme } from '../theme/ThemeContext';
import { ChevronRight, Moon, Sun, Monitor, Type } from 'lucide-react';

// YouJey settings are device-level only. There is no account, profile or logout
// because the app is account-free.
export default function SettingsScreen({ onBack }) {
  const { theme, mode, setMode } = useTheme();
  const [fontSize, setFontSize] = useState(() => parseInt(localStorage.getItem('youjey-font') || '16', 10));

  const setFont = (v) => {
    setFontSize(v);
    localStorage.setItem('youjey-font', v);
  };

  const themeOptions = [
    { key: 'system', label: 'System', icon: <Monitor size={18} /> },
    { key: 'light', label: 'Light', icon: <Sun size={18} /> },
    { key: 'dark', label: 'Dark', icon: <Moon size={18} /> },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflowY: 'auto', background: theme.panelBg }}>
      <div style={{
        display: 'flex', alignItems: 'center', gap: 10,
        padding: '12px 16px', background: theme.panelHeader,
        borderBottom: `1px solid ${theme.border}`, position: 'sticky', top: 0, zIndex: 2,
      }}>
        {onBack && (
          <button onClick={onBack} title="Back" className="tf-icon-btn" style={{ color: theme.text, padding: 6, display: 'flex', borderRadius: '50%' }}>
            <ChevronRight size={22} style={{ transform: 'rotate(180deg)' }} />
          </button>
        )}
        <h1 style={{ color: theme.text, fontSize: 20, fontWeight: 700 }}>Settings</h1>
      </div>

      <div style={{ width: '100%', maxWidth: 760, margin: '0 auto', paddingBottom: 8 }}>
        <Section title="Appearance">
          <div style={{ display: 'flex', gap: 8, padding: '12px 16px' }}>
            {themeOptions.map(o => (
              <button key={o.key} onClick={() => setMode(o.key)} style={{
                flex: 1, padding: '10px', borderRadius: 12,
                background: mode === o.key ? theme.primary : theme.inputBg,
                color: mode === o.key ? '#fff' : theme.textSecondary,
                fontSize: 12, fontWeight: 500,
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                cursor: 'pointer', border: 'none',
              }}>
                {o.icon} {o.label}
              </button>
            ))}
          </div>
          <Row label={`Font Size: ${fontSize}px`} icon={<Type size={18} />} chevron={false}>
            <input type="range" min="12" max="22" value={fontSize}
              onChange={(e) => setFont(parseInt(e.target.value, 10))}
              style={{ width: '100%', accentColor: theme.primary }} />
          </Row>
        </Section>

        <div style={{ padding: 24, textAlign: 'center' }}>
          <div style={{ color: theme.textSecondary, fontSize: 13 }}>
            YouJey · Video App · v1.0.0
          </div>
          <div style={{ color: theme.textSecondary, fontSize: 12, marginTop: 6 }}>
            No account needed. History, playlists and preferences are stored on this device.
          </div>
        </div>
      </div>
    </div>
  );
}

function Section({ title, children }) {
  const { theme } = useTheme();
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ padding: '8px 16px', fontSize: 13, fontWeight: 600, color: theme.primary }}>
        {title}
      </div>
      <div style={{ background: theme.card, margin: '0 12px', borderRadius: 16, overflow: 'hidden', boxShadow: theme.shadow }}>
        {children}
      </div>
    </div>
  );
}

function Row({ label, icon, children, onPress, chevron = true, desc }) {
  const { theme } = useTheme();
  return (
    <div onClick={onPress} style={{
      width: '100%', display: 'flex', alignItems: 'center',
      padding: '14px 16px', color: theme.text, fontSize: 14,
      borderBottom: `1px solid ${theme.border}`,
      background: 'transparent', cursor: onPress ? 'pointer' : 'default',
    }}>
      <span style={{ color: theme.primary, marginRight: 12, display: 'flex' }}>{icon}</span>
      <span style={{ flex: 1, textAlign: 'left' }}>
        {label}
        {desc && <div style={{ fontSize: 12, color: theme.textSecondary, marginTop: 2 }}>{desc}</div>}
      </span>
      {children && <span style={{ flex: 1, textAlign: 'right' }}>{children}</span>}
      {chevron && <ChevronRight size={16} color={theme.textSecondary} />}
    </div>
  );
}
