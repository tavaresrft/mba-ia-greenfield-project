import { Controller, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/auth.types';
import { VideoAccessService } from './video-access.service';

@ApiTags('videos')
@ApiBearerAuth()
@Controller('videos')
export class VideoAccessController {
  constructor(private readonly access: VideoAccessService) {}

  @Post(':publicId/playback-url')
  @HttpCode(200)
  @ApiOperation({ summary: 'Obter URL temporária para reprodução' })
  playback(@CurrentUser() user: JwtPayload, @Param('publicId') id: string) {
    return this.access.createUrl(user.sub, id, 'playback');
  }

  @Post(':publicId/thumbnail-url')
  @HttpCode(200)
  @ApiOperation({ summary: 'Obter URL temporária para thumbnail' })
  thumbnail(@CurrentUser() user: JwtPayload, @Param('publicId') id: string) {
    return this.access.createUrl(user.sub, id, 'thumbnail');
  }

  @Post(':publicId/download-url')
  @HttpCode(200)
  @ApiOperation({ summary: 'Obter URL temporária para download do original' })
  download(@CurrentUser() user: JwtPayload, @Param('publicId') id: string) {
    return this.access.createUrl(user.sub, id, 'download');
  }
}
