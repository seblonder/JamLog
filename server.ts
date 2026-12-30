import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { GoogleGenAI, JobState } from '@google/genai';
import type {
  AudioMetadataSummary,
  BatchJobRecord,
  BatchJobState,
  HighlightCategory,
  JamAnalysisPayload,
  JamHighlight,
  JamReview,
} from './src/types.ts';

const PORT = Number(process.env.PORT || 3000);
const MODEL_NAME = 'gemini-helium';
const MAX_UPLOAD_MB = 150;
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
const INLINE_AUDIO_LIMIT_BYTES = 10 * 1024 * 1024; // 10 MB inline base64; larger files use Gemini Files API

const DATA_DIR = path.resolve(process.cwd(), 'data');
const UPLOAD_DIR = path.resolve(process.cwd(), 'uploads');
const STORE_FILE = path.resolve(DATA_DIR, 'store.json');

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/x-m4a',
  'audio/m4a',
  'audio/aac',
  'audio/ogg',
  'audio/flac',
  'audio/x-flac',
  'audio/webm',
]);

const ALLOWED_EXTENSIONS = new Set([
  '.wav',
  '.mp3',
  '.m4a',
  '.mp4',
  '.aac',
  '.ogg',
  '.oga',
  '.flac',
  '.webm',
]);

const VALID_CATEGORIES = new Set<HighlightCategory>([
  'groove',
  'melody',
  'energy',
  'arrangement',
  'tone',
  'hook',
]);

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{8,80}$/;

interface LocalStoreData {
  reviews: JamReview[];
  batches: BatchJobRecord[];
}

function safeResolveInside(baseDir: string, targetName: string): string {
  const resolved = path.resolve(baseDir, path.basename(targetName));
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid storage path.');
  }
  return resolved;
}

async function ensureDirectories(): Promise<void> {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  await fsp.mkdir(UPLOAD_DIR, { recursive: true });
}

async function readStore(): Promise<LocalStoreData> {
  await ensureDirectories();
  try {
    const raw = await fsp.readFile(STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalStoreData>;
    return {
      reviews: Array.isArray(parsed.reviews) ? parsed.reviews : [],
      batches: Array.isArray(parsed.batches) ? parsed.batches : [],
    };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { reviews: [], batches: [] };
    }
    throw err;
  }
}

let writeQueue: Promise<void> = Promise.resolve();

function writeStore(updater: (current: LocalStoreData) => LocalStoreData): Promise<LocalStoreData> {
  let result: LocalStoreData = { reviews: [], batches: [] };
  writeQueue = writeQueue
    .catch(() => {})
    .then(async () => {
      const current = await readStore();
      result = updater(current);
      const tmpPath = safeResolveInside(DATA_DIR, `store.${crypto.randomUUID()}.tmp`);
      await fsp.writeFile(tmpPath, JSON.stringify(result, null, 2), 'utf8');
      await fsp.rename(tmpPath, STORE_FILE);
    });
  return writeQueue.then(() => result);
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    const err = new Error(
      'GEMINI_API_KEY is not configured on the server. Add it to your .env file (or Settings > Secrets) and restart.'
    );
    (err as Error & { status?: number }).status = 503;
    throw err;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function normalizeMimeType(rawMime: string, originalName: string): string {
  const lower = (rawMime || '').toLowerCase().split(';')[0].trim();
  if (lower === 'audio/x-wav' || lower === 'audio/wave') return 'audio/wav';
  if (lower === 'audio/mp3') return 'audio/mpeg';
  if (lower === 'audio/x-m4a' || lower === 'audio/m4a') return 'audio/mp4';
  if (lower === 'audio/x-flac') return 'audio/flac';
  if (ALLOWED_AUDIO_MIMES.has(lower)) return lower;

  const ext = path.extname(originalName || '').toLowerCase();
  switch (ext) {
    case '.wav':
      return 'audio/wav';
    case '.mp3':
      return 'audio/mpeg';
    case '.m4a':
    case '.mp4':
      return 'audio/mp4';
    case '.aac':
      return 'audio/aac';
    case '.ogg':
    case '.oga':
      return 'audio/ogg';
    case '.flac':
      return 'audio/flac';
    case '.webm':
      return 'audio/webm';
    default:
      return 'audio/wav';
  }
}

function formatDuration(seconds: number): string {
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

function parseTimestamp(raw: string): number {
  const cleaned = String(raw || '').trim().replace(/[^\d:.]/g, '');
  const parts = cleaned.split(':').map((p) => Number.parseFloat(p));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return parts[0] ?? 0;
}

const SYSTEM_INSTRUCTION = `You are an experienced, honest music producer and bandleader reviewing raw jam session recordings.
Your job is to listen closely to the full audio, identify the genuinely strongest musical moments, give accurate start/end timestamps, and explain specifically WHY each moment works and what the musicians could build from it.

Guidelines:
- Be concrete and musical: mention groove lock-in, rhythmic push/pull, melody/hook shapes, call-and-response, harmonic surprises, tension and release, dynamic swells, tone/texture, and memorable riffs.
- Skip empty noodling, tuning, and silence unless leading into a great drop.
- Keep timestamps strictly within 0:00 and the recording's actual total duration.
- For jams under 5 minutes, return 3 to 5 strong highlights. For longer jams, return 5 to 12 highlights spread across the whole session.
- Always pair startTimestamp/endTimestamp (M:SS or H:MM:SS) with accurate numeric startSeconds/endSeconds.
- Write in plain, warm, constructive musician-to-musician language without hype or filler.`;

function buildUserPrompt(meta: {
  title: string;
  genre: string;
  instruments: string;
  focusNotes: string;
  durationSeconds: number;
}): string {
  const lines = [
    `Review this jam session recording titled "${meta.title}".`,
    `Total recording duration: ${formatDuration(meta.durationSeconds)} (${Math.round(meta.durationSeconds)} seconds).`,
  ];
  if (meta.genre) lines.push(`Style / genre: ${meta.genre}`);
  if (meta.instruments) lines.push(`Instruments / lineup: ${meta.instruments}`);
  if (meta.focusNotes) lines.push(`What to pay extra attention to: ${meta.focusNotes}`);
  lines.push(
    'Return strictly valid JSON matching the requested schema with an overall summary, vibe, tempo feel, estimated key/tonal center, strongest musical arc, tone/balance notes, and timestamped highlights.'
  );
  return lines.join('\n');
}

const INTERACTIONS_JSON_SCHEMA = {
  type: 'object',
  properties: {
    summary: {
      type: 'string',
      description: 'Concise 2-4 sentence overview of how the jam develops and its overall strengths.',
    },
    overallVibe: {
      type: 'string',
      description: 'Short 3-6 word description of the mood or character of the session.',
    },
    estimatedTempoFeel: {
      type: 'string',
      description: 'Approximate BPM range and rhythmic feel (e.g. "~92 BPM, laid-back swing").',
    },
    estimatedKeyOrCenter: {
      type: 'string',
      description: 'Estimated tonal center or key feel if audible (e.g. "E minor / Dorian").',
    },
    strongestArc: {
      type: 'string',
      description: '1-2 sentences describing the best energy build, transition, or peak stretch.',
    },
    mixAndBalanceNotes: {
      type: 'string',
      description: '1-2 practical notes on balance, tone, room sound, or playing clarity.',
    },
    highlights: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description: 'Short memorable name for this moment (e.g. "Half-time snare pocket").',
          },
          startTimestamp: {
            type: 'string',
            description: 'Start timestamp in M:SS or H:MM:SS format.',
          },
          endTimestamp: {
            type: 'string',
            description: 'End timestamp in M:SS or H:MM:SS format.',
          },
          startSeconds: {
            type: 'number',
            description: 'Start offset in seconds from 0.',
          },
          endSeconds: {
            type: 'number',
            description: 'End offset in seconds from 0.',
          },
          category: {
            type: 'string',
            enum: ['groove', 'melody', 'energy', 'arrangement', 'tone', 'hook'],
          },
          intensity: {
            type: 'string',
            enum: ['subtle', 'moderate', 'peak'],
          },
          whyItWorks: {
            type: 'string',
            description: '2-3 specific sentences explaining why this section stands out musically.',
          },
          nextStepIdea: {
            type: 'string',
            description: '1 practical suggestion for turning this moment into a song part or tighter take.',
          },
        },
        required: [
          'title',
          'startTimestamp',
          'endTimestamp',
          'startSeconds',
          'endSeconds',
          'category',
          'intensity',
          'whyItWorks',
          'nextStepIdea',
        ],
      },
    },
  },
  required: [
    'summary',
    'overallVibe',
    'estimatedTempoFeel',
    'estimatedKeyOrCenter',
    'strongestArc',
    'mixAndBalanceNotes',
    'highlights',
  ],
};

// Gemini Developer Batch API JSONL uses OpenAPI uppercase schema type names
const BATCH_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    summary: { type: 'STRING' },
    overallVibe: { type: 'STRING' },
    estimatedTempoFeel: { type: 'STRING' },
    estimatedKeyOrCenter: { type: 'STRING' },
    strongestArc: { type: 'STRING' },
    mixAndBalanceNotes: { type: 'STRING' },
    highlights: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          startTimestamp: { type: 'STRING' },
          endTimestamp: { type: 'STRING' },
          startSeconds: { type: 'NUMBER' },
          endSeconds: { type: 'NUMBER' },
          category: {
            type: 'STRING',
            enum: ['groove', 'melody', 'energy', 'arrangement', 'tone', 'hook'],
          },
          intensity: {
            type: 'STRING',
            enum: ['subtle', 'moderate', 'peak'],
          },
          whyItWorks: { type: 'STRING' },
          nextStepIdea: { type: 'STRING' },
        },
        required: [
          'title',
          'startTimestamp',
          'endTimestamp',
          'startSeconds',
          'endSeconds',
          'category',
          'intensity',
          'whyItWorks',
          'nextStepIdea',
        ],
      },
    },
  },
  required: [
    'summary',
    'overallVibe',
    'estimatedTempoFeel',
    'estimatedKeyOrCenter',
    'strongestArc',
    'mixAndBalanceNotes',
    'highlights',
  ],
};

function parseAnalysisJson(rawText: string, durationSeconds: number): JamAnalysisPayload {
  let cleaned = (rawText || '').trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  const parsed = JSON.parse(cleaned) as Partial<JamAnalysisPayload>;
  const safeDuration = Math.max(1, durationSeconds || 3600);

  const rawHighlights = Array.isArray(parsed.highlights) ? parsed.highlights : [];
  const normalizedHighlights = rawHighlights
    .map((h) => {
      let startSec = Number.isFinite(h?.startSeconds)
        ? Number(h.startSeconds)
        : parseTimestamp(h?.startTimestamp ?? '0:00');
      let endSec = Number.isFinite(h?.endSeconds)
        ? Number(h.endSeconds)
        : parseTimestamp(h?.endTimestamp ?? '0:30');

      startSec = Math.max(0, Math.min(safeDuration - 1, startSec));
      endSec = Math.max(startSec + 2, Math.min(safeDuration, endSec));

      const catRaw = String(h?.category || 'groove').toLowerCase() as HighlightCategory;
      const category: HighlightCategory = VALID_CATEGORIES.has(catRaw) ? catRaw : 'groove';

      const intRaw = String(h?.intensity || 'moderate').toLowerCase();
      const intensity: 'subtle' | 'moderate' | 'peak' =
        intRaw === 'peak' || intRaw === 'subtle' ? intRaw : 'moderate';

      return {
        title: String(h?.title || 'Standout moment').slice(0, 120),
        startTimestamp: formatDuration(startSec),
        endTimestamp: formatDuration(endSec),
        startSeconds: Number(startSec.toFixed(1)),
        endSeconds: Number(endSec.toFixed(1)),
        category,
        intensity,
        whyItWorks: String(h?.whyItWorks || '').trim(),
        nextStepIdea: String(h?.nextStepIdea || '').trim(),
      };
    })
    .filter((h) => h.whyItWorks.length > 0)
    .sort((a, b) => a.startSeconds - b.startSeconds);

  return {
    summary: String(parsed.summary || 'Session reviewed successfully.').trim(),
    overallVibe: String(parsed.overallVibe || 'Open jam').trim(),
    estimatedTempoFeel: String(parsed.estimatedTempoFeel || 'Variable / organic feel').trim(),
    estimatedKeyOrCenter: String(parsed.estimatedKeyOrCenter || 'Unconfirmed').trim(),
    strongestArc: String(parsed.strongestArc || '').trim(),
    mixAndBalanceNotes: String(parsed.mixAndBalanceNotes || '').trim(),
    highlights: normalizedHighlights,
  };
}

function buildReviewRecord(
  payload: JamAnalysisPayload,
  params: {
    id?: string;
    title: string;
    mode: 'instant' | 'batch';
    genre: string;
    instruments: string;
    focusNotes: string;
    audioMeta: AudioMetadataSummary;
  }
): JamReview {
  const highlights: JamHighlight[] = payload.highlights.map((h) => ({
    ...h,
    id: crypto.randomUUID(),
  }));

  return {
    id: params.id ?? crypto.randomUUID(),
    title: params.title,
    createdAt: new Date().toISOString(),
    mode: params.mode,
    model: MODEL_NAME,
    genre: params.genre,
    instruments: params.instruments,
    focusNotes: params.focusNotes,
    musicianNotes: '',
    audioMeta: params.audioMeta,
    summary: payload.summary,
    overallVibe: payload.overallVibe,
    estimatedTempoFeel: payload.estimatedTempoFeel,
    estimatedKeyOrCenter: payload.estimatedKeyOrCenter,
    strongestArc: payload.strongestArc,
    mixAndBalanceNotes: payload.mixAndBalanceNotes,
    highlights,
  };
}

async function waitForFileActive(ai: GoogleGenAI, fileName: string): Promise<{ uri: string; mimeType: string }> {
  const deadline = Date.now() + 120_000;
  let fileInfo = await ai.files.get({ name: fileName });
  while (fileInfo.state === 'PROCESSING') {
    if (Date.now() > deadline) {
      throw new Error('Timed out waiting for uploaded audio to finish preparing.');
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
    fileInfo = await ai.files.get({ name: fileName });
  }
  if (fileInfo.state === 'FAILED') {
    throw new Error('Audio processing failed on the API side. Try converting to WAV or MP3.');
  }
  if (!fileInfo.uri) {
    throw new Error('Uploaded audio did not return a valid file URI.');
  }
  return {
    uri: fileInfo.uri,
    mimeType: fileInfo.mimeType || 'audio/wav',
  };
}

function parseMetaFromBody(body: Record<string, unknown>, file: Express.Multer.File) {
  const sanitizeText = (val: unknown, maxLen: number): string =>
    typeof val === 'string' ? val.trim().slice(0, maxLen) : '';

  const numOr = (val: unknown, fallback: number): number => {
    const parsed = Number(val);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
  };

  let peaks: number[] = [];
  if (typeof body.peaks === 'string' && body.peaks.length < 15_000) {
    try {
      const parsedPeaks = JSON.parse(body.peaks) as unknown;
      if (Array.isArray(parsedPeaks)) {
        peaks = parsedPeaks
          .slice(0, 300)
          .map((n) => Math.max(0, Math.min(1, Number(n) || 0)));
      }
    } catch {
      peaks = [];
    }
  }

  const originalFileName = sanitizeText(body.originalFileName, 180) || file.originalname || 'jam.wav';
  const title =
    sanitizeText(body.title, 120) ||
    originalFileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() ||
    'Untitled Jam';

  const uploadedMimeType = normalizeMimeType(file.mimetype, file.originalname);

  const audioMeta: AudioMetadataSummary = {
    originalFileName,
    originalSizeBytes: numOr(body.originalSizeBytes, file.size),
    originalSampleRate: numOr(body.originalSampleRate, 44100),
    originalChannels: numOr(body.originalChannels, 2),
    uploadedSizeBytes: file.size,
    uploadedSampleRate: numOr(body.uploadedSampleRate, 16000),
    uploadedChannels: numOr(body.uploadedChannels, 1),
    uploadedMimeType,
    durationSeconds: numOr(body.durationSeconds, 0),
    resampledInBrowser: body.resampledInBrowser === 'true',
    peaks,
  };

  return {
    title,
    genre: sanitizeText(body.genre, 100),
    instruments: sanitizeText(body.instruments, 160),
    focusNotes: sanitizeText(body.focusNotes, 500),
    audioMeta,
  };
}

function mapJobState(state: JobState | string | undefined): BatchJobState {
  switch (state) {
    case JobState.JOB_STATE_QUEUED:
    case 'JOB_STATE_QUEUED':
      return 'JOB_STATE_QUEUED';
    case JobState.JOB_STATE_PENDING:
    case 'JOB_STATE_PENDING':
      return 'JOB_STATE_PENDING';
    case JobState.JOB_STATE_RUNNING:
    case 'JOB_STATE_RUNNING':
      return 'JOB_STATE_RUNNING';
    case JobState.JOB_STATE_SUCCEEDED:
    case 'JOB_STATE_SUCCEEDED':
      return 'JOB_STATE_SUCCEEDED';
    case JobState.JOB_STATE_FAILED:
    case 'JOB_STATE_FAILED':
      return 'JOB_STATE_FAILED';
    case JobState.JOB_STATE_CANCELLED:
    case 'JOB_STATE_CANCELLED':
      return 'JOB_STATE_CANCELLED';
    case JobState.JOB_STATE_EXPIRED:
    case 'JOB_STATE_EXPIRED':
      return 'JOB_STATE_EXPIRED';
    default:
      return 'JOB_STATE_UNSPECIFIED';
  }
}

async function unlinkSafe(filePath: string | undefined): Promise<void> {
  if (!filePath) return;
  try {
    await fsp.unlink(filePath);
  } catch {
    // Ignore missing temp files
  }
}

function formatApiError(err: unknown): { status: number; message: string } {
  const anyErr = err as { status?: number; statusCode?: number; message?: string };
  const status = anyErr?.status || anyErr?.statusCode || 500;
  const rawMessage = anyErr?.message || 'Unexpected server error while contacting Gemini.';

  if (rawMessage.includes('API_KEY_INVALID') || status === 400 && rawMessage.toLowerCase().includes('api key')) {
    return {
      status: 400,
      message: 'Your GEMINI_API_KEY appears invalid. Check Settings > Secrets or your local .env file.',
    };
  }
  if (rawMessage.includes('PERMISSION_DENIED') || status === 403) {
    return {
      status: 403,
      message: 'Permission denied by the Gemini API. Verify your API key and billing tier in Settings > Secrets.',
    };
  }
  if (rawMessage.includes('RESOURCE_EXHAUSTED') || status === 429) {
    return {
      status: 429,
      message: 'Rate limit or quota reached. Wait a moment or check your billing-enabled API key in Settings > Secrets.',
    };
  }
  return {
    status: status >= 400 && status < 600 ? status : 500,
    message: rawMessage.slice(0, 400),
  };
}

function extractTextFromGenerateContentResponse(resp: Record<string, unknown> | undefined): string {
  if (!resp) return '';
  const candidates = resp.candidates as
    | Array<{ content?: { parts?: Array<{ text?: string }> } }>
    | undefined;
  const parts = candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
    .trim();
}

async function startServer(): Promise<void> {
  await ensureDirectories();

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, UPLOAD_DIR);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '.wav';
      cb(null, `upload-${crypto.randomUUID()}${safeExt}`);
    },
  });

  const upload = multer({
    storage,
    limits: { fileSize: MAX_UPLOAD_BYTES },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const mime = (file.mimetype || '').toLowerCase().split(';')[0].trim();
      if (ALLOWED_AUDIO_MIMES.has(mime) || ALLOWED_EXTENSIONS.has(ext)) {
        cb(null, true);
      } else {
        cb(new Error('Unsupported audio format. Please upload WAV, MP3, M4A, AAC, OGG, FLAC, or WEBM.'));
      }
    },
  });

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/config', (_req: Request, res: Response) => {
    res.json({
      apiKeyConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      model: MODEL_NAME,
      maxUploadMb: MAX_UPLOAD_MB,
      storageLocation: 'data/store.json',
    });
  });

  app.get('/api/reviews', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const store = await readStore();
      res.json({ reviews: store.reviews });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/reviews/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { id } = req.params;
      if (!VALID_ID_REGEX.test(id)) {
        res.status(400).json({ error: 'Invalid review ID.' });
        return;
      }
      const store = await readStore();
      const found = store.reviews.find((r) => r.id === id);
      if (!found) {
        res.status(404).json({ error: 'Review not found.' });
        return;
      }
      res.json({ review: found });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/reviews/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { id } = req.params;
      if (!VALID_ID_REGEX.test(id)) {
        res.status(400).json({ error: 'Invalid review ID.' });
        return;
      }
      const body = req.body as { title?: unknown; musicianNotes?: unknown };
      let updatedReview: JamReview | null = null;
      await writeStore((store) => {
        const idx = store.reviews.findIndex((r) => r.id === id);
        if (idx === -1) return store;
        const current = store.reviews[idx];
        updatedReview = {
          ...current,
          title:
            typeof body.title === 'string' && body.title.trim()
              ? body.title.trim().slice(0, 120)
              : current.title,
          musicianNotes:
            typeof body.musicianNotes === 'string'
              ? body.musicianNotes.slice(0, 5000)
              : current.musicianNotes,
        };
        const reviews = [...store.reviews];
        reviews[idx] = updatedReview;
        return { ...store, reviews };
      });
      if (!updatedReview) {
        res.status(404).json({ error: 'Review not found.' });
        return;
      }
      res.json({ review: updatedReview });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/reviews/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { id } = req.params;
      if (!VALID_ID_REGEX.test(id)) {
        res.status(400).json({ error: 'Invalid review ID.' });
        return;
      }
      let removed = false;
      await writeStore((store) => {
        const nextReviews = store.reviews.filter((r) => r.id !== id);
        removed = nextReviews.length !== store.reviews.length;
        return { ...store, reviews: nextReviews };
      });
      if (!removed) {
        res.status(404).json({ error: 'Review not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/analyze/instant',
    upload.single('audio'),
    async (req: Request, res: Response) => {
      const tempPath = req.file?.path;
      let remoteFileName: string | undefined;

      try {
        if (!req.file || !tempPath) {
          res.status(400).json({ error: 'No audio file was received.' });
          return;
        }

        const ai = getGeminiClient();
        const meta = parseMetaFromBody(req.body as Record<string, unknown>, req.file);
        const promptText = buildUserPrompt({
          title: meta.title,
          genre: meta.genre,
          instruments: meta.instruments,
          focusNotes: meta.focusNotes,
          durationSeconds: meta.audioMeta.durationSeconds,
        });

        let audioBlock: {
          type: 'audio';
          mime_type: 'audio/wav' | 'audio/mp3' | 'audio/aiff' | 'audio/aac' | 'audio/ogg' | 'audio/flac' | 'audio/mpeg' | 'audio/mp4' | 'audio/webm';
          data?: string;
          uri?: string;
        };

        const safeMime = meta.audioMeta.uploadedMimeType as typeof audioBlock.mime_type;

        if (req.file.size <= INLINE_AUDIO_LIMIT_BYTES) {
          const audioBytes = await fsp.readFile(tempPath);
          audioBlock = {
            type: 'audio',
            mime_type: safeMime,
            data: audioBytes.toString('base64'),
          };
        } else {
          const uploaded = await ai.files.upload({
            file: tempPath,
            config: {
              mimeType: meta.audioMeta.uploadedMimeType,
              displayName: meta.title.slice(0, 80),
            },
          });
          if (!uploaded.name) {
            throw new Error('Failed to upload audio file for analysis.');
          }
          remoteFileName = uploaded.name;
          const activeFile = await waitForFileActive(ai, uploaded.name);
          audioBlock = {
            type: 'audio',
            mime_type: activeFile.mimeType as typeof audioBlock.mime_type,
            uri: activeFile.uri,
          };
        }

        const interaction = await ai.interactions.create({
          model: MODEL_NAME,
          system_instruction: SYSTEM_INSTRUCTION,
          input: [
            audioBlock,
            {
              type: 'text',
              text: promptText,
            },
          ],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: INTERACTIONS_JSON_SCHEMA,
          },
          store: false,
        });

        const outputText = interaction.output_text?.trim();
        if (!outputText) {
          throw new Error('The model returned an empty review. Try a shorter clip or different audio format.');
        }

        const payload = parseAnalysisJson(outputText, meta.audioMeta.durationSeconds);
        const review = buildReviewRecord(payload, {
          title: meta.title,
          mode: 'instant',
          genre: meta.genre,
          instruments: meta.instruments,
          focusNotes: meta.focusNotes,
          audioMeta: meta.audioMeta,
        });

        await writeStore((store) => ({
          ...store,
          reviews: [review, ...store.reviews],
        }));

        res.json({ review });
      } catch (err) {
        const { status, message } = formatApiError(err);
        res.status(status).json({ error: message });
      } finally {
        await unlinkSafe(tempPath);
        if (remoteFileName) {
          try {
            const ai = getGeminiClient();
            await ai.files.delete({ name: remoteFileName });
          } catch {
            // Remote file cleanup is best-effort
          }
        }
      }
    }
  );

  app.get('/api/batches', async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const store = await readStore();
      res.json({ batches: store.batches });
    } catch (err) {
      next(err);
    }
  });

  app.post(
    '/api/batches/submit',
    upload.single('audio'),
    async (req: Request, res: Response) => {
      const tempAudioPath = req.file?.path;
      let tempJsonlPath: string | undefined;

      try {
        if (!req.file || !tempAudioPath) {
          res.status(400).json({ error: 'No audio file was received.' });
          return;
        }

        const ai = getGeminiClient();
        const meta = parseMetaFromBody(req.body as Record<string, unknown>, req.file);
        const jobId = crypto.randomUUID();

        // 1. Upload audio file to Gemini Files API so large jams work cleanly in Batch API
        const uploadedAudio = await ai.files.upload({
          file: tempAudioPath,
          config: {
            mimeType: meta.audioMeta.uploadedMimeType,
            displayName: meta.title.slice(0, 80),
          },
        });
        if (!uploadedAudio.name) {
          throw new Error('Failed to upload audio file for batch processing.');
        }

        const activeAudio = await waitForFileActive(ai, uploadedAudio.name);

        // 2. Build JSONL request referencing the uploaded audio file URI
        const promptText = buildUserPrompt({
          title: meta.title,
          genre: meta.genre,
          instruments: meta.instruments,
          focusNotes: meta.focusNotes,
          durationSeconds: meta.audioMeta.durationSeconds,
        });

        const jsonlEntry = {
          key: `jam-${jobId}`,
          request: {
            system_instruction: {
              parts: [{ text: SYSTEM_INSTRUCTION }],
            },
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    file_data: {
                      file_uri: activeAudio.uri,
                      mime_type: activeAudio.mimeType,
                    },
                  },
                  {
                    text: promptText,
                  },
                ],
              },
            ],
            generationConfig: {
              responseMimeType: 'application/json',
              responseSchema: BATCH_RESPONSE_SCHEMA,
            },
          },
        };

        tempJsonlPath = safeResolveInside(UPLOAD_DIR, `batch-${jobId}.jsonl`);
        await fsp.writeFile(tempJsonlPath, JSON.stringify(jsonlEntry) + '\n', 'utf8');

        // 3. Upload JSONL manifest and create the Batch job (50% discount, up to 24h turnaround)
        const uploadedJsonl = await ai.files.upload({
          file: tempJsonlPath,
          config: {
            mimeType: 'application/jsonl',
            displayName: `jamcut-batch-${jobId.slice(0, 8)}`,
          },
        });
        if (!uploadedJsonl.name) {
          throw new Error('Failed to upload batch request file.');
        }

        const batchJob = await ai.batches.create({
          model: MODEL_NAME,
          src: uploadedJsonl.name,
          config: {
            displayName: `JamCut: ${meta.title.slice(0, 60)}`,
          },
        });

        if (!batchJob.name) {
          throw new Error('Batch job did not return a job identifier.');
        }

        const now = new Date().toISOString();
        const record: BatchJobRecord = {
          id: jobId,
          geminiJobName: batchJob.name,
          displayName: meta.title,
          title: meta.title,
          createdAt: now,
          updatedAt: now,
          state: mapJobState(batchJob.state),
          model: MODEL_NAME,
          genre: meta.genre,
          instruments: meta.instruments,
          focusNotes: meta.focusNotes,
          audioMeta: meta.audioMeta,
          uploadedAudioFileName: uploadedAudio.name,
          uploadedJsonlFileName: uploadedJsonl.name,
        };

        await writeStore((store) => ({
          ...store,
          batches: [record, ...store.batches],
        }));

        res.status(201).json({ batch: record });
      } catch (err) {
        const { status, message } = formatApiError(err);
        res.status(status).json({ error: message });
      } finally {
        await unlinkSafe(tempAudioPath);
        await unlinkSafe(tempJsonlPath);
      }
    }
  );

  app.post('/api/batches/:id/refresh', async (req: Request, res: Response) => {
    let tempOutPath: string | undefined;
    try {
      const { id } = req.params;
      if (!VALID_ID_REGEX.test(id)) {
        res.status(400).json({ error: 'Invalid batch job ID.' });
        return;
      }

      const store = await readStore();
      const job = store.batches.find((b) => b.id === id);
      if (!job) {
        res.status(404).json({ error: 'Batch job not found.' });
        return;
      }

      if (job.reviewId) {
        const existingReview = store.reviews.find((r) => r.id === job.reviewId) ?? null;
        res.json({ batch: job, review: existingReview });
        return;
      }

      const ai = getGeminiClient();
      const remoteJob = await ai.batches.get({ name: job.geminiJobName });
      const nextState = mapJobState(remoteJob.state);
      let createdReview: JamReview | null = null;
      let errorMessage = remoteJob.error?.message;

      if (nextState === 'JOB_STATE_SUCCEEDED') {
        let responseText = '';

        if (remoteJob.dest?.inlinedResponses?.length) {
          const first = remoteJob.dest.inlinedResponses[0];
          if (first.error?.message) {
            throw new Error(first.error.message);
          }
          responseText = first.response?.text ?? '';
        } else if (remoteJob.dest?.fileName) {
          tempOutPath = safeResolveInside(UPLOAD_DIR, `batch-out-${job.id}.jsonl`);
          await ai.files.download({
            file: remoteJob.dest.fileName,
            downloadPath: tempOutPath,
          });
          const rawJsonl = await fsp.readFile(tempOutPath, 'utf8');
          const firstLine = rawJsonl
            .split('\n')
            .map((line) => line.trim())
            .find(Boolean);
          if (!firstLine) {
            throw new Error('Batch job finished, but the output file was empty.');
          }
          const parsedLine = JSON.parse(firstLine) as {
            response?: Record<string, unknown>;
            error?: { message?: string };
          };
          if (parsedLine.error?.message) {
            throw new Error(parsedLine.error.message);
          }
          responseText = extractTextFromGenerateContentResponse(parsedLine.response);
        }

        if (!responseText) {
          throw new Error('Batch job completed, but no review text was returned.');
        }

        const payload = parseAnalysisJson(responseText, job.audioMeta.durationSeconds);
        createdReview = buildReviewRecord(payload, {
          id: job.id, // Reuse job.id so IndexedDB local audio matches automatically!
          title: job.title,
          mode: 'batch',
          genre: job.genre,
          instruments: job.instruments,
          focusNotes: job.focusNotes,
          audioMeta: job.audioMeta,
        });

        // Clean up temporary remote files after saving results locally
        for (const remoteName of [job.uploadedAudioFileName, job.uploadedJsonlFileName]) {
          if (remoteName) {
            void ai.files.delete({ name: remoteName }).catch(() => {});
          }
        }
      }

      const updatedJob: BatchJobRecord = {
        ...job,
        state: nextState,
        updatedAt: new Date().toISOString(),
        reviewId: createdReview?.id ?? job.reviewId,
        errorMessage: errorMessage ?? (nextState === 'JOB_STATE_FAILED' ? 'Batch processing failed.' : undefined),
      };

      await writeStore((current) => {
        const batches = current.batches.map((b) => (b.id === job.id ? updatedJob : b));
        const reviews = createdReview
          ? [createdReview, ...current.reviews.filter((r) => r.id !== createdReview!.id)]
          : current.reviews;
        return { batches, reviews };
      });

      res.json({ batch: updatedJob, review: createdReview });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    } finally {
      await unlinkSafe(tempOutPath);
    }
  });

  app.post('/api/batches/:id/cancel', async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      if (!VALID_ID_REGEX.test(id)) {
        res.status(400).json({ error: 'Invalid batch job ID.' });
        return;
      }
      const store = await readStore();
      const job = store.batches.find((b) => b.id === id);
      if (!job) {
        res.status(404).json({ error: 'Batch job not found.' });
        return;
      }
      const ai = getGeminiClient();
      await ai.batches.cancel({ name: job.geminiJobName });

      const updatedJob: BatchJobRecord = {
        ...job,
        state: 'JOB_STATE_CANCELLED',
        updatedAt: new Date().toISOString(),
      };
      await writeStore((current) => ({
        ...current,
        batches: current.batches.map((b) => (b.id === job.id ? updatedJob : b)),
      }));
      res.json({ batch: updatedJob });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  app.delete('/api/batches/:id', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { id } = req.params;
      if (!VALID_ID_REGEX.test(id)) {
        res.status(400).json({ error: 'Invalid batch job ID.' });
        return;
      }
      const store = await readStore();
      const job = store.batches.find((b) => b.id === id);
      if (!job) {
        res.status(404).json({ error: 'Batch job not found.' });
        return;
      }

      if (process.env.GEMINI_API_KEY?.trim()) {
        try {
          const ai = getGeminiClient();
          await ai.batches.delete({ name: job.geminiJobName });
        } catch {
          // Remote cleanup is best-effort
        }
      }

      await writeStore((current) => ({
        ...current,
        batches: current.batches.filter((b) => b.id !== id),
      }));
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  // Upload/validation error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          error: `File exceeds the ${MAX_UPLOAD_MB} MB upload limit. Try switching browser resampling to 16 kHz mono WAV.`,
        });
        return;
      }
      res.status(400).json({ error: err.message });
      return;
    }
    const { status, message } = formatApiError(err);
    res.status(status).json({ error: message });
  });

  // Ensure unknown /api/* returns JSON 404
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      if (fs.existsSync(path.join(distDir, 'index.html'))) {
        res.sendFile(path.join(distDir, 'index.html'));
      } else {
        res.status(404).send('Build not found. Run npm run build first.');
      }
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`JamCut server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start JamCut server:', err);
  process.exit(1);
});
