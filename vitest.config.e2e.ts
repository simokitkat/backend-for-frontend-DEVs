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
      SECRETS_HMAC_KEY: '0'.repeat(32), // blank: any made-up text of 32+ characters because the min is 32 as in env.schema.ts
      SMTP_HOST: 'localhost',
      SMTP_PORT: '1025',
      MAIL_FROM: 'no-reply@example.com',
      CONFIRM_EMAIL_URL: 'http://localhost:5173/confirm-email',
      REGISTER_RATE_LIMIT: '1000', // far above what one test file sends in a minute, so the existing tests never hit the limit
    },
    fileParallelism: false, // one test file at a time: they share one database
  },
});
