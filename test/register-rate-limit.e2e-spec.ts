import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

// Vitest moves this block above the imports, so the setting is set before AppModule reads it
vi.hoisted(() => {
  process.env.REGISTER_RATE_LIMIT = '2'; // this file only: a low limit, so the 3rd request is blocked; the config pins '1000' for the rest
});

describe('rate limit on register and resend (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  // a NEW app before each test (the other files build one per file):
  // the request count lives in the app's memory, so a new app starts every test from zero
  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();

    await app.init();

    prisma = app.get(PrismaService);
    await prisma.user.deleteMany();
  });

  afterEach(async () => {
    await app.close();
  });

  const register = (email: string) =>
    request(app.getHttpServer())
      .post('/auth/register')
      .send({ email, password: 'Passw0rd123' });

  const resend = (email: string) =>
    request(app.getHttpServer()).post('/auth/register/resend').send({ email });

  it('lets 2 registrations through, then answers 429 with Retry-After and saves no 3rd user', async () => {
    expect((await register('a1@example.com')).status).toBe(201); // confirmation is off in the e2e config, so 201
    expect((await register('a2@example.com')).status).toBe(201);

    const third = await register('a3@example.com');

    expect(third.status).toBe(429);
    expect(third.headers['retry-after']).toBe('60'); // seconds until the 1-minute window ends (headers are always text)
    expect(third.body).toEqual({
      statusCode: 429,
      message: 'ThrottlerException: Too Many Requests', // the library's own message
    });
    expect(await prisma.user.count()).toBe(2); // the 3rd request never reached your service
  });

  it('blocks before validation: a 3rd request with a broken body gets 429, not 400', async () => {
    await register('a1@example.com');
    await register('a2@example.com');

    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: 'not-an-email', password: 'x' }); // would be 400 if it got as far as the schema

    expect(res.status).toBe(429); // the gatekeeper runs before the schema check
  });

  it('limits resend too, and blocks before your S19 code runs', async () => {
    // an unknown email: your S19 rule answers 400 …
    expect((await resend('nobody@example.com')).status).toBe(400);
    expect((await resend('nobody@example.com')).status).toBe(400);

    // … until the limit is used up: then the gatekeeper answers instead
    const third = await resend('nobody@example.com');

    expect(third.status).toBe(429);
    expect(third.headers['retry-after']).toBe('60');
  });

  it('keeps a separate count per route: a used-up register does not block resend', async () => {
    await register('a1@example.com');
    await register('a2@example.com');
    expect((await register('a3@example.com')).status).toBe(429); // register's count is used up

    expect((await resend('nobody@example.com')).status).toBe(400); // resend's count is still at 0, so S19 answers as usual
  });
});
