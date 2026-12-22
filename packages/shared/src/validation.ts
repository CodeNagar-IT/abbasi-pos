import type { ISODateString, ProductBatch } from './entities.js';

/** Default low-stock reorder threshold when a product does not specify one. */
export const DEFAULT_REORDER_LEVEL = 2;

/** Default number of days ahead of expiry considered "near expiry". */
export const DEFAULT_NEAR_EXPIRY_DAYS = 30;

/** Default PLU length bounds for unbarcoded loose items (e.g. sugar, pulses). */
export const DEFAULT_PLU_MIN_LENGTH = 3;
export const DEFAULT_PLU_MAX_LENGTH = 6;

const PLU_DIGITS_ONLY = /^[0-9]+$/;
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

export interface PluValidationOptions {
  minLength?: number;
  maxLength?: number;
}

export interface PluValidationResult {
  readonly valid: boolean;
  readonly normalized?: string;
  readonly error?: string;
}

/**
 * Normalizes a raw PLU input by trimming surrounding whitespace.
 * Does not strip internal characters so invalid inputs fail validation loudly.
 */
export function normalizePluCode(rawCode: string): string {
  return rawCode.trim();
}

/**
 * Validates a numeric PLU code used for unbarcoded loose items
 * (such as 2kg/5kg sugar bags, loose pulses, flour, or spices).
 *
 * Accepts ASCII digits only (`0-9`) within `[minLength, maxLength]`
 * (defaults to 3–6 digits). Preserves leading zeros.
 */
export function validatePluCode(
  rawCode: string | null | undefined,
  options: PluValidationOptions = {},
): PluValidationResult {
  const minLength = options.minLength ?? DEFAULT_PLU_MIN_LENGTH;
  const maxLength = options.maxLength ?? DEFAULT_PLU_MAX_LENGTH;

  if (typeof rawCode !== 'string') {
    return { valid: false, error: 'PLU code must be a string of digits.' };
  }

  const normalized = normalizePluCode(rawCode);

  if (normalized.length === 0) {
    return { valid: false, error: 'PLU code cannot be empty.' };
  }

  if (!PLU_DIGITS_ONLY.test(normalized)) {
    return {
      valid: false,
      error: 'PLU code must contain numeric digits (0-9) only.',
    };
  }

  if (normalized.length < minLength || normalized.length > maxLength) {
    return {
      valid: false,
      error: `PLU code must be between ${minLength} and ${maxLength} digits long.`,
    };
  }

  return { valid: true, normalized };
}

/** Convenience boolean check for numeric PLU codes. */
export function isValidPluCode(
  rawCode: string | null | undefined,
  options?: PluValidationOptions,
): boolean {
  return validatePluCode(rawCode, options).valid;
}

export type StockLevelStatus = 'out_of_stock' | 'low_stock' | 'in_stock';

export interface StockLevelEvaluation {
  readonly status: StockLevelStatus;
  readonly isOutOfStock: boolean;
  readonly isLowStock: boolean;
  readonly quantity: number;
  readonly reorderLevel: number;
  /** Units needed to rise strictly above `reorderLevel` (0 when healthy). */
  readonly suggestedRestockQuantity: number;
}

/**
 * Evaluates whether a product's current stock triggers the low-stock threshold.
 * Uses `DEFAULT_REORDER_LEVEL = 2` when `reorderLevel` is omitted.
 *
 * - `quantity <= 0` -> `'out_of_stock'` (also sets `isLowStock: true`)
 * - `quantity <= reorderLevel` -> `'low_stock'`
 * - `quantity > reorderLevel` -> `'in_stock'`
 */
export function evaluateStockLevel(
  quantity: number,
  reorderLevel: number = DEFAULT_REORDER_LEVEL,
): StockLevelEvaluation {
  if (!Number.isFinite(quantity)) {
    throw new RangeError(`Stock quantity must be a finite number, received: ${quantity}`);
  }
  if (!Number.isFinite(reorderLevel) || reorderLevel < 0) {
    throw new RangeError(
      `Reorder level must be a non-negative finite number, received: ${reorderLevel}`,
    );
  }

  const isOutOfStock = quantity <= 0;
  const isLowStock = quantity <= reorderLevel;
  const status: StockLevelStatus = isOutOfStock
    ? 'out_of_stock'
    : isLowStock
      ? 'low_stock'
      : 'in_stock';

  const suggestedRestockQuantity = isLowStock
    ? Math.max(0, reorderLevel + 1 - quantity)
    : 0;

  return {
    status,
    isOutOfStock,
    isLowStock,
    quantity,
    reorderLevel,
    suggestedRestockQuantity,
  };
}

export type ExpiryStatus = 'no_expiry' | 'fresh' | 'near_expiry' | 'expired';

export interface ExpiryClassificationOptions {
  /** Reference date used for comparison (defaults to current UTC date). */
  asOf?: Date | ISODateString;
  /** Days remaining threshold for `'near_expiry'` (defaults to `30`). */
  nearExpiryDays?: number;
}

export interface ExpiryClassification {
  readonly status: ExpiryStatus;
  readonly expiryDate: ISODateString | null;
  /** Whole calendar days until expiry. Negative if expired, `null` if no expiry. */
  readonly daysUntilExpiry: number | null;
  readonly isExpired: boolean;
  readonly isNearExpiry: boolean;
}

/**
 * Parses a strict `YYYY-MM-DD` string into UTC midnight epoch milliseconds.
 * Rejects impossible calendar dates like `2026-02-30`.
 */
function parseIsoDateToUtcDayMs(dateStr: ISODateString): number {
  const match = ISO_DATE_PATTERN.exec(dateStr.trim());
  if (!match) {
    throw new RangeError(`Invalid ISO date string "${dateStr}". Expected YYYY-MM-DD.`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  const utcMs = Date.UTC(year, month - 1, day);
  const check = new Date(utcMs);

  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new RangeError(`Invalid calendar date "${dateStr}".`);
  }

  return utcMs;
}

function resolveAsOfUtcDayMs(asOf: Date | ISODateString | undefined): number {
  if (asOf === undefined) {
    const now = new Date();
    return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  }
  if (typeof asOf === 'string') {
    return parseIsoDateToUtcDayMs(asOf);
  }
  if (Number.isNaN(asOf.getTime())) {
    throw new RangeError('Invalid Date provided for expiry comparison.');
  }
  return Date.UTC(asOf.getUTCFullYear(), asOf.getUTCMonth(), asOf.getUTCDate());
}

/**
 * Classifies a batch expiry date using UTC calendar days so local timezone
 * offsets never cause off-by-one expiry flips around midnight.
 *
 * - `expiryDate == null` -> `'no_expiry'`
 * - `daysUntilExpiry < 0` -> `'expired'`
 * - `0 <= daysUntilExpiry <= nearExpiryDays` -> `'near_expiry'`
 * - `daysUntilExpiry > nearExpiryDays` -> `'fresh'`
 */
export function classifyBatchExpiry(
  expiryDate: ISODateString | null | undefined,
  options: ExpiryClassificationOptions = {},
): ExpiryClassification {
  const nearExpiryDays = options.nearExpiryDays ?? DEFAULT_NEAR_EXPIRY_DAYS;
  if (!Number.isInteger(nearExpiryDays) || nearExpiryDays < 0) {
    throw new RangeError(
      `nearExpiryDays must be a non-negative integer, received: ${nearExpiryDays}`,
    );
  }

  if (expiryDate === null || expiryDate === undefined || expiryDate.trim() === '') {
    return {
      status: 'no_expiry',
      expiryDate: null,
      daysUntilExpiry: null,
      isExpired: false,
      isNearExpiry: false,
    };
  }

  const normalizedDate = expiryDate.trim();
  const expiryDayMs = parseIsoDateToUtcDayMs(normalizedDate);
  const asOfDayMs = resolveAsOfUtcDayMs(options.asOf);
  const daysUntilExpiry = Math.round((expiryDayMs - asOfDayMs) / MS_PER_DAY);

  if (daysUntilExpiry < 0) {
    return {
      status: 'expired',
      expiryDate: normalizedDate,
      daysUntilExpiry,
      isExpired: true,
      isNearExpiry: false,
    };
  }

  if (daysUntilExpiry <= nearExpiryDays) {
    return {
      status: 'near_expiry',
      expiryDate: normalizedDate,
      daysUntilExpiry,
      isExpired: false,
      isNearExpiry: true,
    };
  }

  return {
    status: 'fresh',
    expiryDate: normalizedDate,
    daysUntilExpiry,
    isExpired: false,
    isNearExpiry: false,
  };
}

/**
 * Deterministic FEFO (First-Expired, First-Out) batch sorter.
 * Returns a new array ordered by:
 * 1. Earliest `expiryDate` first (`null` expiry dates go last)
 * 2. Earliest `receivedAt` timestamp
 * 3. Lexicographical `id`
 */
export function sortBatchesFEFO<T extends Pick<ProductBatch, 'id' | 'expiryDate' | 'receivedAt'>>(
  batches: readonly T[],
): T[] {
  return [...batches].sort((a, b) => {
    if (a.expiryDate !== b.expiryDate) {
      if (a.expiryDate === null) return 1;
      if (b.expiryDate === null) return -1;
      return a.expiryDate.localeCompare(b.expiryDate);
    }
    const receivedCmp = a.receivedAt.localeCompare(b.receivedAt);
    if (receivedCmp !== 0) return receivedCmp;
    return a.id.localeCompare(b.id);
  });
}

/**
 * Returns sellable quantity for a batch: expired batches always yield `0`
 * for active checkout unless an explicit owner PIN override is authorized.
 */
export function computeAvailableBatchQty<
  T extends Pick<ProductBatch, 'expiryDate' | 'quantityOnHand'>,
>(batch: T, asOf?: Date | ISODateString): number {
  const cls = classifyBatchExpiry(batch.expiryDate, asOf !== undefined ? { asOf } : {});
  if (cls.isExpired) return 0;
  return Math.max(0, batch.quantityOnHand);
}

/**
 * Partitions batches non-destructively into active sellable batches (FEFO-sorted)
 * and expired batches destined for the supplier return bucket.
 */
export function partitionBatchesBySellability<
  T extends Pick<ProductBatch, 'id' | 'expiryDate' | 'receivedAt' | 'quantityOnHand'>,
>(
  batches: readonly T[],
  asOf?: Date | ISODateString,
): { sellable: T[]; expired: T[] } {
  const sellable: T[] = [];
  const expired: T[] = [];

  for (const batch of batches) {
    const cls = classifyBatchExpiry(batch.expiryDate, asOf !== undefined ? { asOf } : {});
    if (cls.isExpired) {
      expired.push(batch);
    } else if (batch.quantityOnHand > 0) {
      sellable.push(batch);
    }
  }

  return {
    sellable: sortBatchesFEFO(sellable),
    expired: sortBatchesFEFO(expired),
  };
}

/**
 * Configurable billing rounding mode applied to net totals.
 * - `off`: exact paisa total (default, zero rounding adjustment).
 * - `ceil_10`: round UP to the nearest multiple of 10 PKR (`162 -> 170`, `1540 -> 1540`).
 * - `next_10_strict`: always round strictly ABOVE to the next multiple of 10 PKR (`1540 -> 1550`).
 */
export type BillingRoundingMode = 'off' | 'ceil_10' | 'next_10_strict';

export interface BillingRoundingResult {
  readonly mode: BillingRoundingMode;
  readonly rawTotalPaisa: number;
  readonly roundedTotalPaisa: number;
  readonly roundingAdjustmentPaisa: number;
}

const TEN_PKR_PAISA = 1000;

/**
 * Computes transparent ceiling rounding on an integer paisa bill total.
 * Zero or negative totals are never rounded upward.
 */
export function applyBillingRoundingPaisa(
  rawTotalPaisa: number,
  mode: BillingRoundingMode = 'off',
): BillingRoundingResult {
  if (!Number.isFinite(rawTotalPaisa)) {
    throw new RangeError(
      `rawTotalPaisa must be a finite number, received: ${rawTotalPaisa}`,
    );
  }

  const normalizedRaw = Math.round(rawTotalPaisa);
  if (mode === 'off' || normalizedRaw <= 0) {
    return {
      mode,
      rawTotalPaisa: normalizedRaw,
      roundedTotalPaisa: normalizedRaw,
      roundingAdjustmentPaisa: 0,
    };
  }

  const roundedTotalPaisa =
    mode === 'ceil_10'
      ? Math.ceil(normalizedRaw / TEN_PKR_PAISA) * TEN_PKR_PAISA
      : (Math.floor(normalizedRaw / TEN_PKR_PAISA) + 1) * TEN_PKR_PAISA;

  return {
    mode,
    rawTotalPaisa: normalizedRaw,
    roundedTotalPaisa,
    roundingAdjustmentPaisa: roundedTotalPaisa - normalizedRaw,
  };
}
