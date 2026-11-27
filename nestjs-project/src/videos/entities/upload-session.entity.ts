import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import { Video } from './video.entity';

@Entity('upload_sessions')
@Index(
  'UQ_upload_sessions_owner_idempotency',
  ['channel_id', 'idempotency_key'],
  { unique: true },
)
@Index('UQ_upload_sessions_active_video', ['video_id'], {
  unique: true,
  where: `"state" IN ('initiating','uploading','completing','cancelling')`,
})
@Check(
  'CHK_upload_session_size',
  '"file_size" > 0 AND "file_size" <= 10000000000',
)
@Check('CHK_upload_session_sha256', `"sha256" ~ '^[0-9a-f]{64}$'`)
@Check(
  'CHK_upload_session_state',
  `"state" IN ('initiating','uploading','completing','completed','cancelling','cancelled','expired')`,
)
export class UploadSession {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') video_id: string;
  @ManyToOne(() => Video, { nullable: false })
  @JoinColumn([
    { name: 'video_id', referencedColumnName: 'id' },
    { name: 'channel_id', referencedColumnName: 'channel_id' },
  ])
  video: Video;
  @Column('uuid') channel_id: string;
  @Column('varchar', { length: 200 }) idempotency_key: string;
  @Column('text') object_key: string;
  @Column('text', { nullable: true }) provider_upload_id: string | null;
  @Column('bigint') file_size: string;
  @Column('varchar', { length: 64 }) sha256: string;
  @Column('int') part_size: number;
  @Column('varchar', { length: 20, default: 'initiating' }) state: string;
  @Column('timestamptz') expires_at: Date;
  @VersionColumn() version: number;
  @CreateDateColumn() created_at: Date;
  @UpdateDateColumn() updated_at: Date;
}
