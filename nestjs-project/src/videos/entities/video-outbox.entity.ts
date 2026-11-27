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
} from 'typeorm';
import { Video } from './video.entity';
@Entity('video_outbox')
@Index('UQ_video_outbox_event', ['video_id', 'generation', 'event_type'], {
  unique: true,
})
@Index('IDX_video_outbox_pending', ['status', 'created_at'])
@Check('CHK_video_outbox_status', `"status" IN ('pending','published')`)
export class VideoOutbox {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') video_id: string;
  @ManyToOne(() => Video, { nullable: false })
  @JoinColumn({ name: 'video_id' })
  video: Video;
  @Column('int') generation: number;
  @Column('uuid') correlation_id: string;
  @Column('varchar', { length: 100 }) event_type: string;
  @Column('int', { default: 1 }) schema_version: number;
  @Column('jsonb') payload: Record<string, unknown>;
  @Column('varchar', { length: 20, default: 'pending' }) status: string;
  @Column('int', { default: 0 }) attempts: number;
  @CreateDateColumn() created_at: Date;
  @UpdateDateColumn() updated_at: Date;
}
