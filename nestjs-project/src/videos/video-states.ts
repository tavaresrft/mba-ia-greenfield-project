export const uploadStates = [
  'initiating',
  'uploading',
  'completing',
  'completed',
  'cancelling',
  'cancelled',
  'expired',
] as const;
export type UploadState = (typeof uploadStates)[number];

export const processingStates = [
  'not_started',
  'queued',
  'processing',
  'ready',
  'failed',
] as const;
export type ProcessingState = (typeof processingStates)[number];

const uploadTransitions: Record<UploadState, readonly UploadState[]> = {
  initiating: ['uploading'],
  uploading: ['completing', 'cancelling', 'expired'],
  completing: ['completed'],
  completed: [],
  cancelling: ['cancelled'],
  cancelled: [],
  expired: [],
};

const processingTransitions: Record<
  ProcessingState,
  readonly ProcessingState[]
> = {
  not_started: ['queued'],
  queued: ['processing'],
  processing: ['queued', 'ready', 'failed'],
  ready: [],
  failed: [],
};

export function canTransitionUpload(
  from: UploadState,
  to: UploadState,
): boolean {
  return uploadTransitions[from].includes(to);
}

export function canTransitionProcessing(
  from: ProcessingState,
  to: ProcessingState,
  upload: UploadState,
): boolean {
  return upload === 'completed' && processingTransitions[from].includes(to);
}
