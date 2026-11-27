import { canTransitionProcessing, canTransitionUpload } from './video-states';

describe('video state transitions', () => {
  it('allows completion or cancellation only from an active upload', () => {
    expect(canTransitionUpload('uploading', 'completing')).toBe(true);
    expect(canTransitionUpload('uploading', 'cancelling')).toBe(true);
    expect(canTransitionUpload('completing', 'cancelling')).toBe(false);
    expect(canTransitionUpload('cancelling', 'completed')).toBe(false);
    expect(canTransitionUpload('completed', 'uploading')).toBe(false);
  });

  it('requires completed upload before processing and permits bounded retry', () => {
    expect(canTransitionProcessing('not_started', 'queued', 'uploading')).toBe(
      false,
    );
    expect(canTransitionProcessing('not_started', 'queued', 'completed')).toBe(
      true,
    );
    expect(canTransitionProcessing('processing', 'queued', 'completed')).toBe(
      true,
    );
    expect(canTransitionProcessing('processing', 'ready', 'completed')).toBe(
      true,
    );
    expect(canTransitionProcessing('ready', 'processing', 'completed')).toBe(
      false,
    );
  });
});
