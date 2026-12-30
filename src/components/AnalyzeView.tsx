import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Clock,
  FileAudio,
  Loader2,
  Moon,
  SlidersHorizontal,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import type {
  BatchJobRecord,
  JamReview,
  ProcessingMode,
  ResampleTarget,
  ServerConfig,
} from '../types.ts';
import {
  decodeAudioFile,
  extractDecodedInfo,
  prepareAudioForUpload,
  type DecodedAudioInfo,
  type PreparedUpload,
} from '../lib/audioProcessor.ts';
import { saveLocalAudio } from '../lib/localAudioStore.ts';
import { formatBytes, formatTime } from '../lib/format.ts';

interface AnalyzeViewProps {
  serverConfig: ServerConfig | null;
  onReviewCreated: (review: JamReview, originalFile: File) => void;
  onBatchSubmitted: (batch: BatchJobRecord) => void;
  onGoToSetup: () => void;
}

export function AnalyzeView({
  serverConfig,
  onReviewCreated,
  onBatchSubmitted,
  onGoToSetup,
}: AnalyzeViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const decodedBufferRef = useRef<AudioBuffer | null>(null);

  const [dragActive, setDragActive] = useState(false);
  const [originalFile, setOriginalFile] = useState<File | null>(null);
  const [decodedInfo, setDecodedInfo] = useState<DecodedAudioInfo | null>(null);
  const [resampleTarget, setResampleTarget] = useState<ResampleTarget>('16000');
  const [prepared, setPrepared] = useState<PreparedUpload | null>(null);
  const [prepBusy, setPrepBusy] = useState(false);
  const [prepStatus, setPrepStatus] = useState('');

  const [title, setTitle] = useState('');
  const [genre, setGenre] = useState('');
  const [instruments, setInstruments] = useState('');
  const [focusNotes, setFocusNotes] = useState('');
  const [mode, setMode] = useState<ProcessingMode>('instant');
  const [keepLocalCopy, setKeepLocalCopy] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [submitStep, setSubmitStep] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const runPreparation = useCallback(
    async (file: File, buffer: AudioBuffer, target: ResampleTarget) => {
      setPrepBusy(true);
      setPrepStatus(
        target === 'original'
          ? 'Checking original file...'
          : `Resampling to ${Number(target) / 1000} kHz 16-bit mono WAV in browser...`
      );
      setErrorMessage(null);
      try {
        const result = await prepareAudioForUpload(file, buffer, target);
        setPrepared(result);
        setPrepStatus('');
      } catch (err) {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Could not resample this file in the browser. Try selecting "Keep original".'
        );
        setPrepared(null);
        setPrepStatus('');
      } finally {
        setPrepBusy(false);
      }
    },
    []
  );

  const handleFileSelected = useCallback(
    async (file: File) => {
      setErrorMessage(null);
      setOriginalFile(file);
      setDecodedInfo(null);
      setPrepared(null);
      decodedBufferRef.current = null;
      setTitle(file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim());

      setPrepBusy(true);
      setPrepStatus('Decoding audio locally to build waveform...');
      try {
        const buffer = await decodeAudioFile(file);
        decodedBufferRef.current = buffer;
        const info = extractDecodedInfo(buffer);
        setDecodedInfo(info);
        await runPreparation(file, buffer, resampleTarget);
      } catch {
        setPrepBusy(false);
        setPrepStatus('');
        setErrorMessage(
          'Your browser could not decode this audio format for resampling. Try converting to WAV, MP3, or M4A.'
        );
      }
    },
    [resampleTarget, runPreparation]
  );

  // Re-resample when user changes target after file is already loaded
  useEffect(() => {
    if (!originalFile || !decodedBufferRef.current) return;
    void runPreparation(originalFile, decodedBufferRef.current, resampleTarget);
  }, [resampleTarget]); // eslint-disable-line react-hooks/exhaustive-deps

  const clearSelectedFile = () => {
    setOriginalFile(null);
    setDecodedInfo(null);
    setPrepared(null);
    decodedBufferRef.current = null;
    setErrorMessage(null);
    setPrepStatus('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleFileSelected(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!originalFile || !prepared || !decodedInfo) return;
    setErrorMessage(null);
    setSubmitting(true);

    try {
      setSubmitStep(
        mode === 'instant'
          ? 'Uploading lightweight copy and analyzing your jam...'
          : 'Uploading audio and queuing overnight batch job (50% off)...'
      );

      const formData = new FormData();
      formData.append('audio', prepared.uploadBlob, prepared.uploadFileName);
      formData.append('title', title.trim() || originalFile.name.replace(/\.[^.]+$/, ''));
      formData.append('genre', genre.trim());
      formData.append('instruments', instruments.trim());
      formData.append('focusNotes', focusNotes.trim());
      formData.append('originalFileName', originalFile.name);
      formData.append('originalSizeBytes', String(originalFile.size));
      formData.append('originalSampleRate', String(decodedInfo.originalSampleRate));
      formData.append('originalChannels', String(decodedInfo.originalChannels));
      formData.append('uploadedSampleRate', String(prepared.uploadedSampleRate));
      formData.append('uploadedChannels', String(prepared.uploadedChannels));
      formData.append('durationSeconds', String(decodedInfo.durationSeconds));
      formData.append('resampledInBrowser', String(prepared.resampledInBrowser));
      formData.append('peaks', JSON.stringify(decodedInfo.peaks));

      const endpoint = mode === 'instant' ? '/api/analyze/instant' : '/api/batches/submit';
      const response = await fetch(endpoint, {
        method: 'POST',
        body: formData,
      });

      const data = (await response.json().catch(() => ({}))) as {
        review?: JamReview;
        batch?: BatchJobRecord;
        error?: string;
      };

      if (!response.ok) {
        throw new Error(data.error || `Request failed (${response.status}).`);
      }

      if (mode === 'instant' && data.review) {
        if (keepLocalCopy) {
          await saveLocalAudio(data.review.id, originalFile);
        }
        onReviewCreated(data.review, originalFile);
      } else if (mode === 'batch' && data.batch) {
        if (keepLocalCopy) {
          await saveLocalAudio(data.batch.id, originalFile);
        }
        onBatchSubmitted(data.batch);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Something went wrong sending your jam.');
    } finally {
      setSubmitting(false);
      setSubmitStep('');
    }
  };

  const sizeDeltaBytes =
    originalFile && prepared ? originalFile.size - prepared.uploadedSizeBytes : 0;
  const savingsPct =
    originalFile && prepared && originalFile.size > 0
      ? Math.round(((originalFile.size - prepared.uploadedSizeBytes) / originalFile.size) * 100)
      : 0;
  const compressedIsLarger = Boolean(prepared && originalFile && prepared.uploadedSizeBytes > originalFile.size);

  return (
    <div className="max-w-5xl mx-auto px-6 py-10 space-y-8">
      {/* Intro heading */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-2 max-w-2xl">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-ink text-balance">
            Review a jam session
          </h1>
          <p className="text-sm sm:text-base text-ink-secondary leading-relaxed">
            Drop a raw recording below. Your browser keeps the full-quality stereo copy for
            playback and clip exports while preparing a lightweight mono copy for upload.
          </p>
        </div>
        {serverConfig && !serverConfig.apiKeyConfigured && (
          <button
            type="button"
            onClick={onGoToSetup}
            className="text-xs font-medium text-amber-accent hover:text-amber-hover underline underline-offset-4 whitespace-nowrap shrink-0 cursor-pointer"
          >
            API key needed — view setup
          </button>
        )}
      </div>

      <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left column: Audio dropzone + resampling inspector */}
        <div className="lg:col-span-7 space-y-5">
          {!originalFile ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className={`border border-dashed rounded-xl p-10 text-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-accent ${
                dragActive
                  ? 'border-amber-accent bg-amber-soft'
                  : 'border-hairline-strong bg-surface hover:border-amber-accent/60 hover:bg-surface-raised'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg,.aac,.webm"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleFileSelected(file);
                }}
              />
              <div className="mx-auto w-11 h-11 rounded-lg bg-surface-raised border border-hairline flex items-center justify-center text-amber-accent mb-4">
                <Upload className="w-5 h-5" />
              </div>
              <p className="text-base font-medium text-ink">Drop your jam recording here</p>
              <p className="mt-1.5 text-sm text-ink-secondary">
                or click to browse from your computer
              </p>
              <p className="mt-4 text-xs text-ink-muted font-mono">
                WAV · MP3 · M4A · FLAC · OGG · Up to {serverConfig?.maxUploadMb ?? 150} MB upload
              </p>
            </div>
          ) : (
            <div className="bg-surface border border-hairline rounded-xl p-5 space-y-5">
              {/* Selected file header */}
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-lg bg-canvas border border-hairline flex items-center justify-center text-amber-accent shrink-0">
                    <FileAudio className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-ink truncate">
                      {originalFile.name}
                    </p>
                    <p className="mt-0.5 text-xs text-ink-muted font-mono tabular-nums">
                      {formatBytes(originalFile.size)}
                      {decodedInfo && (
                        <>
                          <span className="mx-1.5">·</span>
                          {formatTime(decodedInfo.durationSeconds)}
                          <span className="mx-1.5">·</span>
                          {(decodedInfo.originalSampleRate / 1000).toFixed(1)} kHz
                          <span className="mx-1.5">·</span>
                          {decodedInfo.originalChannels === 1 ? 'Mono' : 'Stereo'}
                        </>
                      )}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={clearSelectedFile}
                  disabled={submitting}
                  aria-label="Remove selected audio"
                  className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-ink-muted hover:text-ink hover:bg-surface-raised transition-colors cursor-pointer disabled:opacity-40"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Mini waveform preview */}
              {decodedInfo && decodedInfo.peaks.length > 0 && (
                <div className="h-14 flex items-center gap-[2px] px-3 py-2 bg-canvas rounded-lg border border-hairline overflow-hidden">
                  {decodedInfo.peaks.slice(0, 120).map((peak, idx) => (
                    <div
                      key={idx}
                      className="flex-1 bg-amber-accent/65 rounded-full min-h-[3px]"
                      style={{ height: `${Math.max(8, Math.round(peak * 100))}%` }}
                    />
                  ))}
                </div>
              )}

              {/* In-browser resampling control */}
              <div className="pt-4 border-t border-hairline space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-medium text-ink">
                    <SlidersHorizontal className="w-4 h-4 text-ink-muted" />
                    <span>Browser resampling before upload</span>
                  </div>
                  {prepBusy && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-amber-accent">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Processing
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-1.5 p-1 bg-canvas border border-hairline rounded-lg">
                  {(
                    [
                      { value: '16000', label: '16 kHz mono' },
                      { value: '22050', label: '22 kHz mono' },
                      { value: 'original', label: 'Keep original' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={submitting || !decodedInfo}
                      onClick={() => setResampleTarget(opt.value)}
                      className={`py-2 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-40 ${
                        resampleTarget === opt.value
                          ? 'bg-surface-raised text-ink'
                          : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {prepStatus && <p className="text-xs text-ink-secondary">{prepStatus}</p>}

                {/* Before/after comparison */}
                {prepared && decodedInfo && !prepBusy && (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
                    <div className="font-mono tabular-nums text-ink-secondary flex items-center gap-2">
                      <span>{formatBytes(originalFile.size)}</span>
                      <ArrowRight className="w-3.5 h-3.5 text-ink-muted" />
                      <span className="text-ink font-medium">
                        {formatBytes(prepared.uploadedSizeBytes)}
                      </span>
                      <span className="text-ink-muted">
                        ({(prepared.uploadedSampleRate / 1000).toFixed(1)} kHz ·{' '}
                        {prepared.uploadedChannels === 1 ? 'mono' : 'stereo'})
                      </span>
                    </div>

                    {prepared.resampledInBrowser && !compressedIsLarger && sizeDeltaBytes > 0 && (
                      <span className="font-mono tabular-nums text-studio-green font-medium">
                        {savingsPct}% smaller upload
                      </span>
                    )}
                    {prepared.resampledInBrowser && compressedIsLarger && (
                      <button
                        type="button"
                        onClick={() => setResampleTarget('original')}
                        className="text-amber-accent hover:underline cursor-pointer"
                      >
                        Compressed original is smaller — use original
                      </button>
                    )}
                  </div>
                )}

                <label className="flex items-start gap-2.5 pt-2 text-xs text-ink-secondary cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={keepLocalCopy}
                    onChange={(e) => setKeepLocalCopy(e.target.checked)}
                    className="mt-0.5 accent-[#e59a3d] rounded"
                  />
                  <span>
                    Save original audio in this browser so you can replay the waveform and export
                    full-quality WAV clips later (including when an overnight batch finishes).
                  </span>
                </label>
              </div>
            </div>
          )}

          {/* Mode selector */}
          <div className="bg-surface border border-hairline rounded-xl p-5 space-y-3">
            <span className="text-sm font-medium text-ink block">Processing mode</span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setMode('instant')}
                className={`text-left p-4 rounded-lg border transition-colors cursor-pointer ${
                  mode === 'instant'
                    ? 'border-amber-accent bg-amber-soft'
                    : 'border-hairline bg-canvas hover:border-hairline-strong'
                }`}
              >
                <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                  <Zap className="w-4 h-4 text-amber-accent" />
                  <span>Instant review</span>
                </div>
                <p className="mt-1.5 text-xs text-ink-secondary leading-relaxed">
                  Analyzes right away in stateless mode and opens the interactive waveform as soon
                  as it finishes.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setMode('batch')}
                className={`text-left p-4 rounded-lg border transition-colors cursor-pointer ${
                  mode === 'batch'
                    ? 'border-amber-accent bg-amber-soft'
                    : 'border-hairline bg-canvas hover:border-hairline-strong'
                }`}
              >
                <div className="flex items-center gap-2 text-sm font-semibold text-ink">
                  <Moon className="w-4 h-4 text-amber-accent" />
                  <span>Overnight batch</span>
                </div>
                <p className="mt-1.5 text-xs text-ink-secondary leading-relaxed">
                  50% lower API cost. Queues asynchronously with up to a 24-hour window—check back
                  in Batch Queue.
                </p>
              </button>
            </div>
          </div>
        </div>

        {/* Right column: Context details + Submit */}
        <div className="lg:col-span-5 bg-surface border border-hairline rounded-xl p-5 space-y-4">
          <div>
            <h2 className="text-base font-semibold text-ink">Session details</h2>
            <p className="mt-0.5 text-xs text-ink-muted">
              Optional context helps focus the musical feedback.
            </p>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="jam-title" className="block text-xs font-medium text-ink-secondary">
              Session title
            </label>
            <input
              id="jam-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Tuesday night basement jam"
              className="w-full px-3 py-2 text-sm bg-canvas border border-hairline rounded-lg text-ink placeholder:text-ink-muted focus:outline-none focus:border-amber-accent transition-colors"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="jam-genre" className="block text-xs font-medium text-ink-secondary">
              Genre or feel
            </label>
            <input
              id="jam-genre"
              type="text"
              value={genre}
              onChange={(e) => setGenre(e.target.value)}
              placeholder="Funk rock, ambient synth, acoustic folk..."
              className="w-full px-3 py-2 text-sm bg-canvas border border-hairline rounded-lg text-ink placeholder:text-ink-muted focus:outline-none focus:border-amber-accent transition-colors"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="jam-instruments" className="block text-xs font-medium text-ink-secondary">
              Instruments / lineup
            </label>
            <input
              id="jam-instruments"
              type="text"
              value={instruments}
              onChange={(e) => setInstruments(e.target.value)}
              placeholder="Guitar, bass, drums, Rhodes"
              className="w-full px-3 py-2 text-sm bg-canvas border border-hairline rounded-lg text-ink placeholder:text-ink-muted focus:outline-none focus:border-amber-accent transition-colors"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="jam-focus" className="block text-xs font-medium text-ink-secondary">
              What are you listening for?
            </label>
            <textarea
              id="jam-focus"
              rows={3}
              value={focusNotes}
              onChange={(e) => setFocusNotes(e.target.value)}
              placeholder="Looking for chorus hooks, tight transitions, or riffs worth turning into a song..."
              className="w-full px-3 py-2 text-sm bg-canvas border border-hairline rounded-lg text-ink placeholder:text-ink-muted focus:outline-none focus:border-amber-accent transition-colors resize-none"
            />
          </div>

          {errorMessage && (
            <div className="p-3 rounded-lg border border-studio-red/40 bg-studio-red/10 text-xs text-studio-red leading-relaxed">
              {errorMessage}
            </div>
          )}

          {submitting && submitStep && (
            <div className="flex items-center gap-2.5 text-xs text-ink-secondary py-1">
              <Loader2 className="w-4 h-4 text-amber-accent animate-spin shrink-0" />
              <span>{submitStep}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={!originalFile || !prepared || prepBusy || submitting}
            className="w-full py-2.5 px-4 rounded-lg bg-amber-accent text-[#0e1115] font-semibold text-sm hover:bg-amber-hover transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-accent"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{mode === 'instant' ? 'Analyzing jam...' : 'Queuing batch...'}</span>
              </>
            ) : mode === 'instant' ? (
              <span>Analyze jam now</span>
            ) : (
              <>
                <Clock className="w-4 h-4" />
                <span>Queue overnight batch</span>
              </>
            )}
          </button>

          <p className="text-[11px] text-ink-muted leading-relaxed">
            Audio is sent via your local server to Gemini using your server-side API key. On a
            billing-enabled paid key, uploads are not used to train models.
          </p>
        </div>
      </form>
    </div>
  );
}
