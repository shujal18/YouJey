import React, { useState } from 'react';
import {
  View, Text, TouchableOpacity, Switch, ScrollView, StyleSheet,
} from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import { Icon } from '../components/AppIcon';

// YouJey settings are device-level only: theme, notifications and the optional
// local app lock. There is no account, profile or logout because the app is
// account-free.
export default function SettingsScreen({ onBack, appLockEnabled, appLockPIN, onAppLockChange, onOpenBatteryGuide }) {
  const { theme, mode, setMode } = useTheme();
  const [appLockPINEntry, setAppLockPINEntry] = useState('');
  const [confirmingPIN, setConfirmingPIN] = useState(false);

  const handleAppLockToggle = async (enabled) => {
    if (enabled && !appLockPIN) {
      setConfirmingPIN(true);
      return;
    }
    if (!enabled) {
      await onAppLockChange(false, '');
      return;
    }
    if (enabled && appLockPIN) {
      await onAppLockChange(true, appLockPIN);
    }
  };

  const handlePINConfirm = async () => {
    if (appLockPINEntry.length !== 4) {
      alert('PIN must be 4 digits');
      return;
    }
    if (confirmingPIN) {
      await onAppLockChange(true, appLockPINEntry);
      setConfirmingPIN(false);
      setAppLockPINEntry('');
    } else {
      setConfirmingPIN(true);
      setAppLockPINEntry('');
    }
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.background }}>
      <View style={[styles.header, { backgroundColor: theme.card, borderBottomColor: theme.border }]}>
        <TouchableOpacity onPress={onBack} style={styles.backBtn}>
          <Icon name="chevron-back" size={26} color={theme.primary} />
        </TouchableOpacity>
        <Text style={[styles.title, { color: theme.text }]}>Settings</Text>
      </View>

      <Section title="Appearance" theme={theme}>
        <View style={[styles.themeRow, { borderBottomColor: theme.border }]}>
          {[
            { key: 'light', label: 'Light', icon: 'sunny-outline' },
            { key: 'dark', label: 'Dark', icon: 'moon-outline' },
          ].map((o) => (
            <TouchableOpacity
              key={o.key}
              onPress={() => setMode(o.key)}
              style={[
                styles.themeBtn,
                { backgroundColor: mode === o.key ? theme.primary : theme.inputBg },
              ]}
            >
              <Icon name={o.icon} size={16} color={mode === o.key ? '#fff' : theme.textSecondary} />
              <Text style={{ color: mode === o.key ? '#fff' : theme.textSecondary, fontSize: 12, fontWeight: '600' }}>
                {o.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </Section>

      <Section title="Notifications" theme={theme}>
        {!!onOpenBatteryGuide && (
          <TouchableOpacity
            onPress={onOpenBatteryGuide}
            style={[styles.row, { borderBottomColor: theme.border }]}
          >
            <Icon name="notifications-outline" size={20} color={theme.primary} style={{ marginRight: 12 }} />
            <Text style={[styles.rowLabel, { color: theme.text }]}>Closed-app pop-ups not working?</Text>
            <Icon name="chevron-forward" size={18} color={theme.textSecondary} />
          </TouchableOpacity>
        )}
        <Text style={[styles.helperText, { color: theme.textSecondary }]}>
          Open the notification setup guide to allow notifications, auto-start and battery background access for YouJey on this phone.
        </Text>
      </Section>

      <Section title="App Lock" theme={theme}>
        <SettingRow label="App Lock" icon="lock-closed-outline" theme={theme}>
          <Switch
            value={appLockEnabled}
            onValueChange={handleAppLockToggle}
            trackColor={{ true: theme.primary }}
          />
        </SettingRow>
        {appLockEnabled && (
          <SettingRow label="Change PIN" icon="create-outline" theme={theme}>
            <TouchableOpacity onPress={() => setConfirmingPIN(true)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Icon name="key-outline" size={18} color={theme.primary} />
              <Text style={{ color: theme.text, fontSize: 14 }}>Change PIN</Text>
            </TouchableOpacity>
          </SettingRow>
        )}

        {confirmingPIN && (
          <View style={{ marginHorizontal: 16, marginTop: 8, padding: 16, backgroundColor: theme.card, borderRadius: 12, borderWidth: 1, borderColor: theme.border }}>
            <Text style={{ fontSize: 16, fontWeight: '700', color: theme.text, marginBottom: 8, textAlign: 'center' }}>
              {confirmingPIN && appLockPIN ? 'Confirm New PIN' : 'Set New PIN'}
            </Text>
            <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 12, marginBottom: 16 }}>
              {[1, 2, 3, 4].map((i) => (
                <View key={i} style={{ width: 14, height: 14, borderRadius: 7, borderWidth: 2, borderColor: appLockPINEntry.length >= i ? theme.primary : theme.border, backgroundColor: appLockPINEntry.length >= i ? theme.primary : 'transparent' }} />
              ))}
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: 8 }}>
              {['1','2','3','4','5','6','7','8','9','0','⌫'].map((k) => (
                <TouchableOpacity key={k} onPress={() => {
                  if (k === '⌫') setAppLockPINEntry(l => l.slice(0, -1));
                  else if (k === '') return;
                  else if (appLockPINEntry.length < 4) setAppLockPINEntry(l => l + k);
                }} style={{ width: 60, height: 60, borderRadius: 30, backgroundColor: theme.inputBg, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: theme.border }}>
                  <Text style={{ fontSize: 20, fontWeight: '600', color: theme.text }}>{k}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <TouchableOpacity onPress={handlePINConfirm} style={{ marginTop: 16, alignItems: 'center', paddingVertical: 10, backgroundColor: theme.primary, borderRadius: 10 }}>
              <Text style={{ color: '#fff', fontWeight: '600', fontSize: 14 }}>{confirmingPIN && appLockPIN ? 'Confirm' : 'Set PIN'}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => { setConfirmingPIN(false); setAppLockPINEntry(''); }} style={{ marginTop: 8, alignItems: 'center' }}>
              <Text style={{ color: theme.textSecondary, fontSize: 13 }}>Cancel</Text>
            </TouchableOpacity>
          </View>
        )}

        <Text style={[styles.footer, { color: theme.textSecondary }]}>
          YouJey · Video App · v1.0.0{'\n'}
          No account needed. History, playlists, downloads and preferences stay on this device.
        </Text>
      </Section>
    </ScrollView>
  );
}

function Section({ title, theme, children }) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={[styles.sectionTitle, { color: theme.primary }]}>{title}</Text>
      <View style={[styles.sectionCard, { backgroundColor: theme.card }]}>{children}</View>
    </View>
  );
}

function SettingRow({ label, icon, theme, children }) {
  return (
    <View style={[styles.row, { borderBottomColor: theme.border }]}>
      <Icon name={icon} size={20} color={theme.primary} style={{ marginRight: 12 }} />
      <Text style={[styles.rowLabel, { color: theme.text }]}>{label}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
  },
  backBtn: { marginRight: 8, padding: 4 },
  title: { fontSize: 20, fontWeight: '700' },
  sectionTitle: { paddingHorizontal: 16, paddingVertical: 8, fontSize: 13, fontWeight: '700' },
  sectionCard: { marginHorizontal: 16, borderRadius: 16, overflow: 'hidden' },
  row: {
    flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14,
    borderBottomWidth: 1,
  },
  rowLabel: { flex: 1, fontSize: 14 },
  helperText: { fontSize: 12, lineHeight: 17, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12 },
  themeRow: { flexDirection: 'row', gap: 8, padding: 14, borderBottomWidth: 1 },
  themeBtn: {
    flex: 1, paddingVertical: 10, borderRadius: 12,
    alignItems: 'center', flexDirection: 'row', justifyContent: 'center', gap: 6,
  },
  footer: { textAlign: 'center', fontSize: 13, paddingVertical: 30 },
});
