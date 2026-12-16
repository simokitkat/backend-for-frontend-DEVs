import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication, Logger } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { MailService } from '../src/mail/mail.service.js';

// Vitest moves this block above the imports, so the settings are set before AppModule reads them
vi.hoisted(() => {
  process.env.REGISTRATION_CONFIRMATION_ENABLED = 'true'; // the audit events live in the confirmation flow
  process.env.REGISTRATION_CONFIRMATION_METHOD = 'otp';
});

describe('Registration audit log (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  // the fake mailer remembers every call, so the test can read the code it "sent"
  const sendConfirmationCode = vi.fn<
    (email: string, code: string) => Promise<void>
  >(async () => {});

  // Every `new Logger(...)` in the app (ours and Nest's own) shares these 3 methods,
  // so spying on them records every log line, whatever prints it
  const logSpy = vi.spyOn(Logger.prototype, 'log');
  const warnSpy = vi.spyOn(Logger.prototype, 'warn');
  const errorSpy = vi.spyOn(Logger.prototype, 'error');

  // all recorded lines as plain text, one string per call
  function logLines() {
    return [logSpy, warnSpy, errorSpy]
      .flatMap((spy) => spy.mock.calls)
      .map((args) => args.map(String).join(' '));
  }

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
    logSpy.mockClear(); // forget the lines Nest printed while starting up
    warnSpy.mockClear();
    errorSpy.mockClear();
  });

  afterAll(async () => {
    await app.close();
  });

  it('writes a line for every event and never the email, password, hash, code or token', async () => {
    const http = () => request(app.getHttpServer());
    const mia = { email: 'audit-mia@example.com', password: 'Secret12345' };
    const bob = { email: 'audit-bob@example.com', password: 'Hidden67890' };
    const unknownToken = 'A'.repeat(43); // the right shape for a link token, but no row has it

    // 1. register → "pending" + "sent"
    const registered = await http().post('/auth/register').send(mia);
    expect(registered.status).toBe(202);
    const attemptId: string = registered.body.attemptId;
    const firstCode = sendConfirmationCode.mock.lastCall?.[1] ?? '';

    // 2. a wrong code → "wrong code ... (1 of 5)"
    const wrongCode = firstCode === '000000' ? '111111' : '000000';
    await http()
      .post('/auth/register/confirm')
      .send({ attemptId, code: wrongCode });

    // 3. the same email again → "email already registered"
    expect((await http().post('/auth/register').send(mia)).status).toBe(409);

    // 4. a resend (the last message is made 61 s old first) → a second "sent"
    await prisma.registrationChallenge.update({
      where: { id: attemptId },
      data: { lastSentAt: new Date(Date.now() - 61_000) },
    });
    expect(
      (await http().post('/auth/register/resend').send({ email: mia.email }))
        .status,
    ).toBe(202);
    const secondCode = sendConfirmationCode.mock.lastCall?.[1] ?? '';

    // 5. the right code → "confirmed"
    const confirmed = await http()
      .post('/auth/register/confirm')
      .send({ attemptId, code: secondCode });
    expect(confirmed.status).toBe(200);

    // 6. the same code again → "not found, already used or expired"
    await http()
      .post('/auth/register/confirm')
      .send({ attemptId, code: secondCode });

    // 7. a token no row has → "attempt unknown"
    await http().post('/auth/register/confirm').send({ token: unknownToken });

    // 8. the mailer fails, and its error quotes the address, as real SMTP errors can → "failed to send"
    sendConfirmationCode.mockRejectedValueOnce(
      new Error(`550 mailbox <${bob.email}> unavailable`),
    );
    expect((await http().post('/auth/register').send(bob)).status).toBe(503);

    // 9. Bob's attempt (kept after the 503, S16) with 5 wrong tries → "locked"
    const bobChallenge = await prisma.registrationChallenge.findFirstOrThrow({
      where: { user: { email: bob.email } },
    });
    await prisma.registrationChallenge.update({
      where: { id: bobChallenge.id },
      data: { attempts: 5 },
    });
    await http()
      .post('/auth/register/confirm')
      .send({ attemptId: bobChallenge.id, code: '123456' });

    const lines = logLines();

    // every event of course §1.5 left its line
    expect(lines).toEqual(
      expect.arrayContaining([
        `Registration pending: attempt ${attemptId}`,
        `Confirmation otp sent: attempt ${attemptId}`, // twice: register and resend
        `Confirmation refused: wrong code for attempt ${attemptId} (1 of 5)`,
        'Registration refused: email already registered',
        expect.stringContaining(
          `Registration confirmed: user ${confirmed.body.id}`,
        ),
        `Confirmation refused: attempt ${attemptId} not found, already used or expired`,
        'Confirmation refused: attempt unknown not found, already used or expired',
        `Confirmation otp failed to send: attempt ${bobChallenge.id}`,
        `Confirmation refused: attempt ${bobChallenge.id} locked`,
      ]),
    );

    // and no line holds a secret or a person's email
    const users = await prisma.user.findMany();
    const forbidden = [
      mia.password,
      bob.password,
      mia.email,
      bob.email,
      firstCode,
      secondCode,
      unknownToken,
      ...users.map((user) => user.passwordHash), // the stored argon2 hashes
    ];
    for (const secret of forbidden) {
      expect(secret).not.toBe(''); // guard: an empty string is "found" in every line
      for (const line of lines) {
        expect(line).not.toContain(secret);
      }
    }
  });
});
