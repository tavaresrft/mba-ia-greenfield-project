import { MigrationInterface, QueryRunner } from 'typeorm';

export class LimitVideoUploadToDecimal10GB1795800000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "upload_sessions" DROP CONSTRAINT "CHK_upload_session_size"',
    );
    await queryRunner.query(
      'ALTER TABLE "upload_sessions" ADD CONSTRAINT "CHK_upload_session_size" CHECK ("file_size" > 0 AND "file_size" <= 10000000000)',
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'ALTER TABLE "upload_sessions" DROP CONSTRAINT "CHK_upload_session_size"',
    );
    await queryRunner.query(
      'ALTER TABLE "upload_sessions" ADD CONSTRAINT "CHK_upload_session_size" CHECK ("file_size" > 0 AND "file_size" <= 10737418240)',
    );
  }
}
