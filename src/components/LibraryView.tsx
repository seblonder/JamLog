import { useMemo, useState } from 'react';
import { ArrowUpRight, Disc3, Search, Trash2 } from 'lucide-react';
import type { JamReview } from '../types.ts';
import { formatDateShort, formatTime } from '../lib/format.ts';

interface LibraryViewProps {
  reviews: JamReview[];
  localAudioIds: Set<string>;
  onOpenReview: (review: JamReview) => void;
  onDeleteReview: (id: string) => void;
  onStartNewJam: () => void;
}

export function LibraryView({
  reviews,
  localAudioIds,
  onOpenReview,
  onDeleteReview,
  onStartNewJam,
}: LibraryViewProps) {
  const [query, setQuery] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | 'instant' | 'batch'>('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return reviews.filter((r) => {
      if (modeFilter !== 'all' && r.mode !== modeFilter) return false;
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        r.genre.toLowerCase().includes(q) ||
        r.instruments.toLowerCase().includes(q) ||
        r.summary.toLowerCase().includes(q)
      );
    });
  }, [reviews, query, modeFilter]);

  return (
    <div className="max-w-5xl mx-auto px-6 py-10 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <h1 className="text-3xl font-semibold tracking-tight text-ink">Local library</h1>
          <p className="text-sm text-ink-secondary">
            {reviews.length} saved jam review{reviews.length === 1 ? '' : 's'} stored locally in{' '}
            <span className="font-mono text-xs text-ink-muted">data/store.json</span>.
          </p>
        </div>
      </div>

      {reviews.length === 0 ? (
        <div className="bg-surface border border-hairline rounded-xl p-12 text-center space-y-4">
          <div className="mx-auto w-11 h-11 rounded-lg bg-canvas border border-hairline flex items-center justify-center text-ink-muted">
            <Disc3 className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-ink">No saved jam reviews yet</h2>
            <p className="text-sm text-ink-secondary max-w-md mx-auto">
              Upload your first recording on the Analyze tab to find its best moments and save
              timestamped notes here.
            </p>
          </div>
          <button
            type="button"
            onClick={onStartNewJam}
            className="h-10 px-5 rounded-lg bg-amber-accent text-[#0e1115] font-semibold text-sm hover:bg-amber-hover transition-colors cursor-pointer"
          >
            Analyze your first jam
          </button>
        </div>
      ) : (
        <>
          {/* Search + segmented mode filter */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search title, genre, instruments, or notes..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-surface border border-hairline rounded-lg text-ink placeholder:text-ink-muted focus:outline-none focus:border-amber-accent transition-colors"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-surface border border-hairline rounded-lg self-start">
              {(
                [
                  { value: 'all', label: 'All' },
                  { value: 'instant', label: 'Instant' },
                  { value: 'batch', label: 'Batch' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.value}
                  type="button"
                  onClick={() => setModeFilter(tab.value)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    modeFilter === tab.value
                      ? 'bg-surface-raised text-ink'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="bg-surface border border-hairline rounded-xl p-10 text-center text-sm text-ink-secondary">
              No reviews match your search.
            </div>
          ) : (
            <div className="bg-surface border border-hairline rounded-xl divide-y divide-hairline overflow-hidden">
              {filtered.map((review) => (
                <div
                  key={review.id}
                  className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-surface-raised/60 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => onOpenReview(review)}
                    className="text-left min-w-0 flex-1 space-y-1 cursor-pointer group"
                  >
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-muted">
                      <span className="font-mono tabular-nums">
                        {formatTime(review.audioMeta.durationSeconds)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {review.highlights.length} highlight
                        {review.highlights.length === 1 ? '' : 's'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{review.mode === 'batch' ? 'Batch' : 'Instant'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatDateShort(review.createdAt)}</span>
                      {localAudioIds.has(review.id) && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-studio-green">Audio linked</span>
                        </>
                      )}
                    </div>

                    <h2 className="text-base font-semibold text-ink group-hover:text-amber-accent transition-colors truncate">
                      {review.title}
                    </h2>

                    <p className="text-xs text-ink-secondary line-clamp-1">{review.summary}</p>
                  </button>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenReview(review)}
                      className="h-9 px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-canvas text-xs font-medium text-ink hover:border-amber-accent hover:text-amber-accent transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <span>Open</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteReview(review.id)}
                      aria-label={`Delete ${review.title}`}
                      className="h-9 w-9 inline-flex items-center justify-center rounded-lg border border-hairline bg-canvas text-ink-muted hover:text-studio-red hover:border-studio-red/50 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
