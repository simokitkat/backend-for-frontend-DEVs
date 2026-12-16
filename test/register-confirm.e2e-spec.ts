import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { randomUUID } from 'node:crypto';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { MailService } from '../src/mail/mail.service.js';

// Vitest moves this block above the imports, so the settings are set before AppModule reads them
vi.hoisted(() => {
  process.env.REGISTRATION_CONFIRMATION_ENABLED = 'true'; // confirm needs a pending user, so registration must make one
  process.env.REGISTRATION_CONFIRMATION_METHOD = 'otp';
});

describe('POST /auth/register/confirm (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  // the fake mailer remembers every call, so a test can read the code it "sent"
  const sendConfirmationCode = vi.fn<
    (email: string, code: string) => Promise<void>
  >(async () => {});

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(MailService)
      .useValue({ sendConfirmationCode })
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

  const newUser = { email: 'confirm1@example.com', password: 'Passw0rd123' };

  // registers newUser; returns its attemptId, the code the fake mailer got, and a code that is surely wrong
  async function register() {
    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send(newUser);

    const code = sendConfirmationCode.mock.lastCall?.[1]; // the 2nd argument of the last call: the code
    const wrongCode = code === '000000' ? '111111' : '000000'; // any 6 digits except the real code

    return { attemptId: res.body.attemptId, code, wrongCode };
  }

  function confirm(body: object) {
    return request(app.getHttpServer())
      .post('/auth/register/confirm')
      .send(body);
  }

  it('activates the user with the right code and answers 200 with id, email, status', async () => {
    const { attemptId, code } = await register();

    const res = await confirm({ attemptId, code });

    expect(res.status).toBe(200); // not 201: confirming creates nothing, so @HttpCode(200)
    expect(res.body).toEqual({
      id: expect.any(String), // any text: the id is random
      email: newUser.email,
      status: 'active',
    }); // toEqual fails on any extra field, so the password hash can't sneak in

    const challenge = await prisma.registrationChallenge.findUniqueOrThrow({
      where: { id: attemptId },
    });
    expect(challenge.consumedAt).not.toBeNull(); // the attempt is used up
  });

  it('rejects the same code a second time with 400', async () => {
    const { attemptId, code } = await register();
    await confirm({ attemptId, code });

    const again = await confirm({ attemptId, code });

    expect(again.status).toBe(400); // a code works once
  });

  it('rejects a body that breaks the rules with 400', async () => {
    const res = await confirm({ attemptId: 'abc', code: '12345' });

    expect(res.status).toBe(400); // not a uuid, and 5 digits instead of 6
  });

  it('answers 400 for an attempt that does not exist', async () => {
    const res = await confirm({ attemptId: randomUUID(), code: '123456' }); // a valid id that no row has

    expect(res.status).toBe(400); // the same answer as a wrong code: strangers learn nothing
  });

  it('answers 400 for an expired code and does not count it as a wrong try', async () => {
    const { attemptId, code } = await register();
    await prisma.registrationChallenge.update({
      where: { id: attemptId },
      data: { expiresAt: new Date(Date.now() - 1000) }, // 1 second ago: the 10 minutes are over
    });

    const res = await confirm({ attemptId, code }); // even the right code

    expect(res.status).toBe(400);
    const challenge = await prisma.registrationChallenge.findUniqueOrThrow({
      where: { id: attemptId },
    });
    expect(challenge.attempts).toBe(0); // too late is not a wrong guess
  });

  it('counts 5 wrong codes, then answers 429 even to the right code', async () => {
    const { attemptId, code, wrongCode } = await register();

    for (let i = 1; i <= 5; i++) {
      const res = await confirm({ attemptId, code: wrongCode });
      expect(res.status).toBe(400); // wrong tries 1 to 5 are plain wrong codes
    }

    const challenge = await prisma.registrationChallenge.findUniqueOrThrow({
      where: { id: attemptId },
    });
    expect(challenge.attempts).toBe(5); // every wrong try was counted
    expect(challenge.consumedAt).toBeNull(); // our design: only a success sets consumed_at

    const sixth = await confirm({ attemptId, code }); // the RIGHT code, but too late

    expect(sixth.status).toBe(429); // the attempt is locked
    const user = await prisma.user.findUniqueOrThrow({
      where: { email: newUser.email },
    });
    expect(user.status).toBe('pending'); // the lock kept the user from being activated
  });

  it('accepts the right code as the 5th try', async () => {
    const { attemptId, code, wrongCode } = await register();

    for (let i = 1; i <= 4; i++) {
      await confirm({ attemptId, code: wrongCode }); // 4 wrong tries
    }

    const fifth = await confirm({ attemptId, code });

    expect(fifth.status).toBe(200); // the course: "the fifth attempt can still succeed"
  });

  it('works without ever reading the confirmation flag', async () => {
    const { attemptId, code } = await register();
    const config = app.get(ConfigService);
    const getSpy = vi.spyOn(config, 'get'); // records every setting the app reads from now on

    const res = await confirm({ attemptId, code });

    expect(res.status).toBe(200);
    // the flag only decides NEW registrations; a pending user can still confirm after it is turned off
    expect(getSpy).not.toHaveBeenCalledWith(
      'REGISTRATION_CONFIRMATION_ENABLED',
    );
    getSpy.mockRestore();
  });

  it('lets only one of two right confirms succeed, even when both read the row before either wrote', async () => {
    const { attemptId, code } = await register();
    // a copy of the row while it is still unused
    const unusedRow = await prisma.registrationChallenge.findUniqueOrThrow({
      where: { id: attemptId },
    });

    const first = await confirm({ attemptId, code });
    expect(first.status).toBe(200);

    // the second request read the row "a moment too early": its findUnique gets the unused copy,
    // so the checks at the top of confirmRegistration let it through, and only the S17.6 guard is left
    vi.spyOn(prisma.registrationChallenge, 'findUnique').mockResolvedValueOnce(
      unusedRow,
    );

    const second = await confirm({ attemptId, code });

    expect(second.status).toBe(400); // updateMany changed 0 rows, so count === 0 stopped it
  });
});
