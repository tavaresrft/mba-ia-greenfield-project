import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { Channel } from '../channels/entities/channel.entity';
import { Video } from './entities/video.entity';
import { UploadSession } from './entities/upload-session.entity';
import { VideoOutbox } from './entities/video-outbox.entity';
import { ProcessingJob } from './entities/processing-job.entity';
import { VideosRepository } from './videos.repository';
import { UploadController } from './upload.controller';

describe('UploadController (PostgreSQL and MinIO)', () => {
  let db: DataSource;
  let controller: UploadController;
  let user: User;
  let channel: Channel;
  beforeAll(async () => {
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
    const token = randomUUID();
    user = await db.getRepository(User).save({
      email: `${token}@example.test`,
      password: 'test',
      is_confirmed: true,
    });
    channel = await db
      .getRepository(Channel)
      .save({ name: 'Upload', nickname: token.slice(0, 20), user_id: user.id });
    controller = new UploadController(db, new VideosRepository(db));
  });
  afterAll(async () => {
    controller?.onModuleDestroy();
    if (db?.isInitialized) {
      if (channel) {
        await db.query(
          'DELETE FROM video_outbox WHERE video_id IN (SELECT id FROM videos WHERE channel_id=$1)',
          [channel.id],
        );
        await db.query('DELETE FROM upload_sessions WHERE channel_id=$1', [
          channel.id,
        ]);
        await db.query('DELETE FROM videos WHERE channel_id=$1', [channel.id]);
        await db.query('DELETE FROM channels WHERE id=$1', [channel.id]);
      }
      if (user) await db.query('DELETE FROM users WHERE id=$1', [user.id]);
      await db.destroy();
    }
  });
  it('reserves once, rejects different input and cancels idempotently', async () => {
    const identity = { sub: user.id, email: user.email };
    const input = { title: 'test', size: 42, sha256: 'a'.repeat(64) };
    const first = await controller.start(identity, 'key', input);
    const second = await controller.start(identity, 'key', input);
    expect(second.sessionId).toBe(first.sessionId);
    await expect(
      controller.start(identity, 'key', { ...input, size: 43 }),
    ).rejects.toThrow();
    await expect(
      controller.status(
        { sub: randomUUID(), email: '' },
        first.publicId,
        first.sessionId,
      ),
    ).rejects.toThrow();
    await controller.cancel(identity, first.publicId, first.sessionId);
    await controller.cancel(identity, first.publicId, first.sessionId);
    expect(
      (await controller.status(identity, first.publicId, first.sessionId))
        .state,
    ).toBe('cancelled');
  });
});
