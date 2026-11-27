import { Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/auth.types';

@ApiTags('subscriptions')
@ApiBearerAuth()
@Controller('subscriptions')
export class SubscriptionsController {
  constructor(private readonly dataSource: DataSource) {}

  @Get()
  list(@CurrentUser() user: JwtPayload) {
    return this.dataSource.query(
      `SELECT c.id, c.name, c.nickname, s.created_at FROM channel_subscriptions s JOIN channels c ON c.id = s.channel_id WHERE s.user_id = $1 ORDER BY s.created_at DESC, c.id`,
      [user.sub],
    );
  }

  @Post(':channelId')
  @HttpCode(204)
  async subscribe(
    @CurrentUser() user: JwtPayload,
    @Param('channelId') channelId: string,
  ): Promise<void> {
    await this.dataSource.query(
      'INSERT INTO channel_subscriptions (channel_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [channelId, user.sub],
    );
  }

  @Delete(':channelId')
  @HttpCode(204)
  async unsubscribe(
    @CurrentUser() user: JwtPayload,
    @Param('channelId') channelId: string,
  ): Promise<void> {
    await this.dataSource.query(
      'DELETE FROM channel_subscriptions WHERE channel_id = $1 AND user_id = $2',
      [channelId, user.sub],
    );
  }
}
