import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddVideoManagement1795900000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE video_categories (id varchar(50) PRIMARY KEY, name varchar(100) NOT NULL UNIQUE)`,
    );
    await queryRunner.query(
      `INSERT INTO video_categories (id, name) VALUES ('general', 'Geral'), ('education', 'Educação'), ('entertainment', 'Entretenimento')`,
    );
    await queryRunner.query(
      `ALTER TABLE videos ADD COLUMN description text, ADD COLUMN category_id varchar(50) REFERENCES video_categories(id), ADD COLUMN visibility varchar(20), ADD COLUMN published_at timestamptz, ADD CONSTRAINT "CHK_video_visibility" CHECK (visibility IS NULL OR visibility IN ('public', 'unlisted')), ADD CONSTRAINT "CHK_video_published_ready" CHECK (visibility IS NULL OR (processing_state = 'ready' AND category_id IS NOT NULL AND length(trim(title)) > 0))`,
    );
  }
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE videos DROP CONSTRAINT "CHK_video_published_ready", DROP CONSTRAINT "CHK_video_visibility", DROP COLUMN published_at, DROP COLUMN visibility, DROP COLUMN category_id, DROP COLUMN description`,
    );
    await queryRunner.query(`DROP TABLE video_categories`);
  }
}
