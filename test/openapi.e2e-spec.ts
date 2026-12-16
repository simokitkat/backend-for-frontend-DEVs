import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';

describe('OpenAPI description (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();

    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  // the test app skips main.ts, so it builds the document the same way main.ts does
  function statusesOf(path: string) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().build(),
    );
    const responses = document.paths[path]?.post?.responses ?? {};

    return Object.keys(responses).sort(); // e.g. ['201', '202', ...], in a fixed order
  }

  it('lists every status code of POST /auth/register', () => {
    // 201 flag off, 202 flag on, 400 bad body, 409 taken, 429 rate limit, 503 mail failed
    expect(statusesOf('/auth/register')).toEqual([
      '201',
      '202',
      '400',
      '409',
      '429',
      '503',
    ]);
  });

  it('lists every status code of POST /auth/register/confirm', () => {
    // 200 confirmed, 400 bad body or wrong/expired/used secret, 429 locked after 5 wrong codes
    expect(statusesOf('/auth/register/confirm')).toEqual(['200', '400', '429']);
  });

  it('lists every status code of POST /auth/register/resend', () => {
    // 202 sent, 400 bad body or nothing pending, 429 within 60 s or rate limit, 503 mail failed
    expect(statusesOf('/auth/register/resend')).toEqual([
      '202',
      '400',
      '429',
      '503',
    ]);
  });
});
