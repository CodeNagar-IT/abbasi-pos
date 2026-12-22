import React, { useCallback, useEffect, useState } from 'react';
import {
  Pressable,
  SafeAreaView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import type {
  KhataLedgerEntry,
  OutboxEvent,
  ProductBatch,
  StockMovement,
  SupplierReturnBucketEntry,
} from '@abbasi-pos/shared';
import { DARK_THEME, LIGHT_THEME } from './src/theme';
import type { AppTab, MobileAppState } from './src/types';
import { loadMobileState, runSyncCycle, saveMobileState } from './src/store';
import { createClientUuid, createId } from './src/format';
import { KhataScreen } from './src/screens/KhataScreen';
import { InventoryScreen } from './src/screens/InventoryScreen';
import { ReportsScreen } from './src/screens/ReportsScreen';
import { SyncScreen } from './src/screens/SyncScreen';

const TABS: Array<{ id: AppTab; label: string; icon: string }> = [
  { id: 'khata', label: 'Khata', icon: '📒' },
  { id: 'inventory', label: 'Inventory', icon: '📦' },
  { id: 'reports', label: 'Reports', icon: '📊' },
  { id: 'sync', label: 'Sync', icon: '🔄' },
];

export default function App() {
  const [state, setState] = useState<MobileAppState | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>('khata');
  const [refreshing, setRefreshing] = useState(false);
  const [lastSyncMessage, setLastSyncMessage] = useState('');

  useEffect(() => {
    let active = true;
    void loadMobileState().then((loaded) => {
      if (active) setState(loaded);
    });
    return () => {
      active = false;
    };
  }, []);

  const persistUpdate = useCallback(
    (updater: (prev: MobileAppState) => MobileAppState) => {
      setState((prev) => {
        if (!prev) return prev;
        const next = updater(prev);
        void saveMobileState(next);
        return next;
      });
    },
    [],
  );

  const handleSync = useCallback(async () => {
    if (!state) return;
    setRefreshing(true);
    try {
      const { nextState, result } = await runSyncCycle(state);
      setState(nextState);
      await saveMobileState(nextState);
      setLastSyncMessage(result.message);
    } finally {
      setRefreshing(false);
    }
  }, [state]);

  const handleAddKhataEntry = useCallback(
    (entry: KhataLedgerEntry) => {
      const event: OutboxEvent = {
        id: createId('obx'),
        clientUuid: entry.clientUuid,
        entityType: 'khata_ledger_entry',
        entityId: entry.id,
        operation: 'append',
        payload: entry,
        deviceId: entry.deviceId,
        status: 'pending',
        attempts: 0,
        occurredAt: entry.occurredAt,
        createdAt: entry.createdAt,
      };
      persistUpdate((prev) => ({
        ...prev,
        khataEntries: [...prev.khataEntries, entry],
        outbox: [...prev.outbox, event],
      }));
    },
    [persistUpdate],
  );

  const handleReceiveStock = useCallback(
    (movement: StockMovement, batch?: ProductBatch) => {
      const outboxEvents: OutboxEvent[] = [
        {
          id: createId('obx'),
          clientUuid: movement.clientUuid,
          entityType: 'stock_movement',
          entityId: movement.id,
          operation: 'delta',
          payload: movement,
          deviceId: movement.deviceId,
          status: 'pending',
          attempts: 0,
          occurredAt: movement.occurredAt,
          createdAt: movement.createdAt,
        },
      ];

      if (batch) {
        outboxEvents.push({
          id: createId('obx'),
          clientUuid: createClientUuid(),
          entityType: 'product_batch',
          entityId: batch.id,
          operation: 'create',
          payload: batch,
          deviceId: batch.deviceId,
          status: 'pending',
          attempts: 0,
          occurredAt: batch.createdAt,
          createdAt: batch.createdAt,
        });
      }

      persistUpdate((prev) => ({
        ...prev,
        batches: batch ? [...prev.batches, batch] : prev.batches,
        stockMovements: [...prev.stockMovements, movement],
        outbox: [...prev.outbox, ...outboxEvents],
      }));
    },
    [persistUpdate],
  );

  const handleMarkSupplierReturned = useCallback(
    (entryId: string) => {
      const now = new Date().toISOString();
      persistUpdate((prev) => {
        let updated: SupplierReturnBucketEntry | null = null;
        const nextBucket = prev.supplierReturnBucket.map((entry) => {
          if (entry.id !== entryId) return entry;
          updated = {
            ...entry,
            status: 'returned_to_supplier',
            resolvedBy: 'owner',
            resolvedAt: now,
            updatedAt: now,
            deviceId: prev.settings.deviceId,
          };
          return updated;
        });
        if (!updated) return prev;
        const committed: SupplierReturnBucketEntry = updated;
        return {
          ...prev,
          supplierReturnBucket: nextBucket,
          outbox: [
            ...prev.outbox,
            {
              id: createId('obx'),
              clientUuid: createClientUuid(),
              entityType: 'supplier_return',
              entityId: committed.id,
              operation: 'update',
              payload: committed,
              deviceId: prev.settings.deviceId,
              status: 'pending',
              attempts: 0,
              occurredAt: now,
              createdAt: now,
            },
          ],
        };
      });
    },
    [persistUpdate],
  );

  if (!state) {
    return (
      <SafeAreaView style={[styles.loading, { backgroundColor: LIGHT_THEME.bg }]}>
        <Text style={{ fontSize: 18, fontWeight: '900', color: LIGHT_THEME.text }}>
          Loading Abbasi Khata…
        </Text>
      </SafeAreaView>
    );
  }

  const theme = state.settings.themeMode === 'dark' ? DARK_THEME : LIGHT_THEME;
  const pendingOutbox = state.outbox.filter((e) => e.status === 'pending').length;

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: theme.bg }]}>
      <StatusBar style={theme.mode === 'dark' ? 'light' : 'dark'} />

      {/* Executive Header */}
      <View
        style={[
          styles.header,
          { backgroundColor: theme.surface, borderBottomColor: theme.border },
        ]}
      >
        <View style={{ flex: 1 }}>
          <Text style={[styles.brand, { color: theme.text }]} numberOfLines={1}>
            Abbasi Khata
          </Text>
          <Text style={[styles.subBrand, { color: theme.textMuted }]}>
            {pendingOutbox > 0
              ? `${pendingOutbox} pending offline · Pull to sync`
              : 'All synced locally · Ready'}
          </Text>
        </View>

        <Pressable
          onPress={() =>
            persistUpdate((prev) => ({
              ...prev,
              settings: {
                ...prev.settings,
                themeMode: prev.settings.themeMode === 'dark' ? 'light' : 'dark',
              },
            }))
          }
          style={[
            styles.themeBtn,
            { backgroundColor: theme.surfaceAlt, borderColor: theme.border },
          ]}
        >
          <Text style={{ color: theme.text, fontWeight: '800', fontSize: 12 }}>
            {theme.mode === 'dark' ? '☀ Light' : '🌙 Dark'}
          </Text>
        </Pressable>
      </View>

      {/* Active Screen */}
      <View style={{ flex: 1 }}>
        {activeTab === 'khata' && (
          <KhataScreen
            state={state}
            theme={theme}
            refreshing={refreshing}
            onRefresh={() => void handleSync()}
            onAddKhataEntry={handleAddKhataEntry}
          />
        )}
        {activeTab === 'inventory' && (
          <InventoryScreen
            state={state}
            theme={theme}
            refreshing={refreshing}
            onRefresh={() => void handleSync()}
            onReceiveStock={handleReceiveStock}
            onMarkSupplierReturned={handleMarkSupplierReturned}
          />
        )}
        {activeTab === 'reports' && (
          <ReportsScreen
            state={state}
            theme={theme}
            refreshing={refreshing}
            onRefresh={() => void handleSync()}
          />
        )}
        {activeTab === 'sync' && (
          <SyncScreen
            state={state}
            theme={theme}
            refreshing={refreshing}
            lastSyncMessage={lastSyncMessage}
            onSyncNow={() => void handleSync()}
            onUpdateSettings={(patch) =>
              persistUpdate((prev) => ({
                ...prev,
                settings: { ...prev.settings, ...patch },
              }))
            }
          />
        )}
      </View>

      {/* Bottom Tab Bar */}
      <View
        style={[
          styles.tabBar,
          { backgroundColor: theme.tabBg, borderTopColor: theme.border },
        ]}
      >
        {TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <Pressable
              key={tab.id}
              onPress={() => setActiveTab(tab.id)}
              style={styles.tabItem}
            >
              <Text style={{ fontSize: 18 }}>{tab.icon}</Text>
              <Text
                style={[
                  styles.tabLabel,
                  { color: active ? theme.accent : theme.textMuted },
                ]}
              >
                {tab.label}
                {tab.id === 'sync' && pendingOutbox > 0 ? ` (${pendingOutbox})` : ''}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  loading: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1.5,
  },
  brand: { fontSize: 19, fontWeight: '900' },
  subBrand: { fontSize: 11, fontWeight: '600', marginTop: 1 },
  themeBtn: {
    borderWidth: 1.5,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  tabBar: {
    flexDirection: 'row',
    borderTopWidth: 1.5,
    paddingTop: 8,
    paddingBottom: 10,
  },
  tabItem: { flex: 1, alignItems: 'center', gap: 2 },
  tabLabel: { fontSize: 11, fontWeight: '800' },
});
