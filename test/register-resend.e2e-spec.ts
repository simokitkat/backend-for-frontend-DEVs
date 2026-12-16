import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { MailService } from '../src/mail/mail.service.js';

// Vitest moves this block above the imports, so the settings are set before AppModule reads them
vi.hoisted(() => {
  process.env.REGISTRATION_CONFIRMATION_ENABLED = 'true'; // resend needs a pending user, so registration must make one
  process.env.REGISTRATION_CONFIRMATION_METHOD = 'otp';
});

describe('POST /auth/register/resend (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  // the fake mailer remembers every call, so a test can read the code or token it "sent"
  const sendConfirmationCode = vi.fn<
    (email: string, code: string) => Promise<void>
  >(async () => {});
  const sendConfirmationLink = vi.fn<
    (email: string, token: string) => Promise<void>
  >(async () => {});

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MailService)
      .useValue({ sendConfirmationCode, sendConfirmationLink })
      .compile();

    app = moduleFixture.createNestApplication();

    await app.init();

    prisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    await prisma.user.deleteMany(); // the challenges go too (ON DELETE CASCADE, S12)
  });

  afterAll(async () => {
    await app.close();
  });

  const newUser = { email: 'resend1@example.com', password: 'Passw0rd123' };

  // registers newUser; returns its attemptId and the code the fake mailer got
  async function register() {
    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send(newUser);

    const code = sendConfirmationCode.mock.lastCall?.[1]; // the 2nd argument of the last call: the code

    return { attemptId: res.body.attemptId as string, code };
  }

  function resend(email = newUser.email) {
    return request(app.getHttpServer())
      .post('/auth/register/resend')
      .send({ email });
  }

  function confirm(body: object) {
    return request(app.getHttpServer())
      .post('/auth/register/confirm')
      .send(body);
  }

  // pretends the last message went out 61 seconds ago, so the 60 s wait is over
  async function allowResend(attemptId: string) {
    await prisma.registrationChallenge.update({
      where: { id: attemptId },
      data: { lastSentAt: new Date(Date.now() - 61_000) },
    });
  }

  function readChallenge(attemptId: string) {
    return prisma.registrationChallenge.findUniqueOrThrow({
      where: { id: attemptId },
    });
  }

  it('rejects a body that is not a valid email with 400', async () => {
    const res = await resend('nope');

    expect(res.status).toBe(400); // Zod stops it: the same email rule as register
  });

  it('answers 400 for an email that never registered', async () => {
    const res = await resend('ghost@example.com');

    expect(res.status).toBe(400); // no challenge row: nothing to resend (our decision for the course gap)
    expect(res.body.message).toBe('No pending registration for this email');
  });

  it('answers the same 400 for an account that is already confirmed', async () => {
    const { attemptId, code } = await register();
    await confirm({ attemptId, code });
    await allowResend(attemptId); // so the 60 s wait is not what stops it

    const res = await resend();

    expect(res.status).toBe(400); // consumed attempt: the user is active, nothing to resend
    expect(res.body.message).toBe('No pending registration for this email'); // same text as an unknown email
  });

  it('answers 429 right after registration and leaves the row untouched', async () => {
    const { attemptId } = await register();
    const before = await readChallenge(attemptId);

    const res = await resend(); // the first message went out less than a second ago

    expect(res.status).toBe(429); // the course: no more than once per 60 seconds
    const after = await readChallenge(attemptId);
    expect(after.secretHash).toBe(before.secretHash); // the old code still works
  });

  it('after 60 s sends a new code, resets the counter, restarts the TTL and kills the old code', async () => {
    const { attemptId, code: oldCode } = await register();
    await prisma.registrationChallenge.update({
      where: { id: attemptId },
      data: {
        attempts: 5, // locked by 5 wrong codes: a resend must unlock it
        lastSentAt: new Date(Date.now() - 61_000),
        expiresAt: new Date(Date.now() + 60_000), // only 1 minute of TTL left
      },
    });

    const res = await resend();

    expect(res.status).toBe(202);
    expect(res.body).toEqual({
      confirmationRequired: true,
      method: 'otp',
      attemptId, // the same id: one challenge row per user, updated in place (S12)
      expiresInSeconds: 600,
      resendAfterSeconds: 60,
    }); // toEqual fails on any extra field, so the code can't sneak into the response

    const newCode = sendConfirmationCode.mock.lastCall?.[1];
    expect(newCode).toMatch(/^\d{6}$/); // a fresh 6-digit code went out by mail

    const challenge = await readChallenge(attemptId);
    expect(challenge.attempts).toBe(0); // the counter starts again
    expect(challenge.expiresAt.getTime()).toBeGreaterThan(
      Date.now() + 590_000, // about 10 minutes from now again, not the 1 minute that was left
    );

    // a 1-in-a-million chance that the new code equals the old one; then this check would be wrong
    const withOld = await confirm({ attemptId, code: oldCode });
    expect(withOld.status).toBe(400); // its hash was overwritten

    const withNew = await confirm({ attemptId, code: newCode });
    expect(withNew.status).toBe(200);
  });

  it('answers 429 to a second resend right after a successful one', async () => {
    const { attemptId } = await register();
    await allowResend(attemptId);
    await resend(); // 202, and lastSentAt is now "just now"

    const again = await resend();

    expect(again.status).toBe(429); // the 60 s wait starts again from every message
  });

  it('lets an expired attempt be resent, and the new code works', async () => {
    const { attemptId } = await register();
    await prisma.registrationChallenge.update({
      where: { id: attemptId },
      data: {
        lastSentAt: new Date(Date.now() - 11 * 60_000), // 11 minutes ago
        expiresAt: new Date(Date.now() - 60_000), // the 10 minutes ended 1 minute ago
      },
    });

    const res = await resend();

    expect(res.status).toBe(202); // expired is exactly why people resend
    const newCode = sendConfirmationCode.mock.lastCall?.[1];
    const confirmed = await confirm({ attemptId, code: newCode });
    expect(confirmed.status).toBe(200);
  });

  it("uses the row's own method: a magic_link attempt gets a new link, even though config says otp", async () => {
    const { attemptId } = await register();
    await prisma.registrationChallenge.update({
      where: { id: attemptId },
      data: {
        method: 'magic_link', // as if the user registered while the server used links
        lastSentAt: new Date(Date.now() - 61_000),
      },
    });

    const res = await resend();

    expect(res.status).toBe(202);
    expect(res.body.method).toBe('magic_link'); // from the row, not from REGISTRATION_CONFIRMATION_METHOD
    const token = sendConfirmationLink.mock.lastCall?.[1];
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/); // a link token, not a 6-digit code

    const confirmed = await confirm({ token });
    expect(confirmed.status).toBe(200); // the new token's hash is in the row
  });

  it('works without ever reading the confirmation flag', async () => {
    const { attemptId } = await register();
    await allowResend(attemptId);
    const config = app.get(ConfigService);
    const getSpy = vi.spyOn(config, 'get'); // records every setting the app reads from now on

    const res = await resend();

    expect(res.status).toBe(202);
    // the flag only decides NEW registrations; a pending user can still get a message after it is turned off
    expect(getSpy).not.toHaveBeenCalledWith(
      'REGISTRATION_CONFIRMATION_ENABLED',
    );
    getSpy.mockRestore();
  });

  it('answers 503 when the mail cannot be sent', async () => {
    const { attemptId } = await register();
    await allowResend(attemptId);
    sendConfirmationCode.mockRejectedValueOnce(new Error('SMTP is down')); // the next send fails

    const res = await resend();

    expect(res.status).toBe(503); // the same answer as a failed registration email (S16)
  });

  it('lets the next resend through right away after a failed one, and its code works', async () => {
    const { attemptId } = await register();
    await allowResend(attemptId);
    sendConfirmationCode.mockRejectedValueOnce(new Error('SMTP is down')); // the next send fails

    const failed = await resend();
    expect(failed.status).toBe(503);

    const again = await resend(); // right away: no clock trick

    expect(again.status).toBe(202); // not 429: the failed email never reached the user, so no wait
    const newCode = sendConfirmationCode.mock.lastCall?.[1];
    const confirmed = await confirm({ attemptId, code: newCode });
    expect(confirmed.status).toBe(200); // the code that did go out works
  });

  it('lets only one of two resends through, even when both read the row before either wrote', async () => {
    const { attemptId } = await register();
    await allowResend(attemptId);
    // a copy of the row while its last message is still 61 s old
    const oldRow = await readChallenge(attemptId);

    const first = await resend();
    expect(first.status).toBe(202);

    // the second request read the row "a moment too early": its findFirst gets the old copy,
    // so the 60 s check passes, and only the lastSentAt condition in updateMany is left
    vi.spyOn(prisma.registrationChallenge, 'findFirst').mockResolvedValueOnce(
      oldRow,
    );

    const second = await resend();

    expect(second.status).toBe(429); // updateMany changed 0 rows, so count === 0 stopped it
  });
});
