'use client';

import { RefreshCw, X, CheckCircle2, Clock } from 'lucide-react';
import type { OutboxEvent } from '@abbasi-pos/shared';

interface OutboxModalProps {
  events: OutboxEvent[];
  onClose: () => void;
  onMarkSynced: () => void;
}

export function OutboxModal({
  events,
  onClose,
  onMarkSynced,
}: OutboxModalProps) {
  const pendingCount = events.filter((e) => e.status === 'pending').length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
      <div className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border-2 border-slate-300 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <RefreshCw className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Sync Outbox Queue (Idempotent `clientUuid`)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {pendingCount} pending · Stored locally so billing never stops offline.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {events.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-500">
              Outbox is empty. Every sale, Khata entry, and stock delta queues here automatically.
            </p>
          ) : (
            <div className="space-y-2">
              {[...events].reverse().slice(0, 60).map((ev) => (
                <div
                  key={ev.clientUuid}
                  className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-800/70"
                >
                  <div className="min-w-0">
                    <p className="truncate font-bold text-slate-900 dark:text-white">
                      {ev.entityType} · {ev.operation}
                    </p>
                    <p className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {ev.clientUuid}
                    </p>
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

        <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3.5 dark:border-slate-800">
          <span className="text-xs text-slate-500">
            Sync API connects to `apps/sync-api` when online.
          </span>
          <button
            type="button"
            disabled={pendingCount === 0}
            onClick={onMarkSynced}
            className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Simulate Sync Flush ({pendingCount})
          </button>
        </div>
      </div>
    </div>
  );
}
