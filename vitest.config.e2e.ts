import 'dotenv/config';
import { defineConfig } from 'vitest/config';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error('Your test database url is missing in the .env file!');
}

// '/app_test' → 'app_test'
const databaseName = new URL(testDatabaseUrl).pathname.slice(1);

if (!databaseName.includes('test')) {
  throw new Error('The tests must use the test database only');
}

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    env: {
      DATABASE_URL: testDatabaseUrl,
      REGISTRATION_CONFIRMATION_ENABLED: 'false',
    },
  },
});
