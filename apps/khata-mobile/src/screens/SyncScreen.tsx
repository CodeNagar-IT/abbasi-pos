import React, { useState } from 'react';
import {
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { ThemePalette } from '../theme';
import type { MobileAppState } from '../types';
import { buildSummaryCsv } from '../store';
import { shortDateTime } from '../format';

interface SyncScreenProps {
  state: MobileAppState;
  theme: ThemePalette;
  refreshing: boolean;
  lastSyncMessage: string;
  onSyncNow: () => void;
  onUpdateSettings: (patch: { syncApiUrl?: string; syncApiKey?: string }) => void;
}

export function SyncScreen({
  state,
  theme,
  refreshing,
  lastSyncMessage,
  onSyncNow,
  onUpdateSettings,
}: SyncScreenProps) {
  const [urlDraft, setUrlDraft] = useState(state.settings.syncApiUrl);
  const [keyDraft, setKeyDraft] = useState(state.settings.syncApiKey);
  const [exportStatus, setExportStatus] = useState('');

  const pendingCount = state.outbox.filter((e) => e.status === 'pending').length;

  const shareJson = async () => {
    try {
      await Share.share({
        title: 'Abbasi Khata Backup (JSON)',
        message: JSON.stringify(state, null, 2),
      });
      setExportStatus('JSON backup shared.');
    } catch {
      setExportStatus('Export cancelled or unavailable.');
    }
  };

  const shareCsv = async () => {
    try {
      await Share.share({
        title: 'Abbasi Khata Summary (CSV)',
        message: buildSummaryCsv(state),
      });
      setExportStatus('CSV summary shared.');
    } catch {
      setExportStatus('Export cancelled or unavailable.');
    }
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={styles.container}
    >
      {/* Sync Status Card */}
      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.title, { color: theme.text }]}>Sync API Connection</Text>
        <Text style={[styles.muted, { color: theme.textMuted }]}>
          Pending Outbox: <Text style={{ fontWeight: '900', color: theme.warning }}>{pendingCount}</Text>
          {' · '}
          Last Synced:{' '}
          {state.settings.lastSyncedAt ? shortDateTime(state.settings.lastSyncedAt) : 'Never'}
        </Text>

        <Text style={[styles.label, { color: theme.textMuted }]}>Sync API Base URL</Text>
        <TextInput
          autoCapitalize="none"
          autoCorrect={false}
          value={urlDraft}
          onChangeText={setUrlDraft}
          placeholder="https://sync.yourdomain.com"
          placeholderTextColor={theme.textMuted}
          style={[
            styles.input,
            { borderColor: theme.border, color: theme.text, backgroundColor: theme.surfaceAlt },
          ]}
        />

        <Text style={[styles.label, { color: theme.textMuted }]}>API Key</Text>
        <TextInput
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          value={keyDraft}
          onChangeText={setKeyDraft}
          placeholder="SYNC_API_KEY"
          placeholderTextColor={theme.textMuted}
          style={[
            styles.input,
            { borderColor: theme.border, color: theme.text, backgroundColor: theme.surfaceAlt },
          ]}
        />

        <View style={styles.btnRow}>
          <Pressable
            onPress={() => onUpdateSettings({ syncApiUrl: urlDraft.trim(), syncApiKey: keyDraft.trim() })}
            style={[styles.secondaryBtn, { borderColor: theme.border }]}
          >
            <Text style={{ color: theme.text, fontWeight: '800', fontSize: 13 }}>
              Save Config
            </Text>
          </Pressable>
          <Pressable
            onPress={onSyncNow}
            disabled={refreshing}
            style={[styles.primaryBtn, { backgroundColor: theme.accent, opacity: refreshing ? 0.6 : 1 }]}
          >
            <Text style={styles.primaryBtnText}>
              {refreshing ? 'Syncing…' : 'Sync Now'}
            </Text>
          </Pressable>
        </View>

        {lastSyncMessage ? (
          <Text style={[styles.statusMsg, { color: theme.info }]}>{lastSyncMessage}</Text>
        ) : null}
      </View>

      {/* Export / Backup Card */}
      <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Text style={[styles.title, { color: theme.text }]}>Backup & Export</Text>
        <Text style={[styles.muted, { color: theme.textMuted }]}>
          Share a snapshot to WhatsApp, Google Drive, or Email anytime.
        </Text>
        <View style={styles.btnRow}>
          <Pressable
            onPress={() => void shareJson()}
            style={[styles.secondaryBtn, { borderColor: theme.accent, backgroundColor: theme.accentSoft }]}
          >
            <Text style={{ color: theme.accentText, fontWeight: '800', fontSize: 13 }}>
              Share JSON
            </Text>
          </Pressable>
          <Pressable
            onPress={() => void shareCsv()}
            style={[styles.secondaryBtn, { borderColor: theme.info, backgroundColor: theme.infoSoft }]}
          >
            <Text style={{ color: theme.text, fontWeight: '800', fontSize: 13 }}>
              Share CSV
            </Text>
          </Pressable>
        </View>
        {exportStatus ? (
          <Text style={[styles.statusMsg, { color: theme.accent }]}>{exportStatus}</Text>
        ) : null}
      </View>

      {/* Outbox List */}
      <Text style={[styles.sectionTitle, { color: theme.text }]}>
        Recent Outbox Events ({state.outbox.length})
      </Text>
      {state.outbox.length === 0 ? (
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.muted, { color: theme.textMuted }]}>
            No offline events queued yet.
          </Text>
        </View>
      ) : (
        [...state.outbox]
          .reverse()
          .slice(0, 20)
          .map((ev) => (
            <View
              key={ev.clientUuid}
              style={[styles.card, styles.outboxRow, { backgroundColor: theme.surface, borderColor: theme.border }]}
            >
              <View style={{ flex: 1 }}>
                <Text style={[styles.outboxTitle, { color: theme.text }]}>
                  {ev.entityType} · {ev.operation}
                </Text>
                <Text style={[styles.tiny, { color: theme.textMuted }]} numberOfLines={1}>
                  {ev.clientUuid}
                </Text>
              </View>
              <View
                style={[
                  styles.pill,
                  { backgroundColor: ev.status === 'synced' ? theme.accent : theme.warning },
                ]}
              >
                <Text style={styles.pillText}>{ev.status.toUpperCase()}</Text>
              </View>
            </View>
          ))
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12, paddingBottom: 32 },
  card: { borderWidth: 1.5, borderRadius: 16, padding: 14, gap: 8 },
  title: { fontSize: 16, fontWeight: '900' },
  sectionTitle: { fontSize: 14, fontWeight: '900', marginTop: 4 },
  muted: { fontSize: 12, fontWeight: '500' },
  label: { fontSize: 11, fontWeight: '800', textTransform: 'uppercase', marginTop: 4 },
  input: {
    borderWidth: 1.5,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    fontWeight: '600',
  },
  btnRow: { flexDirection: 'row', gap: 10, marginTop: 6 },
  primaryBtn: { flex: 1, borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  primaryBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  secondaryBtn: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 12,
    borderWidth: 1.5,
    alignItems: 'center',
  },
  statusMsg: { fontSize: 12, fontWeight: '700', marginTop: 4 },
  outboxRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  outboxTitle: { fontSize: 13, fontWeight: '800' },
  tiny: { fontSize: 11, fontWeight: '500' },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  pillText: { color: '#FFFFFF', fontSize: 10, fontWeight: '900' },
});
