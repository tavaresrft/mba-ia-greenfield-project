import { Injectable } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { DataSource, QueryFailedError } from 'typeorm';
import { Video } from './entities/video.entity';
import { UploadSession } from './entities/upload-session.entity';
import { VideoOutbox } from './entities/video-outbox.entity';
import { canTransitionUpload, UploadState } from './video-states';

@Injectable()
export class VideosRepository {
  constructor(private readonly dataSource: DataSource) {}
  async createDraft(channelId: string, title: string): Promise<Video> {
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        return await this.dataSource.getRepository(Video).save({
          channel_id: channelId,
          title,
          public_id: randomBytes(16).toString('base64url'),
        });
      } catch (error) {
        const dbError =
          error instanceof QueryFailedError
            ? (error.driverError as { code?: string; constraint?: string })
            : undefined;
        if (
          dbError?.code !== '23505' ||
          dbError.constraint !== 'UQ_videos_public_id' ||
          attempt === 4
        )
          throw error;
      }
    }
    throw new Error('Public identifier generation failed');
  }
  async transitionUpload(
    videoId: string,
    ownerId: string,
    from: UploadState,
    to: UploadState,
    expectedVersion: number,
  ): Promise<boolean> {
    if (!canTransitionUpload(from, to)) return false;
    return this.dataSource.transaction(async (manager) => {
      const video = await manager.getRepository(Video).findOne({
        where: { id: videoId, channel_id: ownerId },
        lock: { mode: 'pessimistic_write' },
      });
      if (
        !video ||
        video.version !== expectedVersion ||
        video.upload_state !== from
      )
        return false;
      const session = await manager.getRepository(UploadSession).findOne({
        where: { video_id: videoId, channel_id: ownerId, state: from },
        lock: { mode: 'pessimistic_write' },
      });
      if (!session) return false;
      video.upload_state = to;
      session.state = to;
      if (to === 'completed') {
        video.processing_state = 'queued';
        const eventId = randomUUID();
        const correlationId = randomUUID();
        await manager.getRepository(VideoOutbox).insert({
          id: eventId,
          video_id: video.id,
          generation: video.generation,
          correlation_id: correlationId,
          event_type: 'video.upload.completed.v1',
          payload: {
            eventId,
            videoId: video.id,
            generation: video.generation,
            correlationId,
            occurredAt: new Date().toISOString(),
            schemaVersion: 1,
          },
        });
      }
      await manager.getRepository(UploadSession).save(session);
      await manager.getRepository(Video).save(video);
      return true;
    });
  }
}
