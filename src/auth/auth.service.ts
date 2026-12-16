import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import type { ChallengeMethod } from '../generated/prisma/enums.js';
import { RegisterBody } from './register.schema.js';
import { ConfigService } from '@nestjs/config';
import { Env } from '../config/env.schema.js';
import { randomUUID } from 'node:crypto';
import {
  generateOtp,
  generateToken,
  hashOtp,
  hashToken,
  verifyOtp,
} from './secrets.js';
import { MailService } from '../mail/mail.service.js';
import { ConfirmBody } from './confirm.schema.js';
import { ResendBody } from './resend.schema.js';

const CODE_TTL_SECONDS = 600; // the code lives 10 minutes
const RESEND_AFTER_SECONDS = 60; // a new code may be asked for after 1 minute
const INVALID_CODE_MESSAGE = "This code doesn't work or has expired";
const MAX_WRONG_CODES = 5;
const TOO_MANY_TRIES_MESSAGE = 'You made too many incorrect attempts';
const NOTHING_TO_RESEND_MESSAGE = 'No pending registration for this email';
const RESEND_TOO_SOON_MESSAGE = 'Please wait a minute before asking again';

@Injectable()
export class AuthService {
  // Nest's built-in printer; every line it prints is tagged [AuthService].
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly mailer: MailService,
  ) {}

  async registerUser(body: RegisterBody) {
    const confirmationOn = this.config.get('REGISTRATION_CONFIRMATION_ENABLED');

    try {
      const passwordHash = await argon2.hash(body.password);

      if (confirmationOn) {
        const attemptId = randomUUID();
        const method = this.config.get('REGISTRATION_CONFIRMATION_METHOD');
        const { secret, secretHash } = this.makeSecret(method, attemptId);

        const now = new Date();
        const expiryTime = new Date(now.getTime() + CODE_TTL_SECONDS * 1000);

        await this.prisma.$transaction(async (tx) => {
          const user = await tx.user.create({
            data: { email: body.email, passwordHash, status: 'pending' },
          });

          await tx.registrationChallenge.create({
            data: {
              id: attemptId,
              userId: user.id,
              method,
              secretHash,
              lastSentAt: now,
              expiresAt: expiryTime,
            },
          });
        });

        // the rows are saved; logged before sending, so a mail failure later still shows this line
        this.logger.log(`Registration pending: attempt ${attemptId}`);

        await this.sendSecret(method, attemptId, body.email, secret);

        return {
          confirmationRequired: true,
          method,
          attemptId,
          expiresInSeconds: CODE_TTL_SECONDS,
          resendAfterSeconds: RESEND_AFTER_SECONDS,
        };
      }

      // Confirmation is OFF. Save the user as active
      const user = await this.prisma.user.create({
        data: { email: body.email, passwordHash, status: 'active' },
        select: { id: true, email: true, status: true },
      });

      this.logger.log(`Registration done (no confirmation): user ${user.id}`);

      return user;
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        // no id to name here: the new row was never created
        this.logger.warn('Registration refused: email already registered');
        throw new ConflictException('Email is already registered');
      }

      throw err;
    }
  }

  async confirmRegistration(body: ConfirmBody) {
    const key = this.config.get('SECRETS_HMAC_KEY');

    // token → hash it and let the unique index find the row
    // code  → find the row by its id
    const challenge =
      'token' in body
        ? await this.prisma.registrationChallenge.findUnique({
            where: { secretHash: hashToken(key, body.token) },
          })
        : await this.prisma.registrationChallenge.findUnique({
            where: { id: body.attemptId },
          });

    // 1. no such attempt,  already used, or expired → 400
    if (
      !challenge ||
      challenge.consumedAt ||
      challenge.expiresAt.getTime() <= Date.now()
    ) {
      this.logger.warn(
        `Confirmation refused: attempt ${challenge?.id ?? 'unknown'} not found, already used or expired`,
      );
      throw new BadRequestException(INVALID_CODE_MESSAGE);
    }

    // 2. locked by 5 wrong codes → 429, even if this code is right
    if (challenge.attempts >= MAX_WRONG_CODES) {
      this.logger.warn(`Confirmation refused: attempt ${challenge.id} locked`);
      throw new HttpException(
        TOO_MANY_TRIES_MESSAGE,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // 3. compare the typed code with the stored hash
    if ('code' in body) {
      const codeIsRight = verifyOtp(
        this.config.get('SECRETS_HMAC_KEY'),
        body.attemptId,
        body.code,
        challenge.secretHash,
      );

      if (!codeIsRight) {
        // update returns the changed row, so the log shows the real count
        const counted = await this.prisma.registrationChallenge.update({
          where: { id: challenge.id },
          data: { attempts: { increment: 1 } },
        });

        this.logger.warn(
          `Confirmation refused: wrong code for attempt ${challenge.id} (${counted.attempts} of ${MAX_WRONG_CODES})`,
        );
        throw new BadRequestException(INVALID_CODE_MESSAGE);
      }
    }

    // right code → use up the attempt and activate the user: both, or neither
    const user = await this.prisma.$transaction(async (tx) => {
      const consumed = await tx.registrationChallenge.updateMany({
        where: { id: challenge.id, consumedAt: null },
        data: { consumedAt: new Date() },
      });

      // 0 rows → another request used this attempt a moment ago
      if (consumed.count === 0) {
        this.logger.warn(
          `Confirmation refused: attempt ${challenge.id} used by a parallel request`,
        );
        throw new BadRequestException(INVALID_CODE_MESSAGE);
      }

      // TODO RBAC (module 2): give this user the `user` role here, in this transaction

      return tx.user.update({
        where: { id: challenge.userId }, // the row tells us whose attempt this is
        data: { status: 'active' },
        select: { id: true, email: true, status: true }, // never send the password hash
      });
    });

    this.logger.log(
      `Registration confirmed: user ${user.id} (attempt ${challenge.id})`,
    );

    return user;
  }

  async resendConfirmation(body: ResendBody) {
    // "find the challenge whose user has this email": Prisma joins users for us
    const challenge = await this.prisma.registrationChallenge.findFirst({
      where: { user: { email: body.email } },
    });

    // unknown email, registered with confirmation off, or already confirmed → one 400
    // expired or locked (5 wrong codes) is NOT refused: a resend is how the user gets out of those
    if (!challenge || challenge.consumedAt) {
      throw new BadRequestException(NOTHING_TO_RESEND_MESSAGE);
    }

    // the last message must be at least 60 s old
    const cutoff = new Date(Date.now() - RESEND_AFTER_SECONDS * 1000);
    if (challenge.lastSentAt > cutoff) {
      throw new HttpException(
        RESEND_TOO_SOON_MESSAGE,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // the row's own method, not config: works even if the flag or the method changed since registration
    const { secret, secretHash } = this.makeSecret(
      challenge.method,
      challenge.id,
    );
    const now = new Date();

    // ONE update: new secret (the old one stops matching), attempts back to 0, TTL restarted.
    // The where repeats the 60 s rule, so of two resends at the same moment only one changes the row
    const updated = await this.prisma.registrationChallenge.updateMany({
      where: {
        id: challenge.id,
        consumedAt: null,
        lastSentAt: { lte: cutoff },
      },
      data: {
        secretHash,
        attempts: 0,
        lastSentAt: now,
        expiresAt: new Date(now.getTime() + CODE_TTL_SECONDS * 1000),
      },
    });

    // 0 rows → another resend got there a moment ago
    if (updated.count === 0) {
      throw new HttpException(
        RESEND_TOO_SOON_MESSAGE,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    await this.sendSecret(challenge.method, challenge.id, body.email, secret);

    return {
      confirmationRequired: true,
      method: challenge.method,
      attemptId: challenge.id, // one row per user: the id never changes
      expiresInSeconds: CODE_TTL_SECONDS,
      resendAfterSeconds: RESEND_AFTER_SECONDS,
    };
  }

  // a code or a token, plus its hash; used by register and by resend
  private makeSecret(method: ChallengeMethod, attemptId: string) {
    const key = this.config.get('SECRETS_HMAC_KEY');
    const secret = method === 'otp' ? generateOtp() : generateToken();
    const secretHash =
      method === 'otp'
        ? hashOtp(key, attemptId, secret)
        : hashToken(key, secret);

    return { secret, secretHash };
  }

  // mails the code or the link; any mail error becomes 503
  // attemptId is only for the log line: register and resend both pass it, so one place logs every send
  private async sendSecret(
    method: ChallengeMethod,
    attemptId: string,
    email: string,
    secret: string,
  ) {
    try {
      if (method === 'otp') {
        await this.mailer.sendConfirmationCode(email, secret);
      } else {
        await this.mailer.sendConfirmationLink(email, secret);
      }
      this.logger.log(`Confirmation ${method} sent: attempt ${attemptId}`);
    } catch {
      // the error itself is not logged: an SMTP error can quote the recipient's address
      this.logger.warn(
        `Confirmation ${method} failed to send: attempt ${attemptId}`,
      );

      // no message went out, so the 60 s wait doesn't apply: move "last sent" back by 60 s,
      // so the user's next resend is allowed at once instead of getting 429
      await this.prisma.registrationChallenge.update({
        where: { id: attemptId },
        data: {
          lastSentAt: new Date(Date.now() - RESEND_AFTER_SECONDS * 1000),
        },
      });

      throw new ServiceUnavailableException(
        'The Email Service is currently unavailable.',
      );
    }
  }
}
