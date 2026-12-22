import React, { useMemo, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  DEFAULT_REORDER_LEVEL,
  calculateStockOnHand,
  classifyBatchExpiry,
  evaluateStockLevel,
  sortBatchesFEFO,
  type ProductBatch,
  type StockMovement,
} from '@abbasi-pos/shared';
import type { ThemePalette } from '../theme';
import type { MobileAppState } from '../types';
import { createClientUuid, createId, formatPkr, pkrToPaisa } from '../format';

interface InventoryScreenProps {
  state: MobileAppState;
  theme: ThemePalette;
  refreshing: boolean;
  onRefresh: () => void;
  onReceiveStock: (movement: StockMovement, batch?: ProductBatch) => void;
  onMarkSupplierReturned: (entryId: string) => void;
}

export function InventoryScreen({
  state,
  theme,
  refreshing,
  onRefresh,
  onReceiveStock,
  onMarkSupplierReturned,
}: InventoryScreenProps) {
  const [subTab, setSubTab] = useState<'low' | 'expiry' | 'returns' | 'receive'>('low');
  const [selectedProductId, setSelectedProductId] = useState<string>(
    state.products[0]?.id ?? '',
  );
  const [qtyInput, setQtyInput] = useState('10');
  const [batchNumber, setBatchNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [costInput, setCostInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const lowStockRows = useMemo(() => {
    return state.products
      .map((product) => {
        const qty = calculateStockOnHand(state.stockMovements, { productId: product.id });
        const evaluation = evaluateStockLevel(qty, product.reorderLevel ?? DEFAULT_REORDER_LEVEL);
        return { product, qty, evaluation };
      })
      .filter((r) => r.evaluation.isLowStock)
      .sort((a, b) => a.qty - b.qty);
  }, [state.products, state.stockMovements]);

  const expiryRows = useMemo(() => {
    const names = new Map(state.products.map((p) => [p.id, p.name]));
    return sortBatchesFEFO(state.batches)
      .filter((b) => b.expiryDate && b.quantityOnHand > 0)
      .map((batch) => ({
        batch,
        productName: names.get(batch.productId) ?? batch.productId,
        cls: classifyBatchExpiry(batch.expiryDate, { nearExpiryDays: 30 }),
      }))
      .filter((r) => r.cls.isExpired || r.cls.isNearExpiry);
  }, [state.products, state.batches]);

  const pendingReturnsCount = useMemo(
    () => state.supplierReturnBucket.filter((r) => r.status === 'pending_return').length,
    [state.supplierReturnBucket],
  );

  const submitReceive = () => {
    const qty = Number(qtyInput.trim());
    if (!selectedProductId || !Number.isFinite(qty) || qty <= 0) {
      setStatusMsg('Enter a valid positive quantity.');
      return;
    }
    const now = new Date().toISOString();
    let newBatch: ProductBatch | undefined;
    if (batchNumber.trim()) {
      newBatch = {
        id: createId('batch'),
        productId: selectedProductId,
        batchNumber: batchNumber.trim().toUpperCase(),
        expiryDate: expiryDate.trim() || null,
        quantityOnHand: qty,
        unitCostPaisa: pkrToPaisa(costInput || '0'),
        receivedAt: now,
        metadataUpdatedAt: now,
        createdAt: now,
        updatedAt: now,
        deviceId: state.settings.deviceId,
      };
    }

    const movement: StockMovement = {
      id: createId('sm'),
      clientUuid: createClientUuid(),
      productId: selectedProductId,
      batchId: newBatch?.id ?? null,
      deltaQuantity: qty,
      reason: 'purchase',
      note: noteInput.trim() || 'Stock received via Khata Mobile',
      occurredAt: now,
      createdAt: now,
      deviceId: state.settings.deviceId,
    };

    onReceiveStock(movement, newBatch);
    setBatchNumber('');
    setExpiryDate('');
    setCostInput('');
    setNoteInput('');
    setStatusMsg(`Recorded +${qty} delta movement & queued for sync.`);
  };

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.bg }}
      contentContainerStyle={styles.container}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.accent} />
      }
    >
      {/* Segmented Tabs */}
      <View
        style={[
          styles.segmentWrap,
          { backgroundColor: theme.surface, borderColor: theme.border },
        ]}
      >
        {(
          [
            { id: 'low', label: `Low (${lowStockRows.length})` },
            { id: 'expiry', label: `Expiry (${expiryRows.length})` },
            { id: 'returns', label: `Returns (${pendingReturnsCount})` },
            { id: 'receive', label: '+ Receive' },
          ] as const
        ).map((tab) => {
          const active = subTab === tab.id;
          return (
            <Pressable
              key={tab.id}
              onPress={() => {
                setSubTab(tab.id);
                setStatusMsg('');
              }}
              style={[
                styles.segmentBtn,
                active && { backgroundColor: theme.accent },
              ]}
            >
              <Text
                style={[
                  styles.segmentText,
                  { color: active ? '#FFFFFF' : theme.textMuted },
                ]}
              >
                {tab.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {subTab === 'low' &&
        (lowStockRows.length === 0 ? (
          <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Text style={[styles.muted, { color: theme.textMuted, textAlign: 'center' }]}>
              All products are above reorder threshold (2).
            </Text>
          </View>
        ) : (
          lowStockRows.map(({ product, qty }) => {
            const isOut = qty <= 0;
            const isOneTwo = qty > 0 && qty <= 2;
            return (
              <View
                key={product.id}
                style={[
                  styles.card,
                  styles.row,
                  {
                    backgroundColor: isOut
                      ? theme.dangerSoft
                      : isOneTwo
                        ? theme.warningSoft
                        : theme.surface,
                    borderColor: isOut ? theme.danger : theme.warning,
                  },
                ]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.title, { color: theme.text }]}>{product.name}</Text>
                  <Text style={[styles.muted, { color: theme.textMuted }]}>
                    {product.pluCode ? `PLU ${product.pluCode}` : product.barcode ?? 'Item'} · Threshold: {product.reorderLevel}
                  </Text>
                </View>
                <View
                  style={[
                    styles.pill,
                    { backgroundColor: isOut ? theme.danger : theme.warning },
                  ]}
                >
                  <Text style={styles.pillText}>
                    {qty} {product.unit}
                  </Text>
                </View>
              </View>
            );
          })
        ))}

      {subTab === 'expiry' &&
        (expiryRows.length === 0 ? (
          <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Text style={[styles.muted, { color: theme.textMuted, textAlign: 'center' }]}>
              No expired or near-expiry batches.
            </Text>
          </View>
        ) : (
          expiryRows.map(({ batch, productName, cls }) => (
            <View
              key={batch.id}
              style={[
                styles.card,
                styles.row,
                {
                  backgroundColor: cls.isExpired ? theme.dangerSoft : theme.warningSoft,
                  borderColor: cls.isExpired ? theme.danger : theme.warning,
                },
              ]}
            >
              <View style={{ flex: 1 }}>
                <Text style={[styles.title, { color: theme.text }]}>{productName}</Text>
                <Text style={[styles.muted, { color: theme.textMuted }]}>
                  Batch {batch.batchNumber} · Exp: {batch.expiryDate} · Qty: {batch.quantityOnHand}
                </Text>
              </View>
              <View
                style={[
                  styles.pill,
                  { backgroundColor: cls.isExpired ? theme.danger : theme.warning },
                ]}
              >
                <Text style={styles.pillText}>
                  {cls.isExpired
                    ? `EXP ${Math.abs(cls.daysUntilExpiry ?? 0)}d`
                    : `${cls.daysUntilExpiry}d left`}
                </Text>
              </View>
            </View>
          ))
        ))}

      {subTab === 'returns' &&
        (state.supplierReturnBucket.length === 0 ? (
          <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <Text style={[styles.muted, { color: theme.textMuted, textAlign: 'center' }]}>
              Supplier Returns / Expired Bucket is empty.
            </Text>
          </View>
        ) : (
          state.supplierReturnBucket.map((entry) => {
            const isPending = entry.status === 'pending_return';
            return (
              <View
                key={entry.id}
                style={[
                  styles.card,
                  {
                    backgroundColor: isPending ? theme.dangerSoft : theme.accentSoft,
                    borderColor: isPending ? theme.danger : theme.accent,
                  },
                ]}
              >
                <View style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.title, { color: theme.text }]}>
                      {entry.productNameSnapshot}
                    </Text>
                    <Text style={[styles.muted, { color: theme.textMuted }]}>
                      Batch {entry.batchNumber} · Exp: {entry.expiryDate ?? 'N/A'} · Qty:{' '}
                      {entry.quantity} · Cost: {formatPkr(entry.unitCostPaisa * entry.quantity)}
                    </Text>
                    {entry.supplierNote ? (
                      <Text style={[styles.muted, { color: theme.textMuted, marginTop: 2 }]}>
                        Note: {entry.supplierNote}
                      </Text>
                    ) : null}
                  </View>
                </View>

                {isPending ? (
                  <Pressable
                    onPress={() => onMarkSupplierReturned(entry.id)}
                    style={[styles.submitBtn, { backgroundColor: '#7C3AED', marginTop: 4 }]}
                  >
                    <Text style={styles.submitBtnText}>Mark Returned to Supplier</Text>
                  </Pressable>
                ) : (
                  <View
                    style={[
                      styles.pill,
                      { backgroundColor: theme.accent, alignSelf: 'flex-start' },
                    ]}
                  >
                    <Text style={styles.pillText}>
                      {entry.status.replace(/_/g, ' ').toUpperCase()}
                    </Text>
                  </View>
                )}
              </View>
            );
          })
        ))}

      {subTab === 'receive' && (
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Text style={[styles.title, { color: theme.text }]}>
            Quick Stock / Batch Receive (Delta)
          </Text>
          <Text style={[styles.label, { color: theme.textMuted }]}>Select Product</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 4 }}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {state.products.map((p) => {
                const selected = p.id === selectedProductId;
                return (
                  <Pressable
                    key={p.id}
                    onPress={() => setSelectedProductId(p.id)}
                    style={[
                      styles.chip,
                      {
                        borderColor: selected ? theme.accent : theme.border,
                        backgroundColor: selected ? theme.accentSoft : theme.surfaceAlt,
                      },
                    ]}
                  >
                    <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>
                      {p.name}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </ScrollView>

          <Text style={[styles.label, { color: theme.textMuted }]}>Quantity Added (+)</Text>
          <TextInput
            keyboardType="numeric"
            value={qtyInput}
            onChangeText={setQtyInput}
            style={[
              styles.input,
              { borderColor: theme.border, color: theme.text, backgroundColor: theme.surfaceAlt },
            ]}
          />

          <Text style={[styles.label, { color: theme.textMuted }]}>Batch # (Optional)</Text>
          <TextInput
            value={batchNumber}
            onChangeText={setBatchNumber}
            placeholder="e.g. OLP-27A"
            placeholderTextColor={theme.textMuted}
            style={[
              styles.input,
              { borderColor: theme.border, color: theme.text, backgroundColor: theme.surfaceAlt },
            ]}
          />

          <Text style={[styles.label, { color: theme.textMuted }]}>
            Expiry Date YYYY-MM-DD (Optional)
          </Text>
          <TextInput
            value={expiryDate}
            onChangeText={setExpiryDate}
            placeholder="2027-06-30"
            placeholderTextColor={theme.textMuted}
            style={[
              styles.input,
              { borderColor: theme.border, color: theme.text, backgroundColor: theme.surfaceAlt },
            ]}
          />

          <Text style={[styles.label, { color: theme.textMuted }]}>Unit Cost PKR (Optional)</Text>
          <TextInput
            keyboardType="numeric"
            value={costInput}
            onChangeText={setCostInput}
            placeholder="e.g. 285"
            placeholderTextColor={theme.textMuted}
            style={[
              styles.input,
              { borderColor: theme.border, color: theme.text, backgroundColor: theme.surfaceAlt },
            ]}
          />

          <Text style={[styles.label, { color: theme.textMuted }]}>Note</Text>
          <TextInput
            value={noteInput}
            onChangeText={setNoteInput}
            placeholder="Supplier / Mandi purchase note"
            placeholderTextColor={theme.textMuted}
            style={[
              styles.input,
              { borderColor: theme.border, color: theme.text, backgroundColor: theme.surfaceAlt },
            ]}
          />

          {statusMsg ? (
            <Text style={{ color: theme.accent, fontWeight: '700', fontSize: 12 }}>
              {statusMsg}
            </Text>
          ) : null}

          <Pressable
            onPress={submitReceive}
            style={[styles.submitBtn, { backgroundColor: theme.accent }]}
          >
            <Text style={styles.submitBtnText}>Record Stock Movement</Text>
          </Pressable>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 16, gap: 12, paddingBottom: 32 },
  segmentWrap: {
    flexDirection: 'row',
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 4,
    gap: 4,
  },
  segmentBtn: { flex: 1, paddingVertical: 10, borderRadius: 10, alignItems: 'center' },
  segmentText: { fontSize: 12, fontWeight: '800' },
  card: { borderWidth: 1.5, borderRadius: 16, padding: 14, gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  title: { fontSize: 15, fontWeight: '800' },
  muted: { fontSize: 12, fontWeight: '500' },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  pillText: { color: '#FFFFFF', fontSize: 11, fontWeight: '900' },
  label: { fontSize: 11, fontWeight: '800', textTransform: 'uppercase', marginTop: 4 },
  chip: { borderWidth: 1.5, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  input: {
    borderWidth: 1.5,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    fontWeight: '600',
  },
  submitBtn: { borderRadius: 12, paddingVertical: 13, alignItems: 'center', marginTop: 6 },
  submitBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '900' },
});
