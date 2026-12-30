import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  Loader2,
  Play,
  Repeat,
  Scissors,
  Trash2,
} from 'lucide-react';
import type { HighlightCategory, JamHighlight, JamReview } from '../types.ts';
import { WaveformPlayer } from './WaveformPlayer.tsx';
import { decodeAudioFile, exportHighlightWavClip } from '../lib/audioProcessor.ts';
import { getLocalAudio, saveLocalAudio } from '../lib/localAudioStore.ts';
import {
  exportReviewAsMarkdown,
  formatBytes,
  formatCategoryLabel,
  formatDateTimeShort,
  formatIntensityLabel,
  formatTime,
  slugifyFilename,
} from '../lib/format.ts';

interface ReviewViewProps {
  review: JamReview;
  initialAudioFile?: File | null;
  onBack: () => void;
  onUpdateReview: (updated: JamReview) => void;
  onDeleteReview: (id: string) => void;
  onNotify: (msg: string) => void;
}

const FILTER_CATEGORIES: Array<{ value: 'all' | HighlightCategory; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'groove', label: 'Groove' },
  { value: 'melody', label: 'Melody' },
  { value: 'hook', label: 'Hook' },
  { value: 'energy', label: 'Energy' },
  { value: 'arrangement', label: 'Arrangement' },
  { value: 'tone', label: 'Tone' },
];

export function ReviewView({
  review,
  initialAudioFile,
  onBack,
  onUpdateReview,
  onDeleteReview,
  onNotify,
}: ReviewViewProps) {
  const attachInputRef = useRef<HTMLInputElement | null>(null);
  const decodedBufferRef = useRef<AudioBuffer | null>(null);

  const [audioBlob, setAudioBlob] = useState<Blob | null>(initialAudioFile ?? null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [activeHighlightId, setActiveHighlightId] = useState<string | null>(
    review.highlights[0]?.id ?? null
  );
  const [loopHighlight, setLoopHighlight] = useState(false);
  const [seekRequest, setSeekRequest] = useState<{
    seconds: number;
    nonce: number;
    autoPlay?: boolean;
  } | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<'all' | HighlightCategory>('all');
  const [exportingClipId, setExportingClipId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [notesDraft, setNotesDraft] = useState(review.musicianNotes ?? '');
  const [savingNotes, setSavingNotes] = useState(false);
  const [notesSaved, setNotesSaved] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Sync notes when switching reviews
  useEffect(() => {
    setNotesDraft(review.musicianNotes ?? '');
    setActiveHighlightId(review.highlights[0]?.id ?? null);
    setConfirmDelete(false);
    decodedBufferRef.current = null;
  }, [review.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load original audio from prop or IndexedDB
  useEffect(() => {
    let cancelled = false;
    if (initialAudioFile) {
      setAudioBlob(initialAudioFile);
      return;
    }
    setAudioBlob(null);
    void getLocalAudio(review.id).then((stored) => {
      if (!cancelled && stored) {
        setAudioBlob(stored);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [review.id, initialAudioFile]);

  // Manage object URL lifecycle
  useEffect(() => {
    if (!audioBlob) {
      setAudioUrl(null);
      return;
    }
    const url = URL.createObjectURL(audioBlob);
    setAudioUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [audioBlob]);

  const presentCategories = useMemo(() => {
    const set = new Set(review.highlights.map((h) => h.category));
    return FILTER_CATEGORIES.filter((c) => c.value === 'all' || set.has(c.value));
  }, [review.highlights]);

  const visibleHighlights = useMemo(() => {
    if (categoryFilter === 'all') return review.highlights;
    return review.highlights.filter((h) => h.category === categoryFilter);
  }, [review.highlights, categoryFilter]);

  const handleJumpToHighlight = (highlight: JamHighlight, shouldPlay = true) => {
    setActiveHighlightId(highlight.id);
    setSeekRequest({
      seconds: highlight.startSeconds,
      nonce: Date.now(),
      autoPlay: shouldPlay && Boolean(audioUrl),
    });
  };

  const handleAttachAudio = async (file: File) => {
    await saveLocalAudio(review.id, file);
    decodedBufferRef.current = null;
    setAudioBlob(file);
    onNotify('Original audio linked locally for playback and clip export.');
  };

  const handleExportClip = async (highlight: JamHighlight) => {
    if (!audioBlob) {
      attachInputRef.current?.click();
      return;
    }
    setExportingClipId(highlight.id);
    try {
      if (!decodedBufferRef.current) {
        decodedBufferRef.current = await decodeAudioFile(audioBlob);
      }
      const wavBlob = exportHighlightWavClip(
        decodedBufferRef.current,
        highlight.startSeconds,
        highlight.endSeconds
      );
      const url = URL.createObjectURL(wavBlob);
      const a = document.createElement('a');
      a.href = url;
      const startSlug = highlight.startTimestamp.replace(/:/g, 'm') + 's';
      a.download = `${slugifyFilename(review.title)}-${startSlug}-${slugifyFilename(highlight.title)}.wav`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify(`Exported WAV clip (${highlight.startTimestamp} – ${highlight.endTimestamp}).`);
    } catch {
      onNotify('Could not export WAV clip from this audio file.');
    } finally {
      setExportingClipId(null);
    }
  };

  const handleSaveNotes = async () => {
    setSavingNotes(true);
    try {
      const response = await fetch(`/api/reviews/${encodeURIComponent(review.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ musicianNotes: notesDraft }),
      });
      const data = (await response.json()) as { review?: JamReview; error?: string };
      if (!response.ok || !data.review) {
        throw new Error(data.error || 'Could not save notes.');
      }
      onUpdateReview(data.review);
      setNotesSaved(true);
      setTimeout(() => setNotesSaved(false), 2000);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save notes.');
    } finally {
      setSavingNotes(false);
    }
  };

  const handleCopySummary = async () => {
    const text = exportReviewAsMarkdown({ ...review, musicianNotes: notesDraft });
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId('summary');
      setTimeout(() => setCopiedId(null), 1800);
      onNotify('Copied timestamped notes to clipboard.');
    } catch {
      onNotify('Could not access clipboard.');
    }
  };

  const handleDownloadFile = (content: string, ext: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slugifyFilename(review.title)}-review.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const sizeSavedPct =
    review.audioMeta.resampledInBrowser && review.audioMeta.originalSizeBytes > 0
      ? Math.round(
          ((review.audioMeta.originalSizeBytes - review.audioMeta.uploadedSizeBytes) /
            review.audioMeta.originalSizeBytes) *
            100
        )
      : 0;

  return (
    <div className="max-w-6xl mx-auto px-6 py-8 space-y-6">
      <input
        ref={attachInputRef}
        type="file"
        accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg,.aac,.webm"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleAttachAudio(file);
        }}
      />

      {/* Top header */}
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
        <div className="space-y-2 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted hover:text-ink transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to library</span>
          </button>

          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-ink truncate">
            {review.title}
          </h1>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
            <span className="font-mono tabular-nums">
              {formatTime(review.audioMeta.durationSeconds)}
            </span>
            <span aria-hidden="true">·</span>
            <span>{formatDateTimeShort(review.createdAt)}</span>
            <span aria-hidden="true">·</span>
            <span>{review.mode === 'batch' ? 'Overnight Batch (50% off)' : 'Instant Review'}</span>
            {review.genre && (
              <>
                <span aria-hidden="true">·</span>
                <span>{review.genre}</span>
              </>
            )}
            {review.audioMeta.resampledInBrowser && sizeSavedPct > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-studio-green">
                  {formatBytes(review.audioMeta.originalSizeBytes)} →{' '}
                  {formatBytes(review.audioMeta.uploadedSizeBytes)} ({sizeSavedPct}% smaller upload)
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleCopySummary()}
            className="h-9 px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-surface text-xs font-medium text-ink-secondary hover:text-ink hover:border-hairline-strong transition-colors whitespace-nowrap cursor-pointer"
          >
            {copiedId === 'summary' ? <Check className="w-3.5 h-3.5 text-studio-green" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedId === 'summary' ? 'Copied' : 'Copy notes'}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              handleDownloadFile(
                exportReviewAsMarkdown({ ...review, musicianNotes: notesDraft }),
                'md',
                'text/markdown'
              )
            }
            className="h-9 px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-surface text-xs font-medium text-ink-secondary hover:text-ink hover:border-hairline-strong transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Markdown</span>
          </button>

          <button
            type="button"
            onClick={() =>
              handleDownloadFile(
                JSON.stringify({ ...review, musicianNotes: notesDraft }, null, 2),
                'json',
                'application/json'
              )
            }
            className="h-9 px-3.5 inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-surface text-xs font-medium text-ink-secondary hover:text-ink hover:border-hairline-strong transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>JSON</span>
          </button>

          {confirmDelete ? (
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onDeleteReview(review.id)}
                className="h-9 px-3 rounded-lg bg-studio-red text-white text-xs font-medium hover:opacity-90 transition-opacity whitespace-nowrap cursor-pointer"
              >
                Confirm delete
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="h-9 px-2.5 rounded-lg border border-hairline text-xs text-ink-muted hover:text-ink cursor-pointer"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              aria-label="Delete review"
              className="h-9 w-9 inline-flex items-center justify-center rounded-lg border border-hairline bg-surface text-ink-muted hover:text-studio-red hover:border-studio-red/50 transition-colors cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Interactive waveform */}
      <WaveformPlayer
        audioUrl={audioUrl}
        peaks={review.audioMeta.peaks}
        durationSeconds={review.audioMeta.durationSeconds}
        highlights={review.highlights}
        activeHighlightId={activeHighlightId}
        loopHighlight={loopHighlight}
        onToggleLoop={() => setLoopHighlight((prev) => !prev)}
        onSelectHighlight={handleJumpToHighlight}
        seekRequest={seekRequest}
        onAttachAudio={() => attachInputRef.current?.click()}
      />

      {/* Main 2-column content: Highlights + Session notes */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Highlighted moments */}
        <div className="lg:col-span-8 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-ink">
              Highlighted moments
              <span className="ml-2 text-sm font-mono font-normal tabular-nums text-ink-muted">
                {visibleHighlights.length}
              </span>
            </h2>

            {presentCategories.length > 2 && (
              <div className="flex flex-wrap items-center gap-1 p-1 bg-surface border border-hairline rounded-lg">
                {presentCategories.map((cat) => (
                  <button
                    key={cat.value}
                    type="button"
                    onClick={() => setCategoryFilter(cat.value)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      categoryFilter === cat.value
                        ? 'bg-surface-raised text-ink'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {visibleHighlights.length === 0 ? (
            <div className="bg-surface border border-hairline rounded-xl p-8 text-center text-sm text-ink-secondary">
              No highlights matched this filter.
            </div>
          ) : (
            <div className="divide-y divide-hairline bg-surface border border-hairline rounded-xl overflow-hidden">
              {visibleHighlights.map((h) => {
                const isActive = h.id === activeHighlightId;
                return (
                  <article
                    key={h.id}
                    className={`p-5 transition-colors ${
                      isActive ? 'bg-surface-raised' : 'hover:bg-surface-raised/60'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-muted">
                          <button
                            type="button"
                            onClick={() => handleJumpToHighlight(h, true)}
                            className={`font-mono tabular-nums font-medium transition-colors cursor-pointer ${
                              isActive
                                ? 'text-amber-accent'
                                : 'text-ink-secondary hover:text-amber-accent'
                            }`}
                          >
                            {h.startTimestamp} – {h.endTimestamp}
                          </button>
                          <span aria-hidden="true">·</span>
                          <span>{formatCategoryLabel(h.category)}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatIntensityLabel(h.intensity)}</span>
                        </div>

                        <h3 className="text-base font-semibold text-ink">{h.title}</h3>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleJumpToHighlight(h, true)}
                          className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-canvas text-xs font-medium text-ink hover:border-amber-accent hover:text-amber-accent transition-colors whitespace-nowrap cursor-pointer"
                        >
                          <Play className="w-3 h-3 fill-current" />
                          <span>Play</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setActiveHighlightId(h.id);
                            setLoopHighlight(true);
                            setSeekRequest({
                              seconds: h.startSeconds,
                              nonce: Date.now(),
                              autoPlay: Boolean(audioUrl),
                            });
                          }}
                          title="Loop this section"
                          aria-label={`Loop ${h.title}`}
                          className={`h-8 w-8 inline-flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                            isActive && loopHighlight
                              ? 'border-amber-accent text-amber-accent bg-amber-soft'
                              : 'border-hairline bg-canvas text-ink-muted hover:text-ink hover:border-hairline-strong'
                          }`}
                        >
                          <Repeat className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleExportClip(h)}
                          disabled={exportingClipId === h.id}
                          title={audioBlob ? 'Download full-quality WAV clip' : 'Attach audio to export WAV clip'}
                          className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-canvas text-xs font-medium text-ink-secondary hover:text-ink hover:border-hairline-strong transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40"
                        >
                          {exportingClipId === h.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Scissors className="w-3.5 h-3.5" />
                          )}
                          <span className="hidden sm:inline">WAV clip</span>
                        </button>
                      </div>
                    </div>

                    <p className="mt-3 text-sm text-ink-secondary leading-relaxed">
                      {h.whyItWorks}
                    </p>

                    {h.nextStepIdea && (
                      <p className="mt-2.5 text-xs text-ink-muted leading-relaxed">
                        <span className="font-medium text-ink-secondary">Idea to try: </span>
                        {h.nextStepIdea}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>

        {/* Session summary & musician notes */}
        <aside className="lg:col-span-4 space-y-5">
          <div className="bg-surface border border-hairline rounded-xl p-5 space-y-4">
            <h2 className="text-base font-semibold text-ink">Session overview</h2>
            <p className="text-sm text-ink-secondary leading-relaxed">{review.summary}</p>

            <dl className="pt-3 border-t border-hairline space-y-3 text-xs">
              <div>
                <dt className="text-ink-muted">Overall feel</dt>
                <dd className="mt-0.5 text-sm text-ink">{review.overallVibe}</dd>
              </div>
              <div>
                <dt className="text-ink-muted">Tempo feel</dt>
                <dd className="mt-0.5 text-sm text-ink font-mono">{review.estimatedTempoFeel}</dd>
              </div>
              <div>
                <dt className="text-ink-muted">Key / tonal center</dt>
                <dd className="mt-0.5 text-sm text-ink">{review.estimatedKeyOrCenter}</dd>
              </div>
              {review.strongestArc && (
                <div>
                  <dt className="text-ink-muted">Strongest arc</dt>
                  <dd className="mt-0.5 text-sm text-ink-secondary leading-relaxed">
                    {review.strongestArc}
                  </dd>
                </div>
              )}
              {review.mixAndBalanceNotes && (
                <div>
                  <dt className="text-ink-muted">Tone & balance</dt>
                  <dd className="mt-0.5 text-sm text-ink-secondary leading-relaxed">
                    {review.mixAndBalanceNotes}
                  </dd>
                </div>
              )}
            </dl>
          </div>

          <div className="bg-surface border border-hairline rounded-xl p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">Your notes</h2>
              {notesSaved && <span className="text-xs text-studio-green">Saved</span>}
            </div>
            <textarea
              rows={5}
              value={notesDraft}
              onChange={(e) => setNotesDraft(e.target.value)}
              placeholder="Jot down chord voicings, song title ideas, or what to tell the band next rehearsal..."
              className="w-full px-3 py-2.5 text-sm bg-canvas border border-hairline rounded-lg text-ink placeholder:text-ink-muted focus:outline-none focus:border-amber-accent transition-colors resize-y"
            />
            <button
              type="button"
              onClick={() => void handleSaveNotes()}
              disabled={savingNotes || notesDraft === (review.musicianNotes ?? '')}
              className="w-full py-2 px-4 rounded-lg border border-hairline-strong text-xs font-medium text-ink hover:border-amber-accent hover:text-amber-accent transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              {savingNotes ? 'Saving...' : 'Save notes locally'}
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
