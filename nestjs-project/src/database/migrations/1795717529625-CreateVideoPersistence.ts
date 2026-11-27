import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateVideoPersistence1795717529625 implements MigrationInterface {
  name = 'CreateVideoPersistence1795717529625';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "videos" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "channel_id" uuid NOT NULL, "public_id" character varying(22) NOT NULL, "title" character varying(200) NOT NULL, "upload_state" character varying(20) NOT NULL DEFAULT 'initiating', "processing_state" character varying(20) NOT NULL DEFAULT 'not_started', "generation" integer NOT NULL DEFAULT '1', "original_key" text, "derivative_key" text, "thumbnail_key" text, "duration_seconds" double precision, "metadata" jsonb, "error_code" character varying(80), "version" integer NOT NULL, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "UQ_videos_id_channel" UNIQUE ("id", "channel_id"), CONSTRAINT "CHK_videos_processing_upload" CHECK ("processing_state" = 'not_started' OR "upload_state" = 'completed'), CONSTRAINT "CHK_videos_generation" CHECK ("generation" >= 1), CONSTRAINT "CHK_videos_processing_state" CHECK ("processing_state" IN ('not_started','queued','processing','ready','failed')), CONSTRAINT "CHK_videos_upload_state" CHECK ("upload_state" IN ('initiating','uploading','completing','completed','cancelling','cancelled','expired')), CONSTRAINT "PK_e4c86c0cf95aff16e9fb8220f6b" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_videos_public_id" ON "videos" ("public_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "video_outbox" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "video_id" uuid NOT NULL, "generation" integer NOT NULL, "correlation_id" uuid NOT NULL, "event_type" character varying(100) NOT NULL, "schema_version" integer NOT NULL DEFAULT '1', "payload" jsonb NOT NULL, "status" character varying(20) NOT NULL DEFAULT 'pending', "attempts" integer NOT NULL DEFAULT '0', "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "CHK_video_outbox_status" CHECK ("status" IN ('pending','published')), CONSTRAINT "PK_2fba1b26c33e06c1f663e665782" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_video_outbox_pending" ON "video_outbox" ("status", "created_at") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_video_outbox_event" ON "video_outbox" ("video_id", "generation", "event_type") `,
    );
    await queryRunner.query(
      `CREATE TABLE "upload_sessions" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "video_id" uuid NOT NULL, "channel_id" uuid NOT NULL, "idempotency_key" character varying(200) NOT NULL, "object_key" text NOT NULL, "provider_upload_id" text, "file_size" bigint NOT NULL, "sha256" character varying(64) NOT NULL, "part_size" integer NOT NULL, "state" character varying(20) NOT NULL DEFAULT 'initiating', "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "version" integer NOT NULL, "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "CHK_upload_session_state" CHECK ("state" IN ('initiating','uploading','completing','completed','cancelling','cancelled','expired')), CONSTRAINT "CHK_upload_session_sha256" CHECK ("sha256" ~ '^[0-9a-f]{64}$'), CONSTRAINT "CHK_upload_session_size" CHECK ("file_size" > 0 AND "file_size" <= 10737418240), CONSTRAINT "PK_4b6ca30b8bb2baa0de9c6bf8fea" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_upload_sessions_active_video" ON "upload_sessions" ("video_id") WHERE "state" IN ('initiating','uploading','completing','cancelling')`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_upload_sessions_owner_idempotency" ON "upload_sessions" ("channel_id", "idempotency_key") `,
    );
    await queryRunner.query(
      `CREATE TABLE "processing_jobs" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "video_id" uuid NOT NULL, "generation" integer NOT NULL, "attempt" integer NOT NULL DEFAULT '0', "lease_token" uuid, "lease_until" TIMESTAMP WITH TIME ZONE, "status" character varying(20) NOT NULL DEFAULT 'queued', "error_code" character varying(80), "created_at" TIMESTAMP NOT NULL DEFAULT now(), "updated_at" TIMESTAMP NOT NULL DEFAULT now(), CONSTRAINT "CHK_processing_jobs_status" CHECK ("status" IN ('queued','processing','ready','failed')), CONSTRAINT "PK_fd8dafc69f177c1f23505072188" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_processing_jobs_lease" ON "processing_jobs" ("status", "lease_until") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_processing_jobs_generation" ON "processing_jobs" ("video_id", "generation") `,
    );
    await queryRunner.query(
      `ALTER TABLE "videos" ADD CONSTRAINT "FK_023a8e4f3f1a34ff3d8ca04a4cc" FOREIGN KEY ("channel_id") REFERENCES "channels"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "video_outbox" ADD CONSTRAINT "FK_d6292c33c3a7a99c25b01b661ea" FOREIGN KEY ("video_id") REFERENCES "videos"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "upload_sessions" ADD CONSTRAINT "FK_12a5ffa1865a26eef5cd527a432" FOREIGN KEY ("video_id", "channel_id") REFERENCES "videos"("id","channel_id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "processing_jobs" ADD CONSTRAINT "FK_46f02a3aeb2a2d0085d1c2576fd" FOREIGN KEY ("video_id") REFERENCES "videos"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "processing_jobs" DROP CONSTRAINT "FK_46f02a3aeb2a2d0085d1c2576fd"`,
    );
    await queryRunner.query(
      `ALTER TABLE "upload_sessions" DROP CONSTRAINT "FK_12a5ffa1865a26eef5cd527a432"`,
    );
    await queryRunner.query(
      `ALTER TABLE "video_outbox" DROP CONSTRAINT "FK_d6292c33c3a7a99c25b01b661ea"`,
    );
    await queryRunner.query(
      `ALTER TABLE "videos" DROP CONSTRAINT "FK_023a8e4f3f1a34ff3d8ca04a4cc"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."UQ_processing_jobs_generation"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_processing_jobs_lease"`);
    await queryRunner.query(`DROP TABLE "processing_jobs"`);
    await queryRunner.query(
      `DROP INDEX "public"."UQ_upload_sessions_owner_idempotency"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."UQ_upload_sessions_active_video"`,
    );
    await queryRunner.query(`DROP TABLE "upload_sessions"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_video_outbox_event"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_video_outbox_pending"`);
    await queryRunner.query(`DROP TABLE "video_outbox"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_videos_public_id"`);
    await queryRunner.query(`DROP TABLE "videos"`);
  }
}
