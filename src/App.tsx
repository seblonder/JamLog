import { useCallback, useEffect, useState } from 'react';
import type { AppTab, BatchJobRecord, JamReview, ServerConfig } from './types.ts';
import { AnalyzeView } from './components/AnalyzeView.tsx';
import { BatchQueueView } from './components/BatchQueueView.tsx';
import { LibraryView } from './components/LibraryView.tsx';
import { LocalSetupView } from './components/LocalSetupView.tsx';
import { ReviewView } from './components/ReviewView.tsx';
import { deleteLocalAudio, listLocalAudioIds } from './lib/localAudioStore.ts';
import { isBatchActive } from './lib/format.ts';

export default function App() {
  const [tab, setTab] = useState<AppTab>('analyze');
  const [serverConfig, setServerConfig] = useState<ServerConfig | null>(null);
  const [reviews, setReviews] = useState<JamReview[]>([]);
  const [batches, setBatches] = useState<BatchJobRecord[]>([]);
  const [localAudioIds, setLocalAudioIds] = useState<Set<string>>(new Set());
  const [selectedReviewId, setSelectedReviewId] = useState<string | null>(null);
  const [freshAudioMap, setFreshAudioMap] = useState<Map<string, File>>(new Map());
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<string | null>(null);

  const notify = useCallback((message: string) => {
    setToast(message);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const loadAll = useCallback(async () => {
    try {
      const [configRes, reviewsRes, batchesRes, localIds] = await Promise.all([
        fetch('/api/config'),
        fetch('/api/reviews'),
        fetch('/api/batches'),
        listLocalAudioIds(),
      ]);

      if (configRes.ok) {
        const cfg = (await configRes.json()) as ServerConfig;
        setServerConfig(cfg);
      }
      if (reviewsRes.ok) {
        const rData = (await reviewsRes.json()) as { reviews?: JamReview[] };
        setReviews(Array.isArray(rData.reviews) ? rData.reviews : []);
      }
      if (batchesRes.ok) {
        const bData = (await batchesRes.json()) as { batches?: BatchJobRecord[] };
        setBatches(Array.isArray(bData.batches) ? bData.batches : []);
      }
      setLocalAudioIds(localIds);
    } catch {
      notify('Could not reach the local server.');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const selectedReview = selectedReviewId
    ? reviews.find((r) => r.id === selectedReviewId) ?? null
    : null;

  const activeBatchCount = batches.filter((b) => isBatchActive(b.state)).length;

  const handleReviewCreated = (review: JamReview, originalFile: File) => {
    setReviews((prev) => [review, ...prev.filter((r) => r.id !== review.id)]);
    setFreshAudioMap((prev) => {
      const next = new Map(prev);
      next.set(review.id, originalFile);
      return next;
    });
    setLocalAudioIds((prev) => {
      const next = new Set(prev);
      next.add(review.id);
      return next;
    });
    setSelectedReviewId(review.id);
    setTab('review');
    notify(`Found ${review.highlights.length} highlight${review.highlights.length === 1 ? '' : 's'} in "${review.title}".`);
  };

  const handleBatchSubmitted = (batch: BatchJobRecord) => {
    setBatches((prev) => [batch, ...prev.filter((b) => b.id !== batch.id)]);
    setLocalAudioIds((prev) => {
      const next = new Set(prev);
      next.add(batch.id);
      return next;
    });
    setTab('batches');
    notify(`Queued "${batch.title}" for overnight batch processing.`);
  };

  const handleBatchUpdated = (updated: BatchJobRecord, completedReview?: JamReview | null) => {
    setBatches((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
    if (completedReview) {
      setReviews((prev) => [
        completedReview,
        ...prev.filter((r) => r.id !== completedReview.id),
      ]);
    }
  };

  const handleBatchRemoved = (id: string) => {
    setBatches((prev) => prev.filter((b) => b.id !== id));
    void deleteLocalAudio(id);
  };

  const handleUpdateReview = (updated: JamReview) => {
    setReviews((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
  };

  const handleDeleteReview = async (id: string) => {
    try {
      const res = await fetch(`/api/reviews/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Could not delete review.');
      setReviews((prev) => prev.filter((r) => r.id !== id));
      await deleteLocalAudio(id);
      setLocalAudioIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      setFreshAudioMap((prev) => {
        const next = new Map(prev);
        next.delete(id);
        return next;
      });
      if (selectedReviewId === id) {
        setSelectedReviewId(null);
        setTab('library');
      }
      notify('Review deleted from local storage.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Delete failed.');
    }
  };

  const handleOpenReviewById = (id: string) => {
    setSelectedReviewId(id);
    setTab('review');
  };

  const navItems: Array<{ id: AppTab; label: string }> = [
    { id: 'analyze', label: 'Analyze' },
    {
      id: 'batches',
      label: activeBatchCount > 0 ? `Batch Queue (${activeBatchCount})` : 'Batch Queue',
    },
    { id: 'library', label: 'Library' },
    { id: 'setup', label: 'Local Setup' },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-canvas text-ink">
      {/* Strict 3-zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-hairline bg-canvas/95 backdrop-blur-sm">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single text element wordmark */}
          <button
            type="button"
            onClick={() => setTab('analyze')}
            className="font-display text-lg font-bold tracking-tight text-ink whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-accent rounded"
          >
            JamCut
          </button>

          {/* Zone 2: 4 clean single-line nav links */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium"
          >
            {navItems.map((item) => {
              const active =
                tab === item.id || (tab === 'review' && item.id === 'library');
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-accent ${
                    active
                      ? 'text-ink border-amber-accent'
                      : 'text-ink-secondary border-transparent hover:text-ink hover:border-hairline-strong'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => setTab('analyze')}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-amber-accent text-[#0e1115] hover:bg-amber-hover transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-accent"
            >
              New Jam
            </button>
          </div>
        </div>

        {/* Compact mobile nav bar */}
        <nav
          aria-label="Mobile navigation"
          className="md:hidden border-t border-hairline px-4 py-2 flex items-center gap-4 overflow-x-auto text-xs font-medium"
        >
          {navItems.map((item) => {
            const active = tab === item.id || (tab === 'review' && item.id === 'library');
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`whitespace-nowrap shrink-0 pb-0.5 border-b-2 transition-colors cursor-pointer ${
                  active ? 'text-ink border-amber-accent' : 'text-ink-muted border-transparent'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main content */}
      <main className="flex-1">
        {loading ? (
          <div className="max-w-5xl mx-auto px-6 py-14 space-y-4">
            <div className="h-8 w-64 bg-surface rounded-lg animate-pulse" />
            <div className="h-4 w-96 max-w-full bg-surface rounded animate-pulse" />
            <div className="h-64 w-full bg-surface border border-hairline rounded-xl animate-pulse mt-6" />
          </div>
        ) : tab === 'analyze' ? (
          <AnalyzeView
            serverConfig={serverConfig}
            onReviewCreated={handleReviewCreated}
            onBatchSubmitted={handleBatchSubmitted}
            onGoToSetup={() => setTab('setup')}
          />
        ) : tab === 'batches' ? (
          <BatchQueueView
            batches={batches}
            onBatchUpdated={handleBatchUpdated}
            onBatchRemoved={handleBatchRemoved}
            onOpenReview={handleOpenReviewById}
            onStartNewJam={() => setTab('analyze')}
            onNotify={notify}
          />
        ) : tab === 'library' ? (
          <LibraryView
            reviews={reviews}
            localAudioIds={localAudioIds}
            onOpenReview={(review) => handleOpenReviewById(review.id)}
            onDeleteReview={(id) => void handleDeleteReview(id)}
            onStartNewJam={() => setTab('analyze')}
          />
        ) : tab === 'setup' ? (
          <LocalSetupView serverConfig={serverConfig} />
        ) : selectedReview ? (
          <ReviewView
            review={selectedReview}
            initialAudioFile={freshAudioMap.get(selectedReview.id) ?? null}
            onBack={() => setTab('library')}
            onUpdateReview={handleUpdateReview}
            onDeleteReview={(id) => void handleDeleteReview(id)}
            onNotify={notify}
          />
        ) : (
          <LibraryView
            reviews={reviews}
            localAudioIds={localAudioIds}
            onOpenReview={(review) => handleOpenReviewById(review.id)}
            onDeleteReview={(id) => void handleDeleteReview(id)}
            onStartNewJam={() => setTab('analyze')}
          />
        )}
      </main>

      {/* Transient toast notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 max-w-sm px-4 py-3 rounded-lg bg-surface-raised border border-hairline-strong text-xs font-medium text-ink shadow-xl"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
