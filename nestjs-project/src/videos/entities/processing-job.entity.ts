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
@Entity('processing_jobs')
@Index('UQ_processing_jobs_generation', ['video_id', 'generation'], {
  unique: true,
})
@Index('IDX_processing_jobs_lease', ['status', 'lease_until'])
@Check(
  'CHK_processing_jobs_status',
  `"status" IN ('queued','processing','ready','failed')`,
)
export class ProcessingJob {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') video_id: string;
  @ManyToOne(() => Video, { nullable: false })
  @JoinColumn({ name: 'video_id' })
  video: Video;
  @Column('int') generation: number;
  @Column('int', { default: 0 }) attempt: number;
  @Column('uuid', { nullable: true }) lease_token: string | null;
  @Column('timestamptz', { nullable: true }) lease_until: Date | null;
  @Column('varchar', { length: 20, default: 'queued' }) status: string;
  @Column('varchar', { length: 80, nullable: true }) error_code: string | null;
  @CreateDateColumn() created_at: Date;
  @UpdateDateColumn() updated_at: Date;
}
