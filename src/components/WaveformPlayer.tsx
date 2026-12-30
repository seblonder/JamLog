import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Pause,
  Play,
  Repeat,
  RotateCcw,
  RotateCw,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { JamHighlight } from '../types.ts';
import { formatTime } from '../lib/format.ts';

interface WaveformPlayerProps {
  audioUrl: string | null;
  peaks: number[];
  durationSeconds: number;
  highlights: JamHighlight[];
  activeHighlightId: string | null;
  loopHighlight: boolean;
  onToggleLoop: () => void;
  onSelectHighlight: (highlight: JamHighlight, shouldPlay?: boolean) => void;
  seekRequest: { seconds: number; nonce: number; autoPlay?: boolean } | null;
  onAttachAudio?: () => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25];

export function WaveformPlayer({
  audioUrl,
  peaks,
  durationSeconds,
  highlights,
  activeHighlightId,
  loopHighlight,
  onToggleLoop,
  onSelectHighlight,
  seekRequest,
  onAttachAudio,
}: WaveformPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [actualDuration, setActualDuration] = useState(durationSeconds);
  const [volume, setVolume] = useState(0.9);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [canvasWidth, setCanvasWidth] = useState(800);

  const effectiveDuration = Math.max(0.1, actualDuration || durationSeconds || 0.1);
  const activeHighlight = highlights.find((h) => h.id === activeHighlightId) ?? null;

  useEffect(() => {
    setActualDuration(durationSeconds);
  }, [durationSeconds]);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
  }, [audioUrl]);

  // Measure responsive canvas container
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setCanvasWidth(Math.max(240, Math.floor(entry.contentRect.width)));
      }
    });
    observer.observe(el);
    setCanvasWidth(Math.max(240, Math.floor(el.clientWidth)));
    return () => observer.disconnect();
  }, []);

  // Apply volume/mute/rate to audio element
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = isMuted ? 0 : volume;
    audio.playbackRate = playbackRate;
  }, [volume, isMuted, playbackRate, audioUrl]);

  // Handle jump-to-timestamp requests from highlight cards
  useEffect(() => {
    if (!seekRequest) return;
    const audio = audioRef.current;
    const clamped = Math.max(0, Math.min(effectiveDuration, seekRequest.seconds));
    setCurrentTime(clamped);
    if (audio && audioUrl) {
      audio.currentTime = clamped;
      if (seekRequest.autoPlay) {
        void audio.play().catch(() => {});
      }
    }
  }, [seekRequest, effectiveDuration, audioUrl]);

  // Smooth animation loop for playhead + highlight looping
  useEffect(() => {
    let rafId = 0;
    const tick = () => {
      const audio = audioRef.current;
      if (audio && !audio.paused) {
        if (loopHighlight && activeHighlight && audio.currentTime >= activeHighlight.endSeconds) {
          audio.currentTime = activeHighlight.startSeconds;
        }
        setCurrentTime(audio.currentTime);
        rafId = requestAnimationFrame(tick);
      }
    };
    if (isPlaying) {
      rafId = requestAnimationFrame(tick);
    }
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, loopHighlight, activeHighlight]);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !audioUrl) return;
    if (audio.paused) {
      void audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  }, [audioUrl]);

  const skipBy = useCallback(
    (delta: number) => {
      const audio = audioRef.current;
      if (!audio || !audioUrl) return;
      const next = Math.max(0, Math.min(effectiveDuration, audio.currentTime + delta));
      audio.currentTime = next;
      setCurrentTime(next);
    },
    [audioUrl, effectiveDuration]
  );

  // Spacebar play/pause when not typing in an input
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space' && audioUrl) {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [togglePlay, audioUrl]);

  // Draw crisp retina waveform with highlight bands
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const height = 112;
    canvas.width = canvasWidth * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${canvasWidth}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, canvasWidth, height);

    // Subtle center baseline
    ctx.fillStyle = '#262d3b';
    ctx.fillRect(0, height / 2 - 0.5, canvasWidth, 1);

    // Highlight region bands behind bars
    for (const h of highlights) {
      const x1 = (h.startSeconds / effectiveDuration) * canvasWidth;
      const x2 = (h.endSeconds / effectiveDuration) * canvasWidth;
      const width = Math.max(3, x2 - x1);
      const isActive = h.id === activeHighlightId;
      ctx.fillStyle = isActive ? 'rgba(229, 154, 61, 0.22)' : 'rgba(229, 154, 61, 0.09)';
      ctx.fillRect(x1, 6, width, height - 12);

      // Subtle top marker line
      ctx.fillStyle = isActive ? '#e59a3d' : 'rgba(229, 154, 61, 0.55)';
      ctx.fillRect(x1, 6, width, isActive ? 3 : 2);
    }

    // Waveform peak bars
    const bars = peaks.length > 0 ? peaks : Array.from({ length: 160 }, (_, i) => 0.12 + 0.1 * Math.abs(Math.sin(i * 0.21)));
    const step = canvasWidth / bars.length;
    const barWidth = Math.max(1.5, Math.min(3.5, step - 1.5));
    const progressX = (currentTime / effectiveDuration) * canvasWidth;

    for (let i = 0; i < bars.length; i++) {
      const x = i * step + (step - barWidth) / 2;
      const barCenterTime = ((i + 0.5) / bars.length) * effectiveDuration;
      const inActiveHighlight =
        activeHighlight &&
        barCenterTime >= activeHighlight.startSeconds &&
        barCenterTime <= activeHighlight.endSeconds;
      const inAnyHighlight = highlights.some(
        (h) => barCenterTime >= h.startSeconds && barCenterTime <= h.endSeconds
      );

      const amp = Math.max(0.06, bars[i]);
      const barHeight = Math.max(4, amp * (height - 28));
      const y = (height - barHeight) / 2;

      if (x <= progressX) {
        ctx.fillStyle = '#e59a3d';
      } else if (inActiveHighlight) {
        ctx.fillStyle = '#c98838';
      } else if (inAnyHighlight) {
        ctx.fillStyle = '#6f6556';
      } else {
        ctx.fillStyle = '#384152';
      }
      ctx.beginPath();
      ctx.roundRect(x, y, barWidth, barHeight, 1.5);
      ctx.fill();
    }

    // Hover preview line
    if (hoverTime !== null) {
      const hx = (hoverTime / effectiveDuration) * canvasWidth;
      ctx.fillStyle = 'rgba(241, 243, 245, 0.28)';
      ctx.fillRect(hx, 0, 1, height);
    }

    // Playhead
    const px = Math.max(0, Math.min(canvasWidth - 2, progressX));
    ctx.fillStyle = '#f1f3f5';
    ctx.fillRect(px, 0, 2, height);
  }, [canvasWidth, peaks, highlights, activeHighlightId, activeHighlight, currentTime, effectiveDuration, hoverTime]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const clickedTime = ratio * effectiveDuration;
    setCurrentTime(clickedTime);

    const audio = audioRef.current;
    if (audio && audioUrl) {
      audio.currentTime = clickedTime;
    }

    const matchingHighlight = highlights.find(
      (h) => clickedTime >= h.startSeconds && clickedTime <= h.endSeconds
    );
    if (matchingHighlight) {
      onSelectHighlight(matchingHighlight, false);
    }
  };

  const handleCanvasMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setHoverTime(ratio * effectiveDuration);
  };

  return (
    <div className="bg-surface border border-hairline rounded-xl p-5 space-y-4">
      {audioUrl && (
        <audio
          ref={audioRef}
          src={audioUrl}
          preload="metadata"
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnded={() => setIsPlaying(false)}
          onLoadedMetadata={(e) => {
            const dur = e.currentTarget.duration;
            if (Number.isFinite(dur) && dur > 0) setActualDuration(dur);
          }}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        />
      )}

      {/* Waveform timeline */}
      <div ref={containerRef} className="relative w-full">
        <canvas
          ref={canvasRef}
          onClick={handleCanvasClick}
          onMouseMove={handleCanvasMove}
          onMouseLeave={() => setHoverTime(null)}
          className={`block w-full rounded-lg ${audioUrl ? 'cursor-pointer' : 'cursor-default opacity-80'}`}
          aria-label="Audio waveform timeline with highlighted moments"
        />

        {/* Time scale */}
        <div className="mt-2 flex items-center justify-between text-xs font-mono tabular-nums text-ink-muted">
          <span>{formatTime(currentTime)}</span>
          <span className="text-ink-secondary">
            {hoverTime !== null
              ? formatTime(hoverTime)
              : activeHighlight
                ? `${activeHighlight.startTimestamp} – ${activeHighlight.endTimestamp} · ${activeHighlight.title}`
                : `${highlights.length} highlight${highlights.length === 1 ? '' : 's'} marked`}
          </span>
          <span>{formatTime(effectiveDuration)}</span>
        </div>
      </div>

      {/* Transport bar */}
      <div className="pt-3 border-t border-hairline flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => skipBy(-5)}
            disabled={!audioUrl}
            aria-label="Skip back 5 seconds"
            className="h-9 w-9 inline-flex items-center justify-center rounded-lg border border-hairline text-ink-secondary hover:text-ink hover:border-hairline-strong transition-colors disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-amber-accent"
          >
            <RotateCcw className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={togglePlay}
            disabled={!audioUrl}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="h-10 px-5 inline-flex items-center gap-2 rounded-lg bg-amber-accent text-[#0e1115] font-semibold text-sm hover:bg-amber-hover transition-colors disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-accent"
          >
            {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
            <span>{isPlaying ? 'Pause' : 'Play'}</span>
          </button>

          <button
            type="button"
            onClick={() => skipBy(5)}
            disabled={!audioUrl}
            aria-label="Skip forward 5 seconds"
            className="h-9 w-9 inline-flex items-center justify-center rounded-lg border border-hairline text-ink-secondary hover:text-ink hover:border-hairline-strong transition-colors disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-amber-accent"
          >
            <RotateCw className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onToggleLoop}
            disabled={!audioUrl || !activeHighlight}
            className={`h-9 px-3 inline-flex items-center gap-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-amber-accent ${
              loopHighlight && activeHighlight
                ? 'border-amber-accent text-amber-accent bg-amber-soft'
                : 'border-hairline text-ink-secondary hover:text-ink hover:border-hairline-strong'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
            <span>Loop section</span>
          </button>
        </div>

        <div className="flex items-center gap-4">
          {!audioUrl && onAttachAudio && (
            <button
              type="button"
              onClick={onAttachAudio}
              className="h-9 px-3.5 rounded-lg border border-hairline-strong text-xs font-medium text-ink hover:border-amber-accent hover:text-amber-accent transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Attach audio file to listen
            </button>
          )}

          {/* Speed selector */}
          <div className="flex items-center gap-1 bg-canvas border border-hairline rounded-lg p-0.5">
            {SPEED_OPTIONS.map((rate) => (
              <button
                key={rate}
                type="button"
                onClick={() => setPlaybackRate(rate)}
                className={`px-2 py-1 text-xs font-mono tabular-nums rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  playbackRate === rate
                    ? 'bg-surface-raised text-ink font-medium'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                {rate}x
              </button>
            ))}
          </div>

          {/* Volume */}
          <div className="hidden sm:flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsMuted((m) => !m)}
              aria-label={isMuted ? 'Unmute' : 'Mute'}
              className="text-ink-secondary hover:text-ink transition-colors cursor-pointer"
            >
              {isMuted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={isMuted ? 0 : volume}
              onChange={(e) => {
                setVolume(Number(e.target.value));
                if (isMuted) setIsMuted(false);
              }}
              aria-label="Playback volume"
              className="studio-slider w-20"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
