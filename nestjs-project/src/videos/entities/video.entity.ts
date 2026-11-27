import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import { Channel } from '../../channels/entities/channel.entity';
import type { ProcessingState, UploadState } from '../video-states';

@Entity('videos')
@Unique('UQ_videos_id_channel', ['id', 'channel_id'])
@Check(
  'CHK_videos_upload_state',
  `"upload_state" IN ('initiating','uploading','completing','completed','cancelling','cancelled','expired')`,
)
@Check(
  'CHK_videos_processing_state',
  `"processing_state" IN ('not_started','queued','processing','ready','failed')`,
)
@Check('CHK_videos_generation', '"generation" >= 1')
@Check(
  'CHK_videos_processing_upload',
  `"processing_state" = 'not_started' OR "upload_state" = 'completed'`,
)
export class Video {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') channel_id: string;
  @ManyToOne(() => Channel, { nullable: false })
  @JoinColumn({ name: 'channel_id' })
  channel: Channel;
  @Index('UQ_videos_public_id', { unique: true })
  @Column('varchar', { length: 22 })
  public_id: string;
  @Column('varchar', { length: 200 }) title: string;
  @Column('text', { nullable: true }) description: string | null;
  @Column('varchar', { length: 50, nullable: true }) category_id: string | null;
  @Column('varchar', { length: 20, nullable: true }) visibility:
    | 'public'
    | 'unlisted'
    | null;
  @Column('timestamptz', { nullable: true }) published_at: Date | null;
  @Column('varchar', { length: 20, default: 'initiating' })
  upload_state: UploadState;
  @Column('varchar', { length: 20, default: 'not_started' })
  processing_state: ProcessingState;
  @Column('int', { default: 1 }) generation: number;
  @Column('text', { nullable: true }) original_key: string | null;
  @Column('text', { nullable: true }) derivative_key: string | null;
  @Column('text', { nullable: true }) thumbnail_key: string | null;
  @Column('double precision', { nullable: true }) duration_seconds:
    | number
    | null;
  @Column('jsonb', { nullable: true }) metadata: Record<string, unknown> | null;
  @Column('varchar', { length: 80, nullable: true }) error_code: string | null;
  @VersionColumn() version: number;
  @CreateDateColumn() created_at: Date;
  @UpdateDateColumn() updated_at: Date;
}
