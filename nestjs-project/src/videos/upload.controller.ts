import {
  Body,
  Controller,
  Headers,
  Param,
  Post,
  Get,
  Delete,
  BadRequestException,
  ConflictException,
  NotFoundException,
  OnModuleDestroy,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsInt, IsString, Length, Matches, Max, Min } from 'class-validator';
import { randomBytes, randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/auth.types';
import { MultipartStorage } from './multipart-storage';
import { VideosRepository } from './videos.repository';

interface UploadRow {
  id: string;
  video_id: string;
  channel_id: string;
  object_key: string;
  provider_upload_id: string;
  file_size: string;
  sha256: string;
  part_size: number;
  expires_at: Date;
  state: string;
  video_version: number;
  public_id: string;
  title: string;
}

class StartUpload {
  @IsString() @Length(1, 200) title: string;
  @IsInt() @Min(1) @Max(10000000000) size: number;
  @Matches(/^[a-f0-9]{64}$/) sha256: string;
}
class SignPart {
  @IsInt() @Min(1) @Max(10000) partNumber: number;
  @Matches(/^[A-Za-z0-9+/]{43}=$/) checksum: string;
}

@ApiTags('videos')
@ApiBearerAuth()
@Controller('videos')
export class UploadController implements OnModuleDestroy {
  private readonly storage = new MultipartStorage(
    process.env.S3_BUCKET ?? 'streamtube-videos',
    process.env.S3_INTERNAL_ENDPOINT ?? 'http://minio:9000',
    process.env.S3_PUBLIC_ENDPOINT ?? 'http://localhost:9002',
    process.env.S3_REGION ?? 'us-east-1',
    {
      accessKeyId: process.env.MINIO_ROOT_USER ?? 'streamtube-local',
      secretAccessKey:
        process.env.MINIO_ROOT_PASSWORD ?? 'streamtube-local-password',
    },
  );
  constructor(
    private readonly db: DataSource,
    private readonly repository: VideosRepository,
  ) {}
  onModuleDestroy() {
    this.storage.close();
  }

  @Post('uploads')
  async start(
    @CurrentUser() user: JwtPayload,
    @Headers('idempotency-key') key: string,
    @Body() input: StartUpload,
  ) {
    if (!key || key.length > 200 || !input.title.trim())
      throw new BadRequestException('Invalid idempotency key or title');
    const reservation = await this.db.transaction(async (manager) => {
      const channels = await manager.query(
        'SELECT id FROM channels WHERE user_id = $1 FOR UPDATE',
        [user.sub],
      );
      if (!channels.length) throw new NotFoundException('Channel not found');
      const channelId = channels[0].id;
      const existing = await manager.query(
        'SELECT s.*, v.public_id, v.title FROM upload_sessions s JOIN videos v ON v.id = s.video_id WHERE s.channel_id = $1 AND s.idempotency_key = $2',
        [channelId, key],
      );
      if (existing.length) {
        const s = existing[0];
        if (
          s.file_size !== String(input.size) ||
          s.sha256 !== input.sha256 ||
          s.title !== input.title
        )
          throw new ConflictException(
            'Idempotency key reused with different input',
          );
        return s;
      }
      const [quota] = await manager.query(
        `SELECT count(*)::int AS count, COALESCE(sum(file_size), 0)::bigint AS bytes FROM upload_sessions WHERE channel_id = $1 AND state IN ('initiating','uploading','completing','cancelling','completed')`,
        [channelId],
      );
      const [active] = await manager.query(
        `SELECT count(*)::int AS count FROM upload_sessions WHERE channel_id = $1 AND state IN ('initiating','uploading','completing','cancelling')`,
        [channelId],
      );
      if (
        active.count >= 3 ||
        BigInt(quota.bytes) + BigInt(input.size) > 30n * 1024n ** 3n
      )
        throw new ConflictException('Upload quota exceeded');
      const publicId = randomBytes(16).toString('base64url');
      const videoId = randomUUID();
      const sessionId = randomUUID();
      const objectKey = `originals/${channelId}/${videoId}`;
      await manager.query(
        'INSERT INTO videos (id, channel_id, public_id, title, original_key, version) VALUES ($1,$2,$3,$4,$5,1)',
        [videoId, channelId, publicId, input.title, objectKey],
      );
      const [session] = await manager.query(
        `INSERT INTO upload_sessions (id, video_id, channel_id, idempotency_key, object_key, file_size, sha256, part_size, expires_at, version) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now() + interval '24 hours',1) RETURNING *`,
        [
          sessionId,
          videoId,
          channelId,
          key,
          objectKey,
          input.size,
          input.sha256,
          16777216,
        ],
      );
      return { ...session, public_id: publicId, title: input.title };
    });
    if (reservation.state === 'initiating') {
      // Serialize initialization so concurrent requests do not create multiple provider uploads.
      await this.db.transaction(async (manager) => {
        const [session] = await manager.query(
          'SELECT * FROM upload_sessions WHERE id = $1 FOR UPDATE',
          [reservation.id],
        );
        if (session.state !== 'initiating') return;
        const uploadId = await this.storage.initiate(session.object_key);
        try {
          await manager.query(
            `UPDATE upload_sessions SET provider_upload_id=$1, state='uploading', updated_at=now(), version=version+1 WHERE id=$2`,
            [uploadId, session.id],
          );
          await manager.query(
            `UPDATE videos SET upload_state='uploading', updated_at=now(), version=version+1 WHERE id=$1`,
            [session.video_id],
          );
        } catch (error) {
          await this.storage
            .abort(session.object_key, uploadId)
            .catch(() => undefined);
          throw error;
        }
      });
    }
    return {
      publicId: reservation.public_id,
      sessionId: reservation.id,
      partSize: reservation.part_size,
      expiresAt: reservation.expires_at,
    };
  }
  private async owned(userId: string, publicId: string, sessionId: string) {
    const rows = await this.db.query(
      `SELECT s.*, v.version AS video_version FROM upload_sessions s JOIN videos v ON v.id=s.video_id JOIN channels c ON c.id=s.channel_id WHERE c.user_id=$1 AND v.public_id=$2 AND s.id::text=$3`,
      [userId, publicId, sessionId],
    );
    if (!rows.length) throw new NotFoundException('Upload not found');
    return rows[0];
  }
  @Post(':publicId/uploads/:sessionId/parts')
  async part(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') id: string,
    @Param('sessionId') sid: string,
    @Body() input: SignPart,
  ) {
    const s = await this.owned(user.sub, id, sid);
    if (
      s.state !== 'uploading' ||
      new Date(s.expires_at).getTime() <= Date.now()
    )
      throw new ConflictException('Upload unavailable');
    if (input.partNumber > Math.ceil(Number(s.file_size) / s.part_size))
      throw new BadRequestException('Invalid part number');
    return {
      url: await this.storage.signPart(
        s.object_key,
        s.provider_upload_id,
        input.partNumber,
        input.checksum,
      ),
      expiresIn: 900,
    };
  }
  @Get(':publicId/uploads/:sessionId')
  async status(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') id: string,
    @Param('sessionId') sid: string,
  ) {
    const s = await this.owned(user.sub, id, sid);
    return {
      state: s.state,
      expiresAt: s.expires_at,
      parts:
        s.state === 'uploading'
          ? await this.storage.listParts(s.object_key, s.provider_upload_id)
          : [],
    };
  }
  @Post(':publicId/uploads/:sessionId/complete')
  async complete(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') id: string,
    @Param('sessionId') sid: string,
  ) {
    let s = await this.owned(user.sub, id, sid);
    if (s.state === 'completed') return { state: 'completed' };
    if (s.state === 'uploading') {
      if (
        !(await this.repository.transitionUpload(
          s.video_id,
          s.channel_id,
          'uploading',
          'completing',
          s.video_version,
        ))
      )
        throw new ConflictException('Upload changed');
      s = await this.owned(user.sub, id, sid);
    }
    if (s.state !== 'completing')
      throw new ConflictException('Upload unavailable');
    try {
      const parts = await this.storage.validateParts(
        s.object_key,
        s.provider_upload_id,
        Number(s.file_size),
        s.part_size,
      );
      await this.storage.complete(s.object_key, s.provider_upload_id, parts);
    } catch (error) {
      // A completed object can exist after a lost response; verify its size before reconciliation.
      const object = await this.storage.head(s.object_key).catch(() => null);
      if (!object || object.ContentLength !== Number(s.file_size)) throw error;
    }
    const object = await this.storage.head(s.object_key);
    if (object.ContentLength !== Number(s.file_size))
      throw new ConflictException('Object size mismatch');
    if (
      !(await this.repository.transitionUpload(
        s.video_id,
        s.channel_id,
        'completing',
        'completed',
        s.video_version,
      ))
    ) {
      const latest = await this.owned(user.sub, id, sid);
      if (latest.state !== 'completed')
        throw new ConflictException('Upload changed');
    }
    return { state: 'completed' };
  }
  @Delete(':publicId/uploads/:sessionId')
  async cancel(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') id: string,
    @Param('sessionId') sid: string,
  ) {
    let s = await this.owned(user.sub, id, sid);
    if (s.state === 'cancelled') return;
    if (s.state === 'uploading') {
      if (
        !(await this.repository.transitionUpload(
          s.video_id,
          s.channel_id,
          'uploading',
          'cancelling',
          s.video_version,
        ))
      )
        throw new ConflictException('Upload changed');
      s = await this.owned(user.sub, id, sid);
    }
    if (s.state !== 'cancelling')
      throw new ConflictException('Upload unavailable');
    await this.storage.abort(s.object_key, s.provider_upload_id);
    if (
      !(await this.repository.transitionUpload(
        s.video_id,
        s.channel_id,
        'cancelling',
        'cancelled',
        s.video_version,
      ))
    )
      throw new ConflictException('Upload changed');
  }
}
