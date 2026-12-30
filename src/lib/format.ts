import type { BatchJobState, HighlightCategory, JamReview } from '../types.ts';

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(0)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function parseTimestampToSeconds(raw: string): number {
  if (!raw) return 0;
  const cleaned = raw.trim().replace(/[^\d:.]/g, '');
  const parts = cleaned.split(':').map((p) => Number.parseFloat(p));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] ?? 0;
}

export function formatDateShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatDateTimeShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatCategoryLabel(category: HighlightCategory): string {
  switch (category) {
    case 'groove':
      return 'Groove';
    case 'melody':
      return 'Melody';
    case 'energy':
      return 'Energy';
    case 'arrangement':
      return 'Arrangement';
    case 'tone':
      return 'Tone';
    case 'hook':
      return 'Hook';
    default:
      return 'Highlight';
  }
}

export function formatIntensityLabel(intensity: 'subtle' | 'moderate' | 'peak'): string {
  switch (intensity) {
    case 'peak':
      return 'Peak moment';
    case 'moderate':
      return 'Strong pocket';
    case 'subtle':
      return 'Subtle gem';
  }
}

export function formatBatchStateLabel(state: BatchJobState): string {
  switch (state) {
    case 'JOB_STATE_QUEUED':
      return 'Queued';
    case 'JOB_STATE_PENDING':
      return 'Preparing';
    case 'JOB_STATE_RUNNING':
      return 'Analyzing';
    case 'JOB_STATE_SUCCEEDED':
      return 'Ready';
    case 'JOB_STATE_FAILED':
      return 'Failed';
    case 'JOB_STATE_CANCELLED':
      return 'Cancelled';
    case 'JOB_STATE_EXPIRED':
      return 'Expired';
    default:
      return 'Pending';
  }
}

export function isBatchActive(state: BatchJobState): boolean {
  return (
    state === 'JOB_STATE_QUEUED' ||
    state === 'JOB_STATE_PENDING' ||
    state === 'JOB_STATE_RUNNING' ||
    state === 'JOB_STATE_UNSPECIFIED'
  );
}

export function exportReviewAsMarkdown(review: JamReview): string {
  const lines: string[] = [
    `# ${review.title}`,
    '',
    `- **Recorded / Reviewed:** ${formatDateTimeShort(review.createdAt)}`,
    `- **Duration:** ${formatTime(review.audioMeta.durationSeconds)}`,
    `- **Mode:** ${review.mode === 'batch' ? 'Overnight Batch (50% off)' : 'Instant Review'}`,
  ];
  if (review.genre) lines.push(`- **Genre:** ${review.genre}`);
  if (review.instruments) lines.push(`- **Instruments:** ${review.instruments}`);
  if (review.estimatedTempoFeel) lines.push(`- **Tempo Feel:** ${review.estimatedTempoFeel}`);
  if (review.estimatedKeyOrCenter) lines.push(`- **Key / Center:** ${review.estimatedKeyOrCenter}`);

  lines.push('', '## Session Overview', '', review.summary);
  if (review.strongestArc) {
    lines.push('', `**Strongest arc:** ${review.strongestArc}`);
  }
  if (review.mixAndBalanceNotes) {
    lines.push('', `**Tone & balance notes:** ${review.mixAndBalanceNotes}`);
  }

  lines.push('', '## Highlighted Moments', '');
  for (const h of review.highlights) {
    lines.push(
      `### ${h.startTimestamp} – ${h.endTimestamp} · ${h.title}`,
      `*${formatCategoryLabel(h.category)} · ${formatIntensityLabel(h.intensity)}*`,
      '',
      h.whyItWorks,
      ''
    );
    if (h.nextStepIdea) {
      lines.push(`- **Idea to try:** ${h.nextStepIdea}`, '');
    }
  }

  if (review.musicianNotes?.trim()) {
    lines.push('## Your Notes', '', review.musicianNotes.trim(), '');
  }

  return lines.join('\n');
}

export function slugifyFilename(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'jam-clip';
}
