import {
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Repository } from 'typeorm';
import { Video } from './entities/video.entity';

@Injectable()
export class VideoAccessService implements OnModuleDestroy {
  private readonly client = new S3Client({
    endpoint: process.env.S3_PUBLIC_ENDPOINT ?? 'http://localhost:9002',
    region: process.env.S3_REGION ?? 'us-east-1',
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.MINIO_ROOT_USER ?? 'streamtube-local',
      secretAccessKey:
        process.env.MINIO_ROOT_PASSWORD ?? 'streamtube-local-password',
    },
  });

  constructor(
    @InjectRepository(Video) private readonly videos: Repository<Video>,
  ) {}

  async createUrl(
    userId: string,
    publicId: string,
    kind: 'playback' | 'thumbnail' | 'download',
  ) {
    const video = await this.videos
      .createQueryBuilder('video')
      .innerJoin('video.channel', 'channel')
      .where('video.public_id = :publicId AND channel.user_id = :userId', {
        publicId,
        userId,
      })
      .getOne();
    if (!video) throw new NotFoundException('Video not found');
    if (video.processing_state !== 'ready')
      throw new ConflictException('Media not ready');
    return this.signVideo(video, kind);
  }

  async createPublicUrl(
    publicId: string,
    kind: 'playback' | 'thumbnail' | 'download',
  ) {
    const video = await this.videos
      .createQueryBuilder('video')
      .where(
        'video.public_id = :publicId AND video.processing_state = :ready AND video.visibility IN (:...visibility)',
        { publicId, ready: 'ready', visibility: ['public', 'unlisted'] },
      )
      .getOne();
    if (!video) throw new NotFoundException('Video not found');
    return this.signVideo(video, kind);
  }

  private async signVideo(
    video: Video,
    kind: 'playback' | 'thumbnail' | 'download',
  ) {
    const key =
      kind === 'playback'
        ? video.derivative_key
        : kind === 'thumbnail'
          ? video.thumbnail_key
          : video.original_key;
    if (!key) throw new ConflictException('Media not ready');
    const expiresIn = 900;
    const url = await getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: process.env.S3_BUCKET ?? 'streamtube-videos',
        Key: key,
        ...(kind === 'playback' ? { ResponseContentType: 'video/mp4' } : {}),
        ...(kind === 'thumbnail' ? { ResponseContentType: 'image/jpeg' } : {}),
        ...(kind === 'download'
          ? { ResponseContentDisposition: 'attachment' }
          : {}),
      }),
      { expiresIn },
    );
    return { url, expiresIn };
  }

  onModuleDestroy(): void {
    this.client.destroy();
  }
}
