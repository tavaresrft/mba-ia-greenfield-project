import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Public } from '../auth/decorators/public.decorator';
import { Video } from './entities/video.entity';
import { VideoAccessService } from './video-access.service';

@ApiTags('public videos')
@Controller('public/videos')
export class PublicVideoController {
  constructor(
    @InjectRepository(Video) private readonly videos: Repository<Video>,
    private readonly access: VideoAccessService,
  ) {}

  @Public()
  @Get()
  async list(
    @Query('q') search = '',
    @Query('category') category?: string,
    @Query('cursor') cursor?: string,
  ) {
    if (
      search.length > 200 ||
      (category && category.length > 50) ||
      (cursor && cursor.length > 500)
    )
      throw new BadRequestException('Invalid search');
    let position: { publishedAt: string; id: string } | undefined;
    if (cursor) {
      try {
        const parsed = JSON.parse(
          Buffer.from(cursor, 'base64url').toString('utf8'),
        ) as { publishedAt?: unknown; id?: unknown };
        if (
          typeof parsed.publishedAt !== 'string' ||
          !Number.isFinite(Date.parse(parsed.publishedAt)) ||
          typeof parsed.id !== 'string' ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            parsed.id,
          )
        )
          throw new Error();
        position = { publishedAt: parsed.publishedAt, id: parsed.id };
      } catch {
        throw new BadRequestException('Invalid cursor');
      }
    }
    const query = this.videos
      .createQueryBuilder('video')
      .innerJoin('video.channel', 'channel')
      .select([
        'video.id',
        'video.public_id',
        'video.title',
        'video.category_id',
        'video.published_at',
        'video.duration_seconds',
      ])
      .addSelect(['channel.name', 'channel.nickname'])
      .where(
        'video.visibility = :visibility AND video.processing_state = :ready AND video.published_at IS NOT NULL',
        { visibility: 'public', ready: 'ready' },
      );
    if (search.trim())
      query.andWhere(
        '(video.title ILIKE :search OR channel.name ILIKE :search OR channel.nickname ILIKE :search)',
        { search: `%${search.trim().replace(/[\\%_]/g, '\\$&')}%` },
      );
    if (category) query.andWhere('video.category_id = :category', { category });
    if (position)
      query.andWhere(
        "(date_trunc('milliseconds', video.published_at), video.id) < (:publishedAt, :id)",
        position,
      );
    const rows = await query
      .orderBy("date_trunc('milliseconds', video.published_at)", 'DESC')
      .addOrderBy('video.id', 'DESC')
      .take(21)
      .getMany();
    const more = rows.length > 20;
    const page = rows.slice(0, 20);
    const last = page.at(-1);
    return {
      items: page,
      nextCursor:
        more && last?.published_at
          ? Buffer.from(
              JSON.stringify({
                publishedAt: last.published_at.toISOString(),
                id: last.id,
              }),
            ).toString('base64url')
          : null,
    };
  }

  @Public()
  @Get(':publicId')
  async details(@Param('publicId') publicId: string) {
    const video = await this.videos
      .createQueryBuilder('video')
      .select([
        'video.public_id',
        'video.title',
        'video.description',
        'video.category_id',
        'video.published_at',
        'video.duration_seconds',
      ])
      .where(
        'video.public_id = :publicId AND video.processing_state = :ready AND video.visibility IN (:...visibility)',
        { publicId, ready: 'ready', visibility: ['public', 'unlisted'] },
      )
      .getOne();
    if (!video) throw new NotFoundException('Video not found');
    return video;
  }

  @Public()
  @Get(':publicId/related')
  async related(@Param('publicId') publicId: string) {
    const current = await this.details(publicId);
    if (!current.category_id) return [];
    return this.videos
      .createQueryBuilder('video')
      .select([
        'video.public_id',
        'video.title',
        'video.published_at',
        'video.duration_seconds',
      ])
      .where(
        'video.category_id = :category AND video.visibility = :visibility AND video.processing_state = :ready AND video.public_id != :publicId',
        {
          category: current.category_id,
          visibility: 'public',
          ready: 'ready',
          publicId,
        },
      )
      .orderBy('video.published_at', 'DESC')
      .addOrderBy('video.id', 'DESC')
      .limit(10)
      .getMany();
  }

  @Public()
  @Get(':publicId/playback-url')
  playback(@Param('publicId') publicId: string) {
    return this.access.createPublicUrl(publicId, 'playback');
  }

  @Public()
  @Get(':publicId/download-url')
  download(@Param('publicId') publicId: string) {
    return this.access.createPublicUrl(publicId, 'download');
  }
}
