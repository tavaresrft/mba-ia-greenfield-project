import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSocialInteractions1796000000000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE video_comments (id uuid PRIMARY KEY DEFAULT uuid_generate_v4(), video_id uuid NOT NULL REFERENCES videos(id), author_id uuid NOT NULL REFERENCES users(id), parent_id uuid REFERENCES video_comments(id), body text NOT NULL CHECK (length(trim(body)) BETWEEN 1 AND 5000), removed_at timestamptz, hidden_at timestamptz, created_at timestamptz NOT NULL DEFAULT now())`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_comments_video_created" ON video_comments(video_id, created_at)`,
    );
    await queryRunner.query(
      `CREATE TABLE video_reactions (video_id uuid NOT NULL REFERENCES videos(id), user_id uuid NOT NULL REFERENCES users(id), reaction smallint NOT NULL CHECK (reaction IN (-1, 1)), PRIMARY KEY(video_id, user_id))`,
    );
    await queryRunner.query(
      `CREATE TABLE comment_reactions (comment_id uuid NOT NULL REFERENCES video_comments(id), user_id uuid NOT NULL REFERENCES users(id), reaction smallint NOT NULL CHECK (reaction IN (-1, 1)), PRIMARY KEY(comment_id, user_id))`,
    );
    await queryRunner.query(
      `CREATE TABLE channel_subscriptions (channel_id uuid NOT NULL REFERENCES channels(id), user_id uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(channel_id, user_id))`,
    );
  }
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE channel_subscriptions');
    await queryRunner.query('DROP TABLE comment_reactions');
    await queryRunner.query('DROP TABLE video_reactions');
    await queryRunner.query('DROP TABLE video_comments');
  }
}
