import React, { useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { Sale } from '@abbasi-pos/shared';
import type { ThemePalette } from '../theme';
import type { MobileAppState } from '../types';
import { formatPkr, shortDateTime } from '../format';

interface ReportsScreenProps {
  state: MobileAppState;
  theme: ThemePalette;
  refreshing: boolean;
  onRefresh: () => void;
}

export function ReportsScreen({
  state,
  theme,
  refreshing,
  onRefresh,
}: ReportsScreenProps) {
  const [period, setPeriod] = useState<'daily' | 'monthly'>('daily');
  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);

  const todayPrefix = new Date().toISOString().slice(0, 10);
  const monthPrefix = todayPrefix.slice(0, 7);

  const summary = useMemo(() => {
    const matchingSales = state.sales.filter((s) =>
      period === 'daily'
        ? s.createdAt.startsWith(todayPrefix)
        : s.createdAt.startsWith(monthPrefix),
    );
    const totalSalesPaisa = matchingSales.reduce((s, x) => s + x.totalPaisa, 0);
    const cashCollectedPaisa = matchingSales.reduce((s, x) => s + x.paidPaisa, 0);
    const khataBilledPaisa = matchingSales.reduce((s, x) => s + x.khataAmountPaisa, 0);
    return {
      count: matchingSales.length,
      totalSalesPaisa,
      cashCollectedPaisa,
      khataBilledPaisa,
    };
  }, [state.sales, period, todayPrefix, monthPrefix]);

  const stockRollup = useMemo(() => {
    const startOfDay = Date.parse(`${todayPrefix}T00:00:00.000Z`);
    return state.products.map((p) => {
      let opening = 0;
      let purchases = 0;
      let sales = 0;
      let adjustments = 0;

      for (const m of state.stockMovements) {
        if (m.productId !== p.id) continue;
        const ts = Date.parse(m.occurredAt || m.createdAt);
        if (ts < startOfDay) {
          opening += m.deltaQuantity;
        } else if (m.reason === 'purchase' || m.reason === 'opening_stock') {
          purchases += m.deltaQuantity;
        } else if (m.reason === 'sale') {
          sales += Math.abs(m.deltaQuantity);
        } else {
          adjustments += m.deltaQuantity;
        }
      }

      const closing = opening + purchases - sales + adjustments;
      return { product: p, opening, purchases, sales, adjustments, closing };
    });
  }, [state.products, state.stockMovements, todayPrefix]);

  const customerNames = useMemo(
    () => new Map(state.customers.map((c) => [c.id, c.name])),
    [state.customers],
  );

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={styles.container}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.accent} />
      }
    >
      {/* Daily / Monthly Switch */}
      <View
        style={[
          styles.segmentWrap,
          { backgroundColor: theme.surface, borderColor: theme.border },
        ]}
      >
        {(['daily', 'monthly'] as const).map((p) => {
          const active = period === p;
          return (
            <Pressable
              key={p}
              onPress={() => setPeriod(p)}
              style={[styles.segmentBtn, active && { backgroundColor: theme.accent }]}
            >
              <Text style={[styles.segmentText, { color: active ? '#FFFFFF' : theme.textMuted }]}>
                {p === 'daily' ? 'Today (Rozana)' : 'This Month (Mahana)'}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {/* Summary KPI Grid */}
      <View style={styles.kpiGrid}>
        <View style={[styles.kpiCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.kpiLabel, { color: theme.textMuted }]}>TOTAL SALES</Text>
          <Text style={[styles.kpiValue, { color: theme.accent }]}>
            {formatPkr(summary.totalSalesPaisa)}
          </Text>
          <Text style={[styles.tiny, { color: theme.textMuted }]}>{summary.count} invoices</Text>
        </View>
        <View style={[styles.kpiCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.kpiLabel, { color: theme.textMuted }]}>CASH IN</Text>
          <Text style={[styles.kpiValue, { color: theme.text }]}>
            {formatPkr(summary.cashCollectedPaisa)}
          </Text>
          <Text style={[styles.tiny, { color: theme.textMuted }]}>Immediate cash</Text>
        </View>
        <View style={[styles.kpiCard, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.kpiLabel, { color: theme.textMuted }]}>KHATA BILLED</Text>
          <Text style={[styles.kpiValue, { color: theme.warning }]}>
            {formatPkr(summary.khataBilledPaisa)}
          </Text>
          <Text style={[styles.tiny, { color: theme.textMuted }]}>Credit debits</Text>
        </View>
      </View>

      {/* Opening vs Closing Stock */}
      <Text style={[styles.sectionTitle, { color: theme.text }]}>
        Opening vs. Closing Stock (Today)
      </Text>
      {stockRollup.map((row) => (
        <View
          key={row.product.id}
          style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
        >
          <Text style={[styles.rowTitle, { color: theme.text }]}>{row.product.name}</Text>
          <View style={styles.stockCols}>
            <View>
              <Text style={[styles.tiny, { color: theme.textMuted }]}>Open</Text>
              <Text style={[styles.stockNum, { color: theme.text }]}>{row.opening}</Text>
            </View>
            <View>
              <Text style={[styles.tiny, { color: theme.textMuted }]}>+In</Text>
              <Text style={[styles.stockNum, { color: theme.accent }]}>{row.purchases}</Text>
            </View>
            <View>
              <Text style={[styles.tiny, { color: theme.textMuted }]}>-Sold</Text>
              <Text style={[styles.stockNum, { color: theme.danger }]}>{row.sales}</Text>
            </View>
            <View>
              <Text style={[styles.tiny, { color: theme.textMuted }]}>Adj</Text>
              <Text style={[styles.stockNum, { color: theme.warning }]}>{row.adjustments}</Text>
            </View>
            <View>
              <Text style={[styles.tiny, { color: theme.textMuted }]}>Close</Text>
              <Text style={[styles.stockNum, { color: theme.info }]}>{row.closing}</Text>
            </View>
          </View>
        </View>
      ))}

      {/* Invoice Drill-Down */}
      <Text style={[styles.sectionTitle, { color: theme.text }]}>
        Recent Invoices ({state.sales.length})
      </Text>
      {[...state.sales].reverse().map((sale) => (
        <Pressable
          key={sale.clientUuid}
          onPress={() => setSelectedSale(sale)}
          style={[
            styles.card,
            styles.invoiceRow,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <View>
            <Text style={[styles.rowTitle, { color: theme.text }]}>{sale.receiptNumber}</Text>
            <Text style={[styles.tiny, { color: theme.textMuted }]}>
              {sale.customerId ? customerNames.get(sale.customerId) ?? 'Customer' : 'Walk-in'} ·{' '}
              {sale.paymentMethod.toUpperCase()} · {shortDateTime(sale.createdAt)}
            </Text>
          </View>
          <Text style={[styles.rowAmount, { color: theme.accent }]}>
            {formatPkr(sale.totalPaisa)}
          </Text>
        </Pressable>
      ))}

      <Modal visible={selectedSale !== null} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          {selectedSale && (
            <View
              style={[
                styles.modalCard,
                { backgroundColor: theme.surface, borderColor: theme.borderStrong },
              ]}
            >
              <Text style={[styles.modalTitle, { color: theme.text }]}>
                {selectedSale.receiptNumber}
              </Text>
              <Text style={[styles.muted, { color: theme.textMuted }]}>
                {shortDateTime(selectedSale.createdAt)} · {selectedSale.deviceId}
              </Text>
              <View style={[styles.divider, { backgroundColor: theme.border }]} />
              <Text style={[styles.detailLine, { color: theme.text }]}>
                Customer:{' '}
                {selectedSale.customerId
                  ? customerNames.get(selectedSale.customerId) ?? 'Customer'
                  : 'Walk-in'}
              </Text>
              <Text style={[styles.detailLine, { color: theme.text }]}>
                Mode: {selectedSale.paymentMethod.toUpperCase()}
              </Text>
              <Text style={[styles.detailLine, { color: theme.text }]}>
                Total: {formatPkr(selectedSale.totalPaisa)}
              </Text>
              <Text style={[styles.detailLine, { color: theme.accent }]}>
                Cash Paid: {formatPkr(selectedSale.paidPaisa)}
              </Text>
              <Text style={[styles.detailLine, { color: theme.warning }]}>
                Khata Debit: {formatPkr(selectedSale.khataAmountPaisa)}
              </Text>
              {selectedSale.notes ? (
                <Text style={[styles.muted, { color: theme.textMuted, marginTop: 4 }]}>
                  Note: {selectedSale.notes}
                </Text>
              ) : null}
              <Pressable
                onPress={() => setSelectedSale(null)}
                style={[styles.closeBtn, { backgroundColor: theme.accent }]}
              >
                <Text style={styles.closeBtnText}>Close</Text>
              </Pressable>
            </View>
          )}
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12, paddingBottom: 32 },
  segmentWrap: { flexDirection: 'row', borderWidth: 1.5, borderRadius: 14, padding: 4, gap: 4 },
  segmentBtn: { flex: 1, paddingVertical: 10, borderRadius: 10, alignItems: 'center' },
  segmentText: { fontSize: 12, fontWeight: '800' },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  kpiCard: { flex: 1, minWidth: 100, borderWidth: 1.5, borderRadius: 14, padding: 12 },
  kpiLabel: { fontSize: 10, fontWeight: '800', letterSpacing: 0.4 },
  kpiValue: { fontSize: 17, fontWeight: '900', marginTop: 4 },
  sectionTitle: { fontSize: 14, fontWeight: '900', marginTop: 4 },
  card: { borderWidth: 1.5, borderRadius: 14, padding: 12, gap: 6 },
  stockCols: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 },
  stockNum: { fontSize: 15, fontWeight: '900' },
  invoiceRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rowTitle: { fontSize: 14, fontWeight: '800' },
  rowAmount: { fontSize: 15, fontWeight: '900' },
  muted: { fontSize: 12, fontWeight: '500' },
  tiny: { fontSize: 11, fontWeight: '600' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(2,6,23,0.65)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: { borderRadius: 20, borderWidth: 2, padding: 18, gap: 8 },
  modalTitle: { fontSize: 18, fontWeight: '900' },
  divider: { height: 1, marginVertical: 4 },
  detailLine: { fontSize: 14, fontWeight: '700' },
  closeBtn: { borderRadius: 12, paddingVertical: 12, alignItems: 'center', marginTop: 10 },
  closeBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
});
