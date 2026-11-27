import { DataSource } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { Channel } from '../channels/entities/channel.entity';
import { Video } from './entities/video.entity';
import { UploadSession } from './entities/upload-session.entity';
import { VideoOutbox } from './entities/video-outbox.entity';
import { ProcessingJob } from './entities/processing-job.entity';
import { VideosRepository } from './videos.repository';

describe('VideosRepository (PostgreSQL)', () => {
  let db: DataSource;
  let repo: VideosRepository;
  let channel: Channel;
  beforeAll(async () => {
    db = new DataSource({
      type: 'postgres',
      host: process.env.DB_HOST,
      port: 5432,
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
      synchronize: false,
    });
    await db.initialize();
    repo = new VideosRepository(db);
    const user = await db.getRepository(User).save({
      email: `videos-${Date.now()}@example.test`,
      password: 'test',
      is_confirmed: true,
    });
    channel = await db.getRepository(Channel).save({
      name: 'Videos test',
      nickname: `vid${Date.now()}`,
      user_id: user.id,
    });
  });
  afterAll(async () => {
    if (db?.isInitialized) {
      await db.query(
        'DELETE FROM video_outbox WHERE video_id IN (SELECT id FROM videos WHERE channel_id = $1)',
        [channel.id],
      );
      await db.query('DELETE FROM upload_sessions WHERE channel_id = $1', [
        channel.id,
      ]);
      await db.query('DELETE FROM videos WHERE channel_id = $1', [channel.id]);
      await db.query('DELETE FROM channels WHERE id = $1', [channel.id]);
      await db.query('DELETE FROM users WHERE id = $1', [channel.user_id]);
      await db.destroy();
    }
  });
  it('serializes competing upload transitions and preserves ownership', async () => {
    const video = await repo.createDraft(channel.id, 'Example');
    expect(video.public_id).toHaveLength(22);
    video.upload_state = 'uploading';
    await db.getRepository(Video).save(video);
    await db.getRepository(UploadSession).save({
      video_id: video.id,
      channel_id: channel.id,
      idempotency_key: 'key',
      object_key: 'object',
      file_size: '100',
      sha256: 'a'.repeat(64),
      part_size: 16777216,
      state: 'uploading',
      expires_at: new Date(Date.now() + 60000),
    });
    const results = await Promise.all([
      repo.transitionUpload(
        video.id,
        channel.id,
        'uploading',
        'completing',
        video.version,
      ),
      repo.transitionUpload(
        video.id,
        channel.id,
        'uploading',
        'cancelling',
        video.version,
      ),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const saved = await db
      .getRepository(Video)
      .findOneByOrFail({ id: video.id });
    expect(['completing', 'cancelling']).toContain(saved.upload_state);
    expect(
      await repo.transitionUpload(
        video.id,
        '00000000-0000-0000-0000-000000000000',
        'uploading',
        'completing',
        saved.version,
      ),
    ).toBe(false);
  });
});
