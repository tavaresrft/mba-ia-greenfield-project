import { randomUUID, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { DataSource } from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { Channel } from '../../channels/entities/channel.entity';
import { Video } from '../entities/video.entity';
import { UploadSession } from '../entities/upload-session.entity';
import { VideoOutbox } from '../entities/video-outbox.entity';
import { ProcessingJob } from '../entities/processing-job.entity';
import { OutboxPublisher } from '../outbox-publisher';

(process.env.RUN_WORKER_INTEGRATION === 'true' ? describe : describe.skip)(
  'Video worker real integration',
  () => {
    let db: DataSource;
    const storage = new S3Client({
      endpoint: 'http://minio:9000',
      forcePathStyle: true,
      region: 'us-east-1',
      credentials: {
        accessKeyId: process.env.MINIO_ROOT_USER ?? 'streamtube-local',
        secretAccessKey:
          process.env.MINIO_ROOT_PASSWORD ?? 'streamtube-local-password',
      },
    });
    const bucket = 'streamtube-videos';
    let user: User;
    let channel: Channel;
    let video: Video;
    let originalKey: string;
    let derivativeKey: string | null;
    let thumbnailKey: string | null;
    beforeAll(async () => {
      process.env.VIDEO_EXCHANGE = 'task14.integration';
      process.env.VIDEO_PROCESSING_QUEUE = 'task14.integration.processing';
      process.env.VIDEO_FAILED_QUEUE = 'task14.integration.failed';
      db = new DataSource({
        type: 'postgres',
        host: process.env.DB_HOST ?? 'db',
        username: process.env.DB_USERNAME,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_NAME,
        entities: [
          User,
          Channel,
          Video,
          UploadSession,
          VideoOutbox,
          ProcessingJob,
        ],
      });
      await db.initialize();
      const id = randomUUID();
      user = await db.getRepository(User).save({
        email: `${id}@example.test`,
        password: 'test',
        is_confirmed: true,
      });
      channel = await db.getRepository(Channel).save({
        name: 'Worker test',
        nickname: id.slice(0, 20),
        user_id: user.id,
      });
      originalKey = `tests/worker/${id}/original.mp4`;
      const bytes = await readFile('/tmp/streamtube-task14-fixture.mp4');
      await storage.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: originalKey,
          Body: bytes,
          ContentType: 'video/mp4',
        }),
      );
      video = await db.getRepository(Video).save({
        channel_id: channel.id,
        title: 'Worker test',
        public_id: id.replace(/-/g, '').slice(0, 22),
        original_key: originalKey,
        upload_state: 'completed',
        processing_state: 'queued',
      });
      await db.getRepository(UploadSession).save({
        video_id: video.id,
        channel_id: channel.id,
        idempotency_key: id,
        object_key: originalKey,
        file_size: String(bytes.length),
        sha256: createHash('sha256').update(bytes).digest('hex'),
        part_size: 16777216,
        state: 'completed',
        expires_at: new Date(),
      });
      await db.getRepository(VideoOutbox).save({
        video_id: video.id,
        generation: 1,
        correlation_id: randomUUID(),
        event_type: 'video.upload.completed.v1',
        payload: { videoId: video.id, generation: 1 },
      });
    });
    afterAll(async () => {
      for (const key of [originalKey, derivativeKey, thumbnailKey])
        if (key)
          await storage.send(
            new DeleteObjectCommand({ Bucket: bucket, Key: key }),
          );
      storage.destroy();
      if (db?.isInitialized) {
        if (video) {
          await db.query('DELETE FROM processing_jobs WHERE video_id=$1', [
            video.id,
          ]);
          await db.query('DELETE FROM video_outbox WHERE video_id=$1', [
            video.id,
          ]);
          await db.query('DELETE FROM upload_sessions WHERE video_id=$1', [
            video.id,
          ]);
          await db.query('DELETE FROM videos WHERE id=$1', [video.id]);
        }
        if (channel)
          await db.query('DELETE FROM channels WHERE id=$1', [channel.id]);
        if (user) await db.query('DELETE FROM users WHERE id=$1', [user.id]);
        await db.destroy();
      }
      delete process.env.VIDEO_EXCHANGE;
      delete process.env.VIDEO_PROCESSING_QUEUE;
      delete process.env.VIDEO_FAILED_QUEUE;
    });
    it('processes an actual video after confirmed outbox publication', async () => {
      expect(await new OutboxPublisher(db).publishNext()).toBe(true);
      let saved: Video | null = null;
      for (let i = 0; i < 60; i++) {
        saved = await db.getRepository(Video).findOneBy({ id: video.id });
        if (
          saved?.processing_state === 'ready' ||
          saved?.processing_state === 'failed'
        )
          break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      derivativeKey = saved?.derivative_key ?? null;
      thumbnailKey = saved?.thumbnail_key ?? null;
      expect(saved?.processing_state).toBe('ready');
      expect(derivativeKey).toBeTruthy();
      expect(thumbnailKey).toBeTruthy();
      expect(saved?.duration_seconds).toBeGreaterThan(0);
      const processed = await storage.send(
        new GetObjectCommand({ Bucket: bucket, Key: derivativeKey! }),
      );
      expect(processed.ContentType).toBe('video/mp4');
      const thumbnail = await storage.send(
        new GetObjectCommand({ Bucket: bucket, Key: thumbnailKey! }),
      );
      expect(thumbnail.ContentType).toBe('image/jpeg');
      await processed.Body?.transformToByteArray();
      await thumbnail.Body?.transformToByteArray();
    }, 40000);
    it('marks a wrong checksum as permanently failed without publishing partial media', async () => {
      await db.query(
        `UPDATE videos SET generation=2, processing_state='queued', derivative_key=NULL, thumbnail_key=NULL WHERE id=$1`,
        [video.id],
      );
      await db.query(`UPDATE upload_sessions SET sha256=$1 WHERE video_id=$2`, [
        '0'.repeat(64),
        video.id,
      ]);
      await db.getRepository(VideoOutbox).save({
        video_id: video.id,
        generation: 2,
        correlation_id: randomUUID(),
        event_type: 'video.upload.completed.v1',
        payload: { videoId: video.id, generation: 2 },
      });
      expect(await new OutboxPublisher(db).publishNext()).toBe(true);
      let saved: Video | null = null;
      for (let i = 0; i < 60; i++) {
        saved = await db.getRepository(Video).findOneBy({ id: video.id });
        if (saved?.processing_state === 'failed') break;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      expect(saved?.processing_state).toBe('failed');
      expect(saved?.derivative_key).toBeNull();
      expect(saved?.thumbnail_key).toBeNull();
    }, 40000);

    it('retries transient missing-object failure and succeeds after the object returns', async () => {
      const bytes = await readFile('/tmp/streamtube-task14-fixture.mp4');
      await db.query(
        `UPDATE videos SET generation=3, processing_state='queued', error_code=NULL WHERE id=$1`,
        [video.id],
      );
      await db.query(`UPDATE upload_sessions SET sha256=$1 WHERE video_id=$2`, [
        createHash('sha256').update(bytes).digest('hex'),
        video.id,
      ]);
      await storage.send(
        new DeleteObjectCommand({ Bucket: bucket, Key: originalKey }),
      );
      await db.getRepository(VideoOutbox).save({
        video_id: video.id,
        generation: 3,
        correlation_id: randomUUID(),
        event_type: 'video.upload.completed.v1',
        payload: { videoId: video.id, generation: 3 },
      });
      expect(await new OutboxPublisher(db).publishNext()).toBe(true);
      let job: ProcessingJob | null = null;
      for (let i = 0; i < 40; i++) {
        job = await db
          .getRepository(ProcessingJob)
          .findOneBy({ video_id: video.id, generation: 3 });
        if (job?.status === 'queued' && job.attempt === 1) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      expect(job?.status).toBe('queued');
      expect(job?.attempt).toBe(1);
      await storage.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: originalKey,
          Body: bytes,
          ContentType: 'video/mp4',
        }),
      );
      let saved: Video | null = null;
      for (let i = 0; i < 160; i++) {
        saved = await db.getRepository(Video).findOneBy({ id: video.id });
        if (
          saved?.processing_state === 'ready' ||
          saved?.processing_state === 'failed'
        )
          break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      expect(saved?.processing_state).toBe('ready');
      job = await db
        .getRepository(ProcessingJob)
        .findOneBy({ video_id: video.id, generation: 3 });
      expect(job?.attempt).toBe(2);
      if (saved?.derivative_key)
        await storage.send(
          new DeleteObjectCommand({
            Bucket: bucket,
            Key: saved.derivative_key,
          }),
        );
      if (saved?.thumbnail_key)
        await storage.send(
          new DeleteObjectCommand({ Bucket: bucket, Key: saved.thumbnail_key }),
        );
    }, 50000);
  },
);
