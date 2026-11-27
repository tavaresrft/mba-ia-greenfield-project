import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { Channel } from '../channels/entities/channel.entity';
import { Video } from './entities/video.entity';
import { VideoOutbox } from './entities/video-outbox.entity';
import { OutboxPublisher } from './outbox-publisher';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const amqp = require('amqplib');

describe('Outbox publisher (PostgreSQL and RabbitMQ)', () => {
  let db: DataSource;
  let publisher: OutboxPublisher;
  let userId: string;
  let channelId: string;
  let videoId: string;
  const suffix = randomUUID();
  const exchange = `test.videos.${suffix}`;
  const queue = `test.processing.${suffix}`;
  const failed = `test.failed.${suffix}`;
  let connection: any;
  let broker: any;

  beforeAll(async () => {
    process.env.VIDEO_EXCHANGE = exchange;
    process.env.VIDEO_PROCESSING_QUEUE = queue;
    process.env.VIDEO_FAILED_QUEUE = failed;
    db = new DataSource({
      type: 'postgres',
      host: process.env.DB_HOST ?? 'db',
      port: 5432,
      username: process.env.DB_USERNAME ?? 'streamtube',
      password: process.env.DB_PASSWORD ?? 'streamtube',
      database: process.env.DB_NAME,
      entities: [User, Channel, Video, VideoOutbox],
      synchronize: false,
    });
    await db.initialize();
    publisher = new OutboxPublisher(db);
    const user = await db.getRepository(User).save({
      email: `${suffix}@example.test`,
      password: 'test',
      is_confirmed: true,
    });
    userId = user.id;
    const channel = await db
      .getRepository(Channel)
      .save({ name: 'Test', nickname: suffix.slice(0, 20), user_id: userId });
    channelId = channel.id;
    const video = await db.getRepository(Video).save({
      channel_id: channelId,
      title: 'Test',
      public_id: suffix.replace(/-/g, '').slice(0, 22),
    });
    videoId = video.id;
    connection = await amqp.connect({
      hostname: 'rabbitmq',
      username: 'streamtube',
      password: 'streamtube-local-password',
    });
    broker = await connection.createChannel();
  });

  afterAll(async () => {
    if (broker) {
      await broker.deleteQueue(queue).catch(() => undefined);
      await broker.deleteQueue(failed).catch(() => undefined);
      await broker.deleteExchange(exchange).catch(() => undefined);
      await broker.close();
    }
    if (connection) await connection.close();
    if (db?.isInitialized) {
      if (videoId) {
        await db.query('DELETE FROM video_outbox WHERE video_id = $1', [
          videoId,
        ]);
        await db.query('DELETE FROM videos WHERE id = $1', [videoId]);
      }
      if (channelId)
        await db.query('DELETE FROM channels WHERE id = $1', [channelId]);
      if (userId) await db.query('DELETE FROM users WHERE id = $1', [userId]);
      await db.destroy();
    }
    delete process.env.VIDEO_EXCHANGE;
    delete process.env.VIDEO_PROCESSING_QUEUE;
    delete process.env.VIDEO_FAILED_QUEUE;
  });

  it('marks a confirmed routed event as published', async () => {
    const event = await db.getRepository(VideoOutbox).save({
      video_id: videoId,
      generation: 1,
      correlation_id: randomUUID(),
      event_type: 'video.upload.completed.v1',
      payload: { videoId },
    });
    expect(await publisher.publishNext()).toBe(true);
    expect(
      (await db.getRepository(VideoOutbox).findOneByOrFail({ id: event.id }))
        .status,
    ).toBe('published');
    const msg = await broker.get(queue, { noAck: false });
    expect(msg.properties.messageId).toBe(event.id);
    expect(msg.properties.deliveryMode).toBe(2);
    broker.ack(msg);
  });

  it('keeps an unroutable event pending', async () => {
    const event = await db.getRepository(VideoOutbox).save({
      video_id: videoId,
      generation: 1,
      correlation_id: randomUUID(),
      event_type: 'unknown',
      payload: { videoId },
    });
    await expect(publisher.publishNext()).rejects.toThrow('not routed');
    expect(
      (await db.getRepository(VideoOutbox).findOneByOrFail({ id: event.id }))
        .status,
    ).toBe('pending');
    await db.getRepository(VideoOutbox).delete(event.id);
  });

  it('keeps pending events when the broker is unavailable', async () => {
    const event = await db.getRepository(VideoOutbox).save({
      video_id: videoId,
      generation: 2,
      correlation_id: randomUUID(),
      event_type: 'video.upload.completed.v1',
      payload: { videoId },
    });
    process.env.RABBITMQ_PORT = '1';
    try {
      await expect(publisher.publishNext()).rejects.toThrow();
    } finally {
      delete process.env.RABBITMQ_PORT;
    }
    expect(
      (await db.getRepository(VideoOutbox).findOneByOrFail({ id: event.id }))
        .status,
    ).toBe('pending');
    expect(await publisher.publishNext()).toBe(true);
    expect(
      (await db.getRepository(VideoOutbox).findOneByOrFail({ id: event.id }))
        .status,
    ).toBe('published');
    const msg = await broker.get(queue, { noAck: false });
    expect(msg.properties.messageId).toBe(event.id);
    broker.ack(msg);
  });

  it('publishes only once when publishers compete for the same event', async () => {
    const event = await db.getRepository(VideoOutbox).save({
      video_id: videoId,
      generation: 3,
      correlation_id: randomUUID(),
      event_type: 'video.upload.completed.v1',
      payload: { videoId },
    });
    const results = await Promise.all([
      publisher.publishNext(),
      publisher.publishNext(),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const msg = await broker.get(queue, { noAck: false });
    expect(msg.properties.messageId).toBe(event.id);
    broker.ack(msg);
    expect(await broker.get(queue, { noAck: false })).toBe(false);
  });
});
