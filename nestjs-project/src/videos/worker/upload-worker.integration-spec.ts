import { randomUUID, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  DeleteObjectCommand,
  GetObjectCommand,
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
import { VideosRepository } from '../videos.repository';
import { UploadController } from '../upload.controller';

(process.env.RUN_WORKER_INTEGRATION === 'true' ? describe : describe.skip)(
  'Upload and worker integration',
  () => {
    let db: DataSource;
    let controller: UploadController;
    let user: User;
    let channel: Channel;
    let video: Video | null;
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
    beforeAll(async () => {
      process.env.VIDEO_EXCHANGE = 'task14.integration';
      process.env.VIDEO_PROCESSING_QUEUE = 'task14.integration.processing';
      process.env.VIDEO_FAILED_QUEUE = 'task14.integration.failed';
      process.env.S3_PUBLIC_ENDPOINT = 'http://minio:9000';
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
        name: 'Upload worker',
        nickname: id.slice(0, 20),
        user_id: user.id,
      });
      controller = new UploadController(db, new VideosRepository(db));
    });
    afterAll(async () => {
      controller?.onModuleDestroy();
      if (db?.isInitialized) {
        if (video) {
          for (const key of [
            video.original_key,
            video.derivative_key,
            video.thumbnail_key,
          ])
            if (key)
              await storage.send(
                new DeleteObjectCommand({
                  Bucket: 'streamtube-videos',
                  Key: key,
                }),
              );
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
      storage.destroy();
      delete process.env.S3_PUBLIC_ENDPOINT;
      delete process.env.VIDEO_EXCHANGE;
      delete process.env.VIDEO_PROCESSING_QUEUE;
      delete process.env.VIDEO_FAILED_QUEUE;
    });
    it('uploads a signed part, queues it, and processes the original', async () => {
      const bytes = await readFile('/tmp/streamtube-task14-fixture.mp4');
      const checksum = createHash('sha256').update(bytes).digest();
      const identity = { sub: user.id, email: user.email };
      const session = await controller.start(identity, randomUUID(), {
        title: 'Upload flow',
        size: bytes.length,
        sha256: checksum.toString('hex'),
      });
      video = await db
        .getRepository(Video)
        .findOneByOrFail({ public_id: session.publicId });
      const signed = await controller.part(
        identity,
        session.publicId,
        session.sessionId,
        { partNumber: 1, checksum: checksum.toString('base64') },
      );
      const put = await fetch(signed.url, {
        method: 'PUT',
        body: bytes,
        headers: { 'x-amz-checksum-sha256': checksum.toString('base64') },
      });
      expect(put.status).toBe(200);
      expect(
        (
          await controller.complete(
            identity,
            session.publicId,
            session.sessionId,
          )
        ).state,
      ).toBe('completed');
      expect(await new OutboxPublisher(db).publishNext()).toBe(true);
      for (let i = 0; i < 80; i++) {
        video = await db.getRepository(Video).findOneByOrFail({ id: video.id });
        if (['ready', 'failed'].includes(video.processing_state)) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      expect(video.processing_state).toBe('ready');
      const original = await storage.send(
        new GetObjectCommand({
          Bucket: 'streamtube-videos',
          Key: video.original_key!,
        }),
      );
      expect(Buffer.from(await original.Body!.transformToByteArray())).toEqual(
        bytes,
      );
      expect(video.derivative_key).toBeTruthy();
      expect(video.thumbnail_key).toBeTruthy();
    }, 30000);
  },
);
