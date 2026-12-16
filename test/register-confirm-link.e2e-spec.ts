import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { MailService } from '../src/mail/mail.service.js';

// Vitest moves this block above the imports, so the settings are set before AppModule reads them
vi.hoisted(() => {
  process.env.REGISTRATION_CONFIRMATION_ENABLED = 'true'; // confirm needs a pending user
  process.env.REGISTRATION_CONFIRMATION_METHOD = 'magic_link'; // this file tests the link flow
});

describe('POST /auth/register/confirm with a link token (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  // the fake mailer remembers every call, so a test can read the token it "sent"
  const sendConfirmationLink = vi.fn<
    (email: string, token: string) => Promise<void>
  >(async () => {});

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MailService)
      .useValue({ sendConfirmationLink })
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

  const newUser = { email: 'link1@example.com', password: 'Passw0rd123' };

  // registers newUser; returns the 202 response and the token the fake mailer got
  async function register() {
    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send(newUser);

    const token = sendConfirmationLink.mock.lastCall?.[1]; // the 2nd argument of the last call: the token

    return { res, token };
  }

  function confirm(body: object) {
    return request(app.getHttpServer())
      .post('/auth/register/confirm')
      .send(body);
  }

  it('emails a 43-character token and keeps it out of the response and the database', async () => {
    const { res, token } = await register();

    expect(res.status).toBe(202);
    expect(res.body.method).toBe('magic_link'); // the server setting chose the link
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 random bytes as base64url (S18.1)
    expect(JSON.stringify(res.body)).not.toContain(token); // the token travels only in the email

    const challenge = await prisma.registrationChallenge.findUniqueOrThrow({
      where: { id: res.body.attemptId },
    });
    expect(challenge.secretHash).not.toBe(token); // the database keeps only the hash
  });

  it('activates the user with the token and answers 200 with id, email, status', async () => {
    const { token } = await register();

    const res = await confirm({ token }); // no attemptId: the token alone finds the row

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: expect.any(String), // any text: the id is random
      email: newUser.email,
      status: 'active',
    }); // toEqual fails on any extra field, so the password hash can't sneak in
  });

  it('rejects the same token a second time with 400', async () => {
    const { token } = await register();
    await confirm({ token });

    const again = await confirm({ token });

    expect(again.status).toBe(400); // a link works once
  });

  it('answers 400 for a well-shaped token that no row has', async () => {
    await register();

    const res = await confirm({ token: 'A'.repeat(43) }); // the right shape, but made up

    expect(res.status).toBe(400); // its hash matches no row: the same answer as a wrong code
  });

  it('rejects a token of the wrong shape with 400', async () => {
    const res = await confirm({ token: 'abc' });

    expect(res.status).toBe(400); // Zod stops it: not 43 URL-safe characters
  });

  it('answers 400 for an expired token and keeps the user pending', async () => {
    const { res: registered, token } = await register();
    await prisma.registrationChallenge.update({
      where: { id: registered.body.attemptId },
      data: { expiresAt: new Date(Date.now() - 1000) }, // 1 second ago: the 10 minutes are over
    });

    const res = await confirm({ token });

    expect(res.status).toBe(400);
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: newUser.email },
    });
    expect(user.status).toBe('pending'); // too late: nothing was activated
  });

  it('kills the old link after a resend, and the new link works', async () => {
    const { res: registered, token: oldToken } = await register();
    await prisma.registrationChallenge.update({
      where: { id: registered.body.attemptId },
      data: { lastSentAt: new Date(Date.now() - 61_000) }, // pretend the link went out 61 s ago, so resend is allowed
    });

    const resent = await request(app.getHttpServer())
      .post('/auth/register/resend')
      .send({ email: newUser.email });
    expect(resent.status).toBe(202);
    const newToken = sendConfirmationLink.mock.lastCall?.[1]; // the token in the new email

    const withOld = await confirm({ token: oldToken });
    expect(withOld.status).toBe(400); // the course: a resend consumes the old token (its hash was overwritten)

    const withNew = await confirm({ token: newToken });
    expect(withNew.status).toBe(200);
  });
});
