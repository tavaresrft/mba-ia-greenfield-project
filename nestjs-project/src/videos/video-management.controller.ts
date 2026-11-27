import {
  Body,
  Controller,
  HttpCode,
  Param,
  Patch,
  Post,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn } from 'class-validator';
import { DataSource } from 'typeorm';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/auth.types';

class VisibilityDto {
  @IsIn(['public', 'unlisted'])
  visibility: 'public' | 'unlisted';
}

@ApiTags('videos')
@ApiBearerAuth()
@Controller('videos')
export class VideoManagementController {
  constructor(private readonly dataSource: DataSource) {}

  @Post(':publicId/publish')
  @HttpCode(200)
  async publish(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') id: string,
    @Body() body: VisibilityDto,
  ) {
    const result = await this.dataSource.query(
      `WITH updated AS (UPDATE videos v SET visibility = $1, published_at = COALESCE(published_at, now()), updated_at = now(), version = version + 1
       FROM channels c WHERE v.channel_id = c.id AND c.user_id = $2 AND v.public_id = $3
       AND v.processing_state = 'ready' AND v.category_id IS NOT NULL AND length(trim(v.title)) > 0 RETURNING v.public_id) SELECT * FROM updated`,
      [body.visibility, user.sub, id],
    );
    if (!result.length) {
      const owned = await this.dataSource.query(
        'SELECT 1 FROM videos v JOIN channels c ON c.id = v.channel_id WHERE c.user_id = $1 AND v.public_id = $2',
        [user.sub, id],
      );
      if (!owned.length) throw new NotFoundException('Video not found');
      throw new BadRequestException(
        'Video must be ready and have a title and category',
      );
    }
    return { publicId: id, visibility: body.visibility };
  }

  @Patch(':publicId/unpublish')
  async unpublish(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') id: string,
  ) {
    const result = await this.dataSource.query(
      `WITH updated AS (UPDATE videos v SET visibility = NULL, published_at = NULL, updated_at = now(), version = version + 1 FROM channels c
       WHERE v.channel_id = c.id AND c.user_id = $1 AND v.public_id = $2 RETURNING v.public_id) SELECT * FROM updated`,
      [user.sub, id],
    );
    if (!result.length) throw new NotFoundException('Video not found');
    return { publicId: id, visibility: null };
  }
}
