'use client';

import { RefreshCw, X, CheckCircle2, Clock, AlertCircle } from 'lucide-react';
import type { OutboxEvent } from '@abbasi-pos/shared';
import type { DesktopSyncResult } from '@/lib/sync';

interface OutboxModalProps {
  events: OutboxEvent[];
  apiUrl: string;
  isSyncing: boolean;
  lastSyncedAt: string | null;
  lastSyncResult: DesktopSyncResult | null;
  onClose: () => void;
  onSyncNow: () => void;
}

export function OutboxModal({
  events,
  apiUrl,
  isSyncing,
  lastSyncedAt,
  lastSyncResult,
  onClose,
  onSyncNow,
}: OutboxModalProps) {
  const pendingCount = events.filter((e) => e.status === 'pending' || e.status === 'failed').length;
  const syncedCount = events.filter((e) => e.status === 'synced').length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
      <div className="flex max-h-[84vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <RefreshCw
              className={`h-5 w-5 text-emerald-600 dark:text-emerald-400 ${isSyncing ? 'animate-spin' : ''}`}
            />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Cloud Sync &amp; Outbox Queue
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {pendingCount} pending · {syncedCount} synced · API:{' '}
                <span className="font-mono">{apiUrl || 'Not configured'}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close sync outbox modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Last Sync Status / Exact Error Banner */}
        {lastSyncResult && (
          <div
            className={`flex items-start gap-2.5 border-b px-5 py-3 text-xs ${
              lastSyncResult.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200'
                : 'border-rose-200 bg-rose-50 text-rose-950 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200'
            }`}
          >
            {lastSyncResult.ok ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            )}
            <div className="min-w-0 flex-1">
              <p className="font-bold">
                {lastSyncResult.message}
                {lastSyncResult.httpStatus ? ` [HTTP ${lastSyncResult.httpStatus}]` : ''}
              </p>
              {lastSyncResult.errorDetail ? (
                <p className="mt-0.5 break-all font-mono text-[11px] opacity-90">
                  {lastSyncResult.errorDetail}
                </p>
              ) : null}
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-5">
          {events.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500">
              Outbox is empty. Every sale, Khata entry, product, batch, and stock delta queues here
              and syncs to Neon PostgreSQL automatically.
            </p>
          ) : (
            <div className="space-y-2">
              {[...events].reverse().slice(0, 80).map((ev) => (
                <div
                  key={ev.clientUuid}
                  className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-800/70"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-bold text-slate-900 dark:text-white">
                      {ev.entityType} · {ev.operation}
                    </p>
                    <p className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {ev.clientUuid}
                    </p>
                    {ev.lastError ? (
                      <p className="mt-1 break-all font-mono text-[11px] text-rose-600 dark:text-rose-400">
                        Last error ({ev.attempts} tries): {ev.lastError}
                      </p>
                    ) : null}
                  </div>
                  <span
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 font-bold ${
                      ev.status === 'synced'
                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                        : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                    }`}
                  >
                    {ev.status === 'synced' ? (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    ) : (
                      <Clock className="h-3.5 w-3.5" />
                    )}
                    {ev.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Last synced:{' '}
            {lastSyncedAt ? new Date(lastSyncedAt).toLocaleString('en-PK') : 'Never'}
          </span>
          <button
            type="button"
            disabled={isSyncing}
            onClick={onSyncNow}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
            {isSyncing ? 'Syncing…' : `Sync Now${pendingCount > 0 ? ` (${pendingCount})` : ''}`}
          </button>
        </div>
      </div>
    </div>
  );
}
