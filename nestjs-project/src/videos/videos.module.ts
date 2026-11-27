import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Video } from './entities/video.entity';
import { UploadSession } from './entities/upload-session.entity';
import { VideoOutbox } from './entities/video-outbox.entity';
import { ProcessingJob } from './entities/processing-job.entity';
import { VideosRepository } from './videos.repository';
import { OutboxPublisher } from './outbox-publisher';
import { VideoAccessController } from './video-access.controller';
import { VideoAccessService } from './video-access.service';
import { VideoManagementController } from './video-management.controller';
import { PublicVideoController } from './public-video.controller';
import { SubscriptionsController } from './subscriptions.controller';
import { UploadController } from './upload.controller';
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Video,
      UploadSession,
      VideoOutbox,
      ProcessingJob,
    ]),
  ],
  controllers: [
    UploadController,
    VideoAccessController,
    VideoManagementController,
    PublicVideoController,
    SubscriptionsController,
  ],
  providers: [VideosRepository, OutboxPublisher, VideoAccessService],
  exports: [VideosRepository, OutboxPublisher],
})
export class VideosModule {}
