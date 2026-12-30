import { useState } from 'react';
import {
  ArrowUpRight,
  Loader2,
  Moon,
  RefreshCw,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { BatchJobRecord, JamReview } from '../types.ts';
import {
  formatBatchStateLabel,
  formatBytes,
  formatDateTimeShort,
  formatTime,
  isBatchActive,
} from '../lib/format.ts';

interface BatchQueueViewProps {
  batches: BatchJobRecord[];
  onBatchUpdated: (updated: BatchJobRecord, completedReview?: JamReview | null) => void;
  onBatchRemoved: (id: string) => void;
  onOpenReview: (reviewId: string) => void;
  onStartNewJam: () => void;
  onNotify: (msg: string) => void;
}

export function BatchQueueView({
  batches,
  onBatchUpdated,
  onBatchRemoved,
  onOpenReview,
  onStartNewJam,
  onNotify,
}: BatchQueueViewProps) {
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [refreshingAll, setRefreshingAll] = useState(false);

  const checkJob = async (job: BatchJobRecord, quiet = false) => {
    setRefreshingId(job.id);
    try {
      const res = await fetch(`/api/batches/${encodeURIComponent(job.id)}/refresh`, {
        method: 'POST',
      });
      const data = (await res.json()) as {
        batch?: BatchJobRecord;
        review?: JamReview | null;
        error?: string;
      };
      if (!res.ok || !data.batch) {
        throw new Error(data.error || 'Could not check job status.');
      }
      onBatchUpdated(data.batch, data.review);
      if (!quiet) {
        if (data.batch.state === 'JOB_STATE_SUCCEEDED') {
          onNotify(`"${data.batch.title}" is ready to review.`);
        } else {
          onNotify(`"${data.batch.title}" status: ${formatBatchStateLabel(data.batch.state)}.`);
        }
      }
    } catch (err) {
      if (!quiet) {
        onNotify(err instanceof Error ? err.message : 'Status check failed.');
      }
    } finally {
      setRefreshingId(null);
    }
  };

  const handleRefreshAll = async () => {
    const activeJobs = batches.filter((b) => isBatchActive(b.state) || (b.state === 'JOB_STATE_SUCCEEDED' && !b.reviewId));
    if (activeJobs.length === 0) return;
    setRefreshingAll(true);
    try {
      for (const job of activeJobs) {
        await checkJob(job, true);
      }
      onNotify(`Checked ${activeJobs.length} queued job${activeJobs.length === 1 ? '' : 's'}.`);
    } finally {
      setRefreshingAll(false);
    }
  };

  const handleCancel = async (job: BatchJobRecord) => {
    setRefreshingId(job.id);
    try {
      const res = await fetch(`/api/batches/${encodeURIComponent(job.id)}/cancel`, {
        method: 'POST',
      });
      const data = (await res.json()) as { batch?: BatchJobRecord; error?: string };
      if (!res.ok || !data.batch) {
        throw new Error(data.error || 'Could not cancel job.');
      }
      onBatchUpdated(data.batch);
      onNotify(`Cancelled "${job.title}".`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Cancel failed.');
    } finally {
      setRefreshingId(null);
    }
  };

  const handleDelete = async (job: BatchJobRecord) => {
    try {
      const res = await fetch(`/api/batches/${encodeURIComponent(job.id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error('Could not remove batch job.');
      onBatchRemoved(job.id);
      onNotify(`Removed "${job.title}" from queue.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const activeCount = batches.filter((b) => isBatchActive(b.state)).length;

  return (
    <div className="max-w-5xl mx-auto px-6 py-10 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="text-3xl font-semibold tracking-tight text-ink">Overnight batch queue</h1>
          <p className="text-sm text-ink-secondary">
            Asynchronous jobs billed at 50% off standard rates with up to a 24-hour turnaround.
          </p>
        </div>

        {activeCount > 0 && (
          <button
            type="button"
            onClick={() => void handleRefreshAll()}
            disabled={refreshingAll}
            className="h-9 px-4 inline-flex items-center gap-2 rounded-lg border border-hairline-strong bg-surface text-xs font-medium text-ink hover:border-amber-accent hover:text-amber-accent transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshingAll ? 'animate-spin' : ''}`} />
            <span>Check all ({activeCount})</span>
          </button>
        )}
      </div>

      {batches.length === 0 ? (
        <div className="bg-surface border border-hairline rounded-xl p-12 text-center space-y-4">
          <div className="mx-auto w-11 h-11 rounded-lg bg-canvas border border-hairline flex items-center justify-center text-ink-muted">
            <Moon className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-ink">No overnight jobs queued</h2>
            <p className="text-sm text-ink-secondary max-w-md mx-auto">
              When you finish a late-night session, choose Overnight Batch on the Analyze screen to
              queue it at half the API cost.
            </p>
          </div>
          <button
            type="button"
            onClick={onStartNewJam}
            className="h-10 px-5 rounded-lg bg-amber-accent text-[#0e1115] font-semibold text-sm hover:bg-amber-hover transition-colors cursor-pointer"
          >
            Queue a jam
          </button>
        </div>
      ) : (
        <div className="bg-surface border border-hairline rounded-xl divide-y divide-hairline overflow-hidden">
          {batches.map((job) => {
            const active = isBatchActive(job.state);
            const busy = refreshingId === job.id || refreshingAll;
            const stateColor =
              job.state === 'JOB_STATE_SUCCEEDED'
                ? 'text-studio-green'
                : job.state === 'JOB_STATE_FAILED' || job.state === 'JOB_STATE_EXPIRED'
                  ? 'text-studio-red'
                  : job.state === 'JOB_STATE_CANCELLED'
                    ? 'text-ink-muted'
                    : 'text-amber-accent';

            return (
              <div
                key={job.id}
                className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-surface-raised/60 transition-colors"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                    <span className={`font-medium ${stateColor}`}>
                      {formatBatchStateLabel(job.state)}
                    </span>
                    <span className="text-ink-muted" aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-ink-muted">
                      {formatTime(job.audioMeta.durationSeconds)}
                    </span>
                    <span className="text-ink-muted" aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-ink-muted">
                      {formatBytes(job.audioMeta.uploadedSizeBytes)} uploaded
                    </span>
                    <span className="text-ink-muted" aria-hidden="true">·</span>
                    <span className="text-ink-muted">
                      Submitted {formatDateTimeShort(job.createdAt)}
                    </span>
                  </div>

                  <p className="text-base font-semibold text-ink truncate">{job.title}</p>

                  {job.errorMessage && (
                    <p className="text-xs text-studio-red">{job.errorMessage}</p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {job.state === 'JOB_STATE_SUCCEEDED' && job.reviewId ? (
                    <button
                      type="button"
                      onClick={() => onOpenReview(job.reviewId!)}
                      className="h-9 px-3.5 inline-flex items-center gap-1.5 rounded-lg bg-amber-accent text-[#0e1115] text-xs font-semibold hover:bg-amber-hover transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <span>Open review</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  ) : (
                    (active || job.state === 'JOB_STATE_SUCCEEDED') && (
                      <button
                        type="button"
                        onClick={() => void checkJob(job)}
                        disabled={busy}
                        className="h-9 px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-canvas text-xs font-medium text-ink hover:border-amber-accent hover:text-amber-accent transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40"
                      >
                        {busy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        <span>Check status</span>
                      </button>
                    )
                  )}

                  {active && (
                    <button
                      type="button"
                      onClick={() => void handleCancel(job)}
                      disabled={busy}
                      title="Cancel batch job"
                      aria-label={`Cancel ${job.title}`}
                      className="h-9 w-9 inline-flex items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-muted hover:text-studio-red hover:border-studio-red/50 transition-colors cursor-pointer disabled:opacity-40"
                    >
                      <XCircle className="w-4 h-4" />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleDelete(job)}
                    title="Remove from queue"
                    aria-label={`Remove ${job.title}`}
                    className="h-9 w-9 inline-flex items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-muted hover:text-studio-red hover:border-studio-red/50 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
