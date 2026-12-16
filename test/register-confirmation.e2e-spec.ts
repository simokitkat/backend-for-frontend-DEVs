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

  // a fake sendConfirmationCode that each test can control; it also remembers each code it "sent"
  const sendConfirmationCode = vi.fn<
    (email: string, code: string) => Promise<void>
  >(async () => {});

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

  it('lets the user resend right away after a 503, and the new code works', async () => {
    sendConfirmationCode.mockRejectedValueOnce(new Error('SMTP is down')); // the registration email fails

    const registered = await request(app.getHttpServer())
      .post('/auth/register')
      .send(newUser);
    expect(registered.status).toBe(503);
    const challenge = await prisma.registrationChallenge.findFirstOrThrow(); // the kept attempt (503 has no attemptId in its body)

    // no clock trick here: nothing was sent, so the 60 s wait must not apply
    const resent = await request(app.getHttpServer())
      .post('/auth/register/resend')
      .send({ email: newUser.email });

    expect(resent.status).toBe(202); // not 429: the course's way forward after a 503 is a resend
    const code = sendConfirmationCode.mock.lastCall?.[1]; // the code of the email that did go out

    const confirmed = await request(app.getHttpServer())
      .post('/auth/register/confirm')
      .send({ attemptId: challenge.id, code });

    expect(confirmed.status).toBe(200); // the user finishes registration with the resent code
  });
});
