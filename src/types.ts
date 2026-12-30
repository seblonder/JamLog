export type ProcessingMode = 'instant' | 'batch';

export type ResampleTarget = '16000' | '22050' | 'original';

export type HighlightCategory =
  | 'groove'
  | 'melody'
  | 'energy'
  | 'arrangement'
  | 'tone'
  | 'hook';

export interface JamHighlight {
  id: string;
  title: string;
  startTimestamp: string;
  endTimestamp: string;
  startSeconds: number;
  endSeconds: number;
  category: HighlightCategory;
  intensity: 'subtle' | 'moderate' | 'peak';
  whyItWorks: string;
  nextStepIdea: string;
}

export interface JamAnalysisPayload {
  summary: string;
  overallVibe: string;
  estimatedTempoFeel: string;
  estimatedKeyOrCenter: string;
  strongestArc: string;
  mixAndBalanceNotes: string;
  highlights: Omit<JamHighlight, 'id'>[];
}

export interface AudioMetadataSummary {
  originalFileName: string;
  originalSizeBytes: number;
  originalSampleRate: number;
  originalChannels: number;
  uploadedSizeBytes: number;
  uploadedSampleRate: number;
  uploadedChannels: number;
  uploadedMimeType: string;
  durationSeconds: number;
  resampledInBrowser: boolean;
  peaks: number[];
}

export interface JamReview {
  id: string;
  title: string;
  createdAt: string;
  mode: ProcessingMode;
  model: string;
  genre: string;
  instruments: string;
  focusNotes: string;
  musicianNotes: string;
  audioMeta: AudioMetadataSummary;
  summary: string;
  overallVibe: string;
  estimatedTempoFeel: string;
  estimatedKeyOrCenter: string;
  strongestArc: string;
  mixAndBalanceNotes: string;
  highlights: JamHighlight[];
  hasLocalAudio?: boolean;
}

export type BatchJobState =
  | 'JOB_STATE_UNSPECIFIED'
  | 'JOB_STATE_QUEUED'
  | 'JOB_STATE_PENDING'
  | 'JOB_STATE_RUNNING'
  | 'JOB_STATE_SUCCEEDED'
  | 'JOB_STATE_FAILED'
  | 'JOB_STATE_CANCELLED'
  | 'JOB_STATE_EXPIRED';

export interface BatchJobRecord {
  id: string;
  geminiJobName: string;
  displayName: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  state: BatchJobState;
  model: string;
  genre: string;
  instruments: string;
  focusNotes: string;
  audioMeta: AudioMetadataSummary;
  uploadedAudioFileName?: string;
  uploadedJsonlFileName?: string;
  reviewId?: string;
  errorMessage?: string;
}

export interface ServerConfig {
  apiKeyConfigured: boolean;
  model: string;
  maxUploadMb: number;
  storageLocation: string;
}

export type AppTab = 'analyze' | 'batches' | 'library' | 'review' | 'setup';
