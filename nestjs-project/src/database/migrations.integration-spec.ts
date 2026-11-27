import { randomBytes } from 'node:crypto';
import { DataSource } from 'typeorm';
import { User } from '../users/entities/user.entity';
import { Channel } from '../channels/entities/channel.entity';
import { RefreshToken } from '../auth/entities/refresh-token.entity';
import { VerificationToken } from '../auth/entities/verification-token.entity';
import { CreateUsersAndChannels1775687773260 } from './migrations/1775687773260-CreateUsersAndChannels';
import { CreateAuthTokens1777579850478 } from './migrations/1777579850478-CreateAuthTokens';
import { createTestDataSource } from '../test/create-test-data-source';

const MANAGED_TABLES = [
  'users',
  'channels',
  'refresh_tokens',
  'verification_tokens',
];

describe('Database migrations (integration)', () => {
  let dataSource: DataSource;
  let admin: DataSource;
  const database = `migration_test_${randomBytes(12).toString('hex')}`;
  let created = false;

  beforeAll(async () => {
    admin = createTestDataSource([], { synchronize: false });
    await admin.initialize();
    try {
      await admin.query(`CREATE DATABASE "${database}"`);
      created = true;
      const base = createTestDataSource(
        [User, Channel, RefreshToken, VerificationToken],
        {
          synchronize: false,
          migrations: [
            CreateUsersAndChannels1775687773260,
            CreateAuthTokens1777579850478,
          ],
        },
      );
      dataSource = new DataSource({
        ...base.options,
        database,
      } as typeof base.options);
      await dataSource.initialize();
    } catch (error) {
      try {
        if (dataSource?.isInitialized) await dataSource.destroy();
        if (created) await admin.query(`DROP DATABASE "${database}"`);
      } catch (cleanupError) {
        console.error('Migration test database cleanup failed', cleanupError);
      }
      if (admin.isInitialized)
        await admin
          .destroy()
          .catch((cleanupError) =>
            console.error(
              'Migration test connection cleanup failed',
              cleanupError,
            ),
          );
      throw error;
    }
  });

  afterAll(async () => {
    try {
      if (dataSource?.isInitialized) await dataSource.destroy();
      if (created && admin?.isInitialized)
        await admin.query(`DROP DATABASE "${database}"`);
    } finally {
      if (admin?.isInitialized) await admin.destroy();
    }
  });

  it('should apply all migrations and create all four tables', async () => {
    const ranMigrations = await dataSource.runMigrations();

    expect(ranMigrations).toHaveLength(2);

    const result = await dataSource.query<{ table_name: string }[]>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name = ANY($1::text[])
       ORDER BY table_name`,
      [MANAGED_TABLES],
    );
    const tableNames = result.map((r) => r.table_name);
    expect(tableNames).toEqual([
      'channels',
      'refresh_tokens',
      'users',
      'verification_tokens',
    ]);
  });

  it('should revert the last migration and remove token tables', async () => {
    await dataSource.undoLastMigration();

    const result = await dataSource.query<{ table_name: string }[]>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name = ANY($1::text[])`,
      [['refresh_tokens', 'verification_tokens']],
    );
    expect(result).toHaveLength(0);
  });
  it('reapplies the reverted migration and preserves its history', async () => {
    const migrations = await dataSource.runMigrations();
    expect(migrations).toHaveLength(1);
    const history = await dataSource.query<{ name: string }[]>(
      'SELECT name FROM migrations ORDER BY id',
    );
    expect(history.map((entry) => entry.name)).toEqual([
      'CreateUsersAndChannels1775687773260',
      'CreateAuthTokens1777579850478',
    ]);
  });

  it('enforces foreign keys and unique user email', async () => {
    const constraints = await dataSource.query<
      { contype: string; definition: string }[]
    >(
      `SELECT contype, pg_get_constraintdef(oid) AS definition FROM pg_constraint
       WHERE conrelid IN ('public.users'::regclass, 'public.channels'::regclass)`,
    );
    expect(
      constraints.some(
        (c) => c.contype === 'f' && c.definition.includes('users'),
      ),
    ).toBe(true);
    expect(
      constraints.some(
        (c) => c.contype === 'u' && c.definition.includes('email'),
      ),
    ).toBe(true);
  });

  it('rolls back a migration failure caused by a leftover enum and recovers', async () => {
    await dataSource.undoLastMigration();
    await dataSource.query(
      `CREATE TYPE public.verification_tokens_type_enum AS ENUM ('stale')`,
    );
    await expect(dataSource.runMigrations()).rejects.toThrow();
    const before = await dataSource.query<{ name: string }[]>(
      'SELECT name FROM migrations ORDER BY id',
    );
    expect(before.map((entry) => entry.name)).toEqual([
      'CreateUsersAndChannels1775687773260',
    ]);
    await dataSource.query('DROP TYPE public.verification_tokens_type_enum');
    expect(await dataSource.runMigrations()).toHaveLength(1);
  });
});
