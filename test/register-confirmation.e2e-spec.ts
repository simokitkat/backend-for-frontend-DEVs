import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { MailService } from '../src/mail/mail.service.js';

// Vitest moves this block above the imports, so the settings are set before AppModule reads them
vi.hoisted(() => {
  process.env.REGISTRATION_CONFIRMATION_ENABLED = 'true'; // this file only; the config pins 'false' for the rest
  process.env.REGISTRATION_CONFIRMATION_METHOD = 'otp'; // pinned too: later we may put another method in .env
});

describe('POST /auth/register with confirmation on (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  // a fake sendConfirmationCode that each test can control
  const sendConfirmationCode = vi.fn(async () => {});

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MailService) // in this test, don't use the real MailService…
      .useValue({ sendConfirmationCode }) // …use this object: same method name, sends nothing (unless a test says otherwise)
      .compile();

    app = moduleFixture.createNestApplication();

    await app.init();

    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await prisma.user.deleteMany();
  });

  afterAll(async () => {
    await app.close();
  });

  const newUser = { email: 'email1@example.com', password: 'Passw0rd123' };

  it('answers 202 with the contract fields and nothing secret', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send(newUser);

    expect(res.status).toBe(202); // the status for "confirmation required"
    expect(res.body).toEqual({
      confirmationRequired: true,
      method: 'otp',
      attemptId: expect.any(String), // any text: the id is random
      expiresInSeconds: 600,
      resendAfterSeconds: 60,
    });
  });

  it('saves a pending user and its challenge, and the answer holds no secret', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send(newUser);

    const user = await prisma.user.findUniqueOrThrow({
      where: { email: newUser.email },
    });
    expect(user.status).toBe('pending'); // not confirmed yet, so not 'active'

    // the challenge is found by the attemptId from the answer
    const challenge = await prisma.registrationChallenge.findUniqueOrThrow({
      where: { id: res.body.attemptId },
    });
    expect(challenge.userId).toBe(user.id); // the challenge belongs to this user
    expect(challenge.secretHash).toHaveLength(64); // HMAC-SHA256 as hex is 64 characters
    expect(challenge.expiresAt.getTime() - challenge.lastSentAt.getTime()).toBe(
      600_000,
    ); // 10 minutes in milliseconds: 600 s × 1000

    expect(JSON.stringify(res.body)).not.toContain(challenge.secretHash);
  });

  it('rejects a second registration with 409 and keeps one user and one challenge', async () => {
    const first = await request(app.getHttpServer())
      .post('/auth/register')
      .send(newUser);
    expect(first.status).toBe(202);

    const second = await request(app.getHttpServer())
      .post('/auth/register')
      .send(newUser);

    expect(second.status).toBe(409); // the email is taken
    expect(await prisma.user.count()).toBe(1); // still only the first user
    expect(await prisma.registrationChallenge.count()).toBe(1); // the failed attempt left no extra challenge
  });

  it('answers 503 when the email fails, keeps the rows, and a second try gets 409', async () => {
    // the next email fails, like Mailpit being stopped; later calls succeed again
    sendConfirmationCode.mockRejectedValueOnce(new Error('SMTP is down'));

    const first = await request(app.getHttpServer())
      .post('/auth/register')
      .send(newUser);
    expect(first.status).toBe(503); // the mail service is down, which is not a bug in our code (that would be 500)

    // the transaction committed before the email, so the user is kept…
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: newUser.email },
    });
    expect(user.status).toBe('pending'); // …still waiting for confirmation
    expect(await prisma.registrationChallenge.count()).toBe(1); // …and so is the challenge (both or neither, S14)

    const second = await request(app.getHttpServer())
      .post('/auth/register')
      .send(newUser);
    expect(second.status).toBe(409); // the email is taken; the user's way forward is resend (S19)
  });
});
