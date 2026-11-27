import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { processMedia } from './media-processor';
import { Pool } from 'pg';
import * as amqp from 'amqplib';
import type { ConfirmChannel, ConsumeMessage } from 'amqplib';

const db = new Pool({
  host: process.env.DB_HOST ?? 'db',
  port: Number(process.env.DB_PORT ?? 5432),
  user: process.env.DB_USERNAME ?? 'streamtube',
  password: process.env.DB_PASSWORD ?? 'streamtube',
  database: process.env.DB_NAME ?? 'streamtube',
});
const bucket = process.env.S3_BUCKET ?? 'streamtube-videos';
const exchange = process.env.VIDEO_EXCHANGE ?? 'videos';
const queue = process.env.VIDEO_PROCESSING_QUEUE ?? 'videos.processing';
const failedQueue = process.env.VIDEO_FAILED_QUEUE ?? 'videos.failed';
const storage = new S3Client({
  endpoint: process.env.S3_INTERNAL_ENDPOINT ?? 'http://minio:9000',
  forcePathStyle: true,
  region: process.env.S3_REGION ?? 'us-east-1',
  credentials: {
    accessKeyId: process.env.MINIO_ROOT_USER ?? 'streamtube-local',
    secretAccessKey:
      process.env.MINIO_ROOT_PASSWORD ?? 'streamtube-local-password',
  },
});

async function handle(
  message: ConsumeMessage,
  channel: ConfirmChannel,
): Promise<void> {
  let videoId: string;
  let generation: number;
  try {
    const event = JSON.parse(message.content.toString()) as {
      videoId: unknown;
      generation: unknown;
    };
    if (
      typeof event.videoId !== 'string' ||
      !/^[0-9a-f-]{36}$/i.test(event.videoId) ||
      !Number.isInteger(event.generation) ||
      Number(event.generation) < 1
    )
      throw new Error('Invalid event');
    videoId = event.videoId;
    generation = Number(event.generation);
  } catch {
    channel.nack(message, false, false);
    return;
  }
  const client = await db.connect();
  const token = randomUUID();
  let attempt = 0;
  let dir: string | undefined;
  let renewal: NodeJS.Timeout | undefined;
  try {
    await client.query('BEGIN');
    const result = await client.query<{
      processing_state: string;
      original_key: string;
      sha256: string;
    }>(
      `SELECT v.*, s.sha256 FROM videos v JOIN upload_sessions s ON s.video_id=v.id AND s.state='completed' WHERE v.id=$1 AND v.generation=$2 FOR UPDATE OF v`,
      [videoId, generation],
    );
    if (!result.rows.length || result.rows[0].processing_state === 'ready') {
      await client.query('COMMIT');
      channel.ack(message);
      return;
    }
    if (result.rows[0].processing_state === 'failed') {
      await client.query('COMMIT');
      channel.sendToQueue(failedQueue, message.content, {
        persistent: true,
        messageId: message.properties.messageId,
        correlationId: message.properties.correlationId,
      });
      await channel.waitForConfirms();
      channel.ack(message);
      return;
    }
    await client.query(
      `INSERT INTO processing_jobs (video_id,generation,status) VALUES ($1,$2,'queued') ON CONFLICT (video_id,generation) DO NOTHING`,
      [videoId, generation],
    );
    const job = await client.query<{ attempt: number }>(
      `UPDATE processing_jobs SET status='processing', attempt=attempt+1, lease_token=$3, lease_until=now()+interval '2 minutes', updated_at=now() WHERE video_id=$1 AND generation=$2 AND (status='queued' OR (status='processing' AND lease_until < now())) RETURNING attempt`,
      [videoId, generation, token],
    );
    if (!job.rows.length) {
      await client.query('ROLLBACK');
      channel.nack(message, false, true);
      return;
    }
    attempt = job.rows[0].attempt;
    await client.query(
      `UPDATE videos SET processing_state='processing', updated_at=now() WHERE id=$1 AND generation=$2`,
      [videoId, generation],
    );
    await client.query('COMMIT');
    const video = result.rows[0];
    renewal = setInterval(() => {
      void db
        .query(
          `UPDATE processing_jobs SET lease_until=now()+interval '2 minutes' WHERE video_id=$1 AND generation=$2 AND lease_token=$3 AND status='processing'`,
          [videoId, generation, token],
        )
        .catch(() => undefined);
    }, 30000);
    dir = await mkdtemp(join(tmpdir(), 'streamtube-'));
    const input = join(dir, 'input'),
      output = join(dir, 'output.mp4'),
      image = join(dir, 'thumbnail.jpg');
    const object = await storage.send(
      new GetObjectCommand({ Bucket: bucket, Key: video.original_key }),
    );
    if (!(object.Body instanceof Readable))
      throw new Error('STORAGE_BODY_INVALID');
    await pipeline(object.Body, createWriteStream(input));
    const media = await processMedia(input, output, image, video.sha256);
    const prefix = `processed/${videoId}/${generation}/${token}`;
    await storage.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: `${prefix}/video.mp4`,
        Body: createReadStream(output),
        ContentLength: (await stat(output)).size,
        ContentType: 'video/mp4',
      }),
    );
    await storage.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: `${prefix}/thumbnail.jpg`,
        Body: createReadStream(image),
        ContentLength: (await stat(image)).size,
        ContentType: 'image/jpeg',
      }),
    );
    await client.query('BEGIN');
    const updated = await client.query(
      `UPDATE processing_jobs SET status='ready', lease_token=NULL, lease_until=NULL, updated_at=now() WHERE video_id=$1 AND generation=$2 AND lease_token=$3 AND lease_until > now() AND status='processing' RETURNING id`,
      [videoId, generation, token],
    );
    if (!updated.rows.length) {
      await client.query('ROLLBACK');
      channel.nack(message, false, true);
      return;
    }
    await client.query(
      `UPDATE videos SET processing_state='ready', derivative_key=$3, thumbnail_key=$4, duration_seconds=$5, metadata=$6, updated_at=now(), version=version+1 WHERE id=$1 AND generation=$2`,
      [
        videoId,
        generation,
        `${prefix}/video.mp4`,
        `${prefix}/thumbnail.jpg`,
        media.duration,
        JSON.stringify(media.metadata),
      ],
    );
    await client.query('COMMIT');
    channel.ack(message);
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    const reason = error instanceof Error ? error.message : 'PROCESSING_FAILED';
    const permanent =
      ['INVALID_MEDIA', 'CHECKSUM_MISMATCH', 'INVALID_CHECKSUM'].includes(
        reason,
      ) || attempt >= 3;
    if (!attempt) {
      console.error(
        'Worker database error',
        error instanceof Error ? error.name : 'Error',
      );
      channel.nack(message, false, true);
      return;
    }
    try {
      await client.query('BEGIN');
      const changed = await client.query(
        `UPDATE processing_jobs SET status=$4, error_code=$5, lease_token=NULL, lease_until=NULL, updated_at=now() WHERE video_id=$1 AND generation=$2 AND lease_token=$3 RETURNING id`,
        [
          videoId,
          generation,
          token,
          permanent ? 'failed' : 'queued',
          permanent ? 'PROCESSING_FAILED' : null,
        ],
      );
      if (changed.rows.length)
        await client.query(
          `UPDATE videos SET processing_state=$3, error_code=$4, updated_at=now() WHERE id=$1 AND generation=$2`,
          [
            videoId,
            generation,
            permanent ? 'failed' : 'queued',
            permanent ? 'PROCESSING_FAILED' : null,
          ],
        );
      await client.query('COMMIT');
      if (permanent && changed.rows.length) {
        channel.sendToQueue(failedQueue, message.content, {
          persistent: true,
          messageId: message.properties.messageId,
          correlationId: message.properties.correlationId,
        });
        await channel.waitForConfirms();
        channel.ack(message);
      } else {
        await new Promise((resolve) =>
          setTimeout(resolve, attempt === 1 ? 30000 : 300000),
        );
        channel.nack(message, false, true);
      }
    } catch {
      await client.query('ROLLBACK').catch(() => undefined);
      channel.nack(message, false, true);
    }
  } finally {
    if (renewal) clearInterval(renewal);
    if (dir)
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    client.release();
  }
}

async function main() {
  const connection = await amqp.connect({
    hostname: process.env.RABBITMQ_HOST ?? 'rabbitmq',
    username: process.env.RABBITMQ_DEFAULT_USER ?? 'streamtube',
    password: process.env.RABBITMQ_DEFAULT_PASS ?? 'streamtube-local-password',
    heartbeat: 10,
  });
  const channel = await connection.createConfirmChannel();
  await channel.assertExchange(exchange, 'direct', { durable: true });
  await channel.assertQueue(failedQueue, { durable: true });
  await channel.assertQueue(queue, { durable: true });
  await channel.bindQueue(queue, exchange, 'video.upload.completed.v1');
  await channel.prefetch(1);
  await channel.consume(
    queue,
    (message: ConsumeMessage | null) => {
      if (message)
        void handle(message, channel).catch(() =>
          channel.nack(message, false, true),
        );
    },
    { noAck: false },
  );
  console.log('Video worker ready');
}
main().catch((error: unknown) => {
  console.error(
    'Worker startup failed',
    error instanceof Error ? error.name : 'Error',
  );
  process.exitCode = 1;
});
