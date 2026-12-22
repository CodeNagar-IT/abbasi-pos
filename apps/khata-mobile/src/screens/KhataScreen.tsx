import React, { useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  calculateKhataBalancePaisa,
  type Customer,
  type KhataEntryType,
  type KhataLedgerEntry,
} from '@abbasi-pos/shared';
import type { ThemePalette } from '../theme';
import type { MobileAppState } from '../types';
import { createClientUuid, createId, formatPkr, pkrToPaisa, shortDateTime } from '../format';

interface KhataScreenProps {
  state: MobileAppState;
  theme: ThemePalette;
  refreshing: boolean;
  onRefresh: () => void;
  onAddKhataEntry: (entry: KhataLedgerEntry) => void;
}

export function KhataScreen({
  state,
  theme,
  refreshing,
  onRefresh,
  onAddKhataEntry,
}: KhataScreenProps) {
  const [search, setSearch] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const [modalMode, setModalMode] = useState<'recovery' | 'adjustment' | null>(null);
  const [amountInput, setAmountInput] = useState('');
  const [adjType, setAdjType] = useState<'debit' | 'credit'>('debit');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'easypaisa' | 'jazzcash' | 'bank_transfer'>('cash');
  const [reasonNote, setReasonNote] = useState('');
  const [formError, setFormError] = useState('');

  const balances = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of state.customers) {
      map.set(c.id, calculateKhataBalancePaisa(state.khataEntries, c.id));
    }
    return map;
  }, [state.customers, state.khataEntries]);

  const totalReceivable = useMemo(
    () => [...balances.values()].reduce((s, v) => s + v, 0),
    [balances],
  );

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.customers.filter((c) => {
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.phone && c.phone.toLowerCase().includes(q))
      );
    });
  }, [state.customers, search]);

  const selectedHistory = useMemo(() => {
    if (!selectedCustomer) return [];
    const sorted = state.khataEntries
      .filter((e) => e.customerId === selectedCustomer.id)
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));

    let running = 0;
    return sorted
      .map((entry) => {
        if (entry.entryType === 'debit') running += entry.amountPaisa;
        else if (entry.entryType === 'credit') running -= entry.amountPaisa;
        return { entry, runningBalance: running };
      })
      .reverse();
  }, [selectedCustomer, state.khataEntries]);

  const submitEntry = () => {
    if (!selectedCustomer || !modalMode) return;
    const amountPaisa = pkrToPaisa(amountInput);
    if (amountPaisa <= 0) {
      setFormError('Enter a valid amount greater than 0.');
      return;
    }
    if (modalMode === 'adjustment' && !reasonNote.trim()) {
      setFormError('Reason is required for manual adjustments.');
      return;
    }

    const now = new Date().toISOString();
    const entryType: KhataEntryType = modalMode === 'recovery' ? 'credit' : adjType;
    const entry: KhataLedgerEntry = {
      id: createId('ke'),
      clientUuid: createClientUuid(),
      customerId: selectedCustomer.id,
      entryType,
      amountPaisa,
      paymentMethod: modalMode === 'recovery' ? paymentMethod : undefined,
      referenceNote:
        reasonNote.trim() ||
        (modalMode === 'recovery'
          ? `Payment recovery (${paymentMethod})`
          : 'Manual adjustment'),
      occurredAt: now,
      createdAt: now,
      deviceId: state.settings.deviceId,
    };

    onAddKhataEntry(entry);
    setModalMode(null);
    setAmountInput('');
    setReasonNote('');
    setFormError('');
  };

  // Detail view for selected customer
  if (selectedCustomer) {
    const balance = balances.get(selectedCustomer.id) ?? 0;
    return (
      <ScrollView
        style={{ flex: 1, backgroundColor: theme.bg }}
        contentContainerStyle={styles.container}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.accent} />
        }
      >
        <Pressable
          onPress={() => setSelectedCustomer(null)}
          style={[styles.backBtn, { borderColor: theme.border, backgroundColor: theme.surface }]}
        >
          <Text style={[styles.backText, { color: theme.text }]}>← Back to Customers</Text>
        </Pressable>

        <View
          style={[
            styles.card,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <Text style={[styles.customerNameLg, { color: theme.text }]}>
            {selectedCustomer.name}
          </Text>
          <Text style={[styles.muted, { color: theme.textMuted }]}>
            {selectedCustomer.phone ?? 'No phone'} · {selectedCustomer.address ?? 'Local'}
          </Text>
          <View style={[styles.balanceBox, { backgroundColor: theme.accentSoft }]}>
            <Text style={[styles.balanceLabel, { color: theme.accentText }]}>
              CURRENT BALANCE (BAQI)
            </Text>
            <Text style={[styles.balanceValue, { color: theme.accentText }]}>
              {formatPkr(balance)}
            </Text>
          </View>

          <View style={styles.actionRow}>
            <Pressable
              onPress={() => {
                setModalMode('recovery');
                setFormError('');
              }}
              style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
            >
              <Text style={styles.primaryBtnText}>+ Payment Recovery</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setModalMode('adjustment');
                setFormError('');
              }}
              style={[
                styles.secondaryBtn,
                { borderColor: theme.warning, backgroundColor: theme.warningSoft },
              ]}
            >
              <Text style={[styles.secondaryBtnText, { color: theme.warningText }]}>
                Manual Adjust
              </Text>
            </Pressable>
          </View>
        </View>

        <Text style={[styles.sectionTitle, { color: theme.text }]}>
          Ledger History ({selectedHistory.length})
        </Text>

        {selectedHistory.map(({ entry, runningBalance }) => {
          const isDebit = entry.entryType === 'debit';
          return (
            <View
              key={entry.clientUuid}
              style={[
                styles.card,
                styles.historyRow,
                { backgroundColor: theme.surface, borderColor: theme.border },
              ]}
            >
              <View style={{ flex: 1 }}>
                <Text style={[styles.rowTitle, { color: theme.text }]}>
                  {isDebit ? 'DEBIT (Udhar)' : 'CREDIT (Wasooli)'}
                </Text>
                <Text style={[styles.muted, { color: theme.textMuted }]}>
                  {entry.referenceNote ?? 'Ledger entry'}
                </Text>
                <Text style={[styles.tiny, { color: theme.textMuted }]}>
                  {shortDateTime(entry.occurredAt)} · {entry.deviceId}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text
                  style={[
                    styles.rowAmount,
                    { color: isDebit ? theme.danger : theme.accent },
                  ]}
                >
                  {isDebit ? '+' : '-'}
                  {formatPkr(entry.amountPaisa)}
                </Text>
                <Text style={[styles.tiny, { color: theme.textMuted }]}>
                  Bal: {formatPkr(runningBalance)}
                </Text>
              </View>
            </View>
          );
        })}

        {/* Recovery / Adjustment Modal */}
        <Modal visible={modalMode !== null} transparent animationType="slide">
          <View style={styles.modalBackdrop}>
            <View
              style={[
                styles.modalCard,
                { backgroundColor: theme.surface, borderColor: theme.borderStrong },
              ]}
            >
              <Text style={[styles.modalTitle, { color: theme.text }]}>
                {modalMode === 'recovery'
                  ? 'Record Payment Recovery (Credit)'
                  : 'Manual Khata Adjustment'}
              </Text>

              {modalMode === 'adjustment' && (
                <View style={styles.chipRow}>
                  {(['debit', 'credit'] as const).map((t) => (
                    <Pressable
                      key={t}
                      onPress={() => setAdjType(t)}
                      style={[
                        styles.chip,
                        {
                          borderColor: adjType === t ? theme.accent : theme.border,
                          backgroundColor: adjType === t ? theme.accentSoft : theme.surfaceAlt,
                        },
                      ]}
                    >
                      <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>
                        {t === 'debit' ? 'Debit (+ Udhar)' : 'Credit (- Less)'}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              )}

              {modalMode === 'recovery' && (
                <View style={styles.chipRow}>
                  {(['cash', 'easypaisa', 'jazzcash', 'bank_transfer'] as const).map((pm) => (
                    <Pressable
                      key={pm}
                      onPress={() => setPaymentMethod(pm)}
                      style={[
                        styles.chip,
                        {
                          borderColor: paymentMethod === pm ? theme.accent : theme.border,
                          backgroundColor:
                            paymentMethod === pm ? theme.accentSoft : theme.surfaceAlt,
                        },
                      ]}
                    >
                      <Text style={{ color: theme.text, fontWeight: '700', fontSize: 11 }}>
                        {pm.replace('_', ' ').toUpperCase()}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              )}

              <Text style={[styles.inputLabel, { color: theme.textMuted }]}>Amount (PKR)</Text>
              <TextInput
                keyboardType="numeric"
                value={amountInput}
                onChangeText={setAmountInput}
                placeholder="e.g. 2500"
                placeholderTextColor={theme.textMuted}
                style={[
                  styles.input,
                  { borderColor: theme.border, color: theme.text, backgroundColor: theme.surfaceAlt },
                ]}
              />

              <Text style={[styles.inputLabel, { color: theme.textMuted }]}>
                {modalMode === 'adjustment' ? 'Reason (Required) *' : 'Note (Optional)'}
              </Text>
              <TextInput
                value={reasonNote}
                onChangeText={setReasonNote}
                placeholder={
                  modalMode === 'adjustment'
                    ? 'e.g. Previous register correction'
                    : 'e.g. Received by brother'
                }
                placeholderTextColor={theme.textMuted}
                style={[
                  styles.input,
                  { borderColor: theme.border, color: theme.text, backgroundColor: theme.surfaceAlt },
                ]}
              />

              {formError ? (
                <Text style={{ color: theme.danger, fontWeight: '700', fontSize: 12 }}>
                  {formError}
                </Text>
              ) : null}

              <View style={styles.actionRow}>
                <Pressable
                  onPress={() => {
                    setModalMode(null);
                    setFormError('');
                  }}
                  style={[styles.secondaryBtn, { borderColor: theme.border }]}
                >
                  <Text style={{ color: theme.text, fontWeight: '700' }}>Cancel</Text>
                </Pressable>
                <Pressable
                  onPress={submitEntry}
                  style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
                >
                  <Text style={styles.primaryBtnText}>Save & Queue Sync</Text>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>
      </ScrollView>
    );
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={styles.container}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.accent} />
      }
    >
      {/* Executive Receivable Card */}
      <View
        style={[
          styles.heroCard,
          { backgroundColor: theme.accent, borderColor: theme.accent },
        ]}
      >
        <Text style={styles.heroLabel}>TOTAL KHATA RECEIVABLE</Text>
        <Text style={styles.heroValue}>{formatPkr(totalReceivable)}</Text>
        <Text style={styles.heroSub}>
          {state.customers.length} customers · Pull down to sync with store
        </Text>
      </View>

      {/* Search */}
      <TextInput
        value={search}
        onChangeText={setSearch}
        placeholder="Search customer name or phone…"
        placeholderTextColor={theme.textMuted}
        style={[
          styles.searchInput,
          { backgroundColor: theme.surface, borderColor: theme.border, color: theme.text },
        ]}
      />

      {filteredCustomers.map((customer) => {
        const balance = balances.get(customer.id) ?? 0;
        const overLimit =
          customer.creditLimitPaisa > 0 && balance > customer.creditLimitPaisa;

        return (
          <Pressable
            key={customer.id}
            onPress={() => setSelectedCustomer(customer)}
            style={[
              styles.card,
              styles.customerRow,
              {
                backgroundColor: theme.surface,
                borderColor: overLimit ? theme.danger : theme.border,
              },
            ]}
          >
            <View style={{ flex: 1 }}>
              <Text style={[styles.rowTitle, { color: theme.text }]}>{customer.name}</Text>
              <Text style={[styles.muted, { color: theme.textMuted }]}>
                {customer.phone ?? 'No phone'}
                {customer.notes ? ` · ${customer.notes}` : ''}
              </Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text
                style={[
                  styles.rowAmount,
                  { color: balance > 0 ? theme.danger : theme.accent },
                ]}
              >
                {formatPkr(balance)}
              </Text>
              <Text style={[styles.tiny, { color: theme.textMuted }]}>
                {overLimit ? 'OVER LIMIT' : 'Tap to view →'}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12, paddingBottom: 32 },
  heroCard: { borderRadius: 18, padding: 18, borderWidth: 1 },
  heroLabel: { color: '#ECFDF5', fontSize: 11, fontWeight: '800', letterSpacing: 0.8 },
  heroValue: { color: '#FFFFFF', fontSize: 30, fontWeight: '900', marginTop: 4 },
  heroSub: { color: '#D1FAE5', fontSize: 12, fontWeight: '600', marginTop: 4 },
  searchInput: {
    borderWidth: 2,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    fontWeight: '600',
  },
  card: {
    borderWidth: 1.5,
    borderRadius: 16,
    padding: 14,
    gap: 6,
  },
  customerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  historyRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  rowTitle: { fontSize: 15, fontWeight: '800' },
  rowAmount: { fontSize: 16, fontWeight: '900' },
  muted: { fontSize: 12, fontWeight: '500' },
  tiny: { fontSize: 11, fontWeight: '600', marginTop: 2 },
  sectionTitle: { fontSize: 14, fontWeight: '900', marginTop: 6 },
  backBtn: {
    alignSelf: 'flex-start',
    borderWidth: 1.5,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  backText: { fontSize: 13, fontWeight: '800' },
  customerNameLg: { fontSize: 20, fontWeight: '900' },
  balanceBox: { borderRadius: 12, padding: 12, marginTop: 8 },
  balanceLabel: { fontSize: 11, fontWeight: '800', letterSpacing: 0.5 },
  balanceValue: { fontSize: 26, fontWeight: '900', marginTop: 2 },
  actionRow: { flexDirection: 'row', gap: 10, marginTop: 10 },
  primaryBtn: { flex: 1, borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  primaryBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  secondaryBtn: {
    flex: 1,
    borderRadius: 12,
    paddingVertical: 12,
    borderWidth: 1.5,
    alignItems: 'center',
  },
  secondaryBtnText: { fontSize: 13, fontWeight: '800' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.65)',
    justifyContent: 'center',
    padding: 16,
  },
  modalCard: { borderRadius: 20, borderWidth: 2, padding: 18, gap: 10 },
  modalTitle: { fontSize: 17, fontWeight: '900' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { borderWidth: 1.5, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 },
  inputLabel: { fontSize: 11, fontWeight: '800', textTransform: 'uppercase' },
  input: {
    borderWidth: 1.5,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    fontWeight: '600',
  },
});
