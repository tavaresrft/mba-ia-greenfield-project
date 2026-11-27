import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { VideoOutbox } from './entities/video-outbox.entity';

// A fresh confirm channel isolates returned messages.
import * as amqp from 'amqplib';

@Injectable()
export class OutboxPublisher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OutboxPublisher.name);
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private stopped = false;
  constructor(private readonly dataSource: DataSource) {}

  onModuleInit(): void {
    if (process.env.VIDEO_OUTBOX_ENABLED !== 'true') return;
    this.schedule(0);
  }

  private schedule(delay: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => {
      this.running = this.drain().finally(() => {
        this.running = undefined;
        this.schedule(5000);
      });
    }, delay);
    this.timer.unref();
  }

  private async drain(): Promise<void> {
    try {
      for (let count = 0; count < 100 && !this.stopped; count++) {
        if (!(await this.publishNext())) break;
      }
    } catch (error) {
      this.logger.error(
        `Outbox polling failed: ${error instanceof Error ? error.name : 'UnknownError'}`,
      );
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    await this.running;
  }

  async publishNext(): Promise<boolean> {
    const connection = await amqp.connect({
      protocol: 'amqp',
      hostname: process.env.RABBITMQ_HOST ?? 'rabbitmq',
      port: Number(process.env.RABBITMQ_PORT ?? 5672),
      username: process.env.RABBITMQ_DEFAULT_USER ?? 'streamtube',
      password:
        process.env.RABBITMQ_DEFAULT_PASS ?? 'streamtube-local-password',
      heartbeat: 10,
    });
    connection.on('error', () => undefined);
    try {
      const channel = await connection.createConfirmChannel();
      const exchange = process.env.VIDEO_EXCHANGE ?? 'videos';
      const queue = process.env.VIDEO_PROCESSING_QUEUE ?? 'videos.processing';
      const failedQueue = process.env.VIDEO_FAILED_QUEUE ?? 'videos.failed';
      channel.on('error', () => undefined);
      try {
        await channel.assertExchange(exchange, 'direct', { durable: true });
        await channel.assertQueue(queue, { durable: true });
        await channel.assertQueue(failedQueue, { durable: true });
        await channel.bindQueue(queue, exchange, 'video.upload.completed.v1');
        return await this.dataSource.transaction(async (manager) => {
          const event = await manager
            .getRepository(VideoOutbox)
            .createQueryBuilder('event')
            .where('event.status = :status', { status: 'pending' })
            .orderBy('event.created_at', 'ASC')
            .setLock('pessimistic_write')
            .setOnLocked('skip_locked')
            .getOne();
          if (!event) return false;
          let returned = false;
          channel.on('return', () => {
            returned = true;
          });
          channel.publish(
            exchange,
            event.event_type,
            Buffer.from(JSON.stringify(event.payload)),
            {
              persistent: true,
              mandatory: true,
              contentType: 'application/json',
              messageId: event.id,
              correlationId: event.correlation_id,
            },
          );
          await channel.waitForConfirms();
          if (returned) throw new Error('Outbox message was not routed');
          event.status = 'published';
          event.attempts += 1;
          await manager.getRepository(VideoOutbox).save(event);
          return true;
        });
      } finally {
        await channel.close().catch(() => undefined);
      }
    } finally {
      await connection.close().catch(() => undefined);
    }
  }
}
