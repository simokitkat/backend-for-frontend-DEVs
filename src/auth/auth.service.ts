import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { RegisterBody } from './register.schema.js';
import { ConfigService } from '@nestjs/config';
import { Env } from '../config/env.schema.js';
import { randomUUID } from 'node:crypto';
import { generateOtp, hashOtp, verifyOtp } from './secrets.js';
import { MailService } from '../mail/mail.service.js';
import { ConfirmBody } from './confirm.schema.js';

const CODE_TTL_SECONDS = 600; // the code lives 10 minutes
const RESEND_AFTER_SECONDS = 60; // a new code may be asked for after 1 minute
const INVALID_CODE_MESSAGE = "This code doesn't work or has expired";
const MAX_WRONG_CODES = 5;
const TOO_MANY_TRIES_MESSAGE = 'You made too many incorrect attempts';

@Injectable()
export class AuthService {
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
        const code = generateOtp();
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
              secretHash: hashOtp(
                this.config.get('SECRETS_HMAC_KEY'),
                attemptId,
                code,
              ),
              lastSentAt: now,
              expiresAt: expiryTime,
            },
          });
        });

        try {
          await this.mailer.sendConfirmationCode(body.email, code);
        } catch {
          throw new ServiceUnavailableException(
            'The Email Service is currently unavailable.',
          );
        }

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

      return user;
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException('Email is already registered');
      }

      throw err;
    }
  }

  async confirmRegistration(body: ConfirmBody) {
    const challenge = await this.prisma.registrationChallenge.findUnique({
      where: { id: body.attemptId },
    });

    // 1. no such attempt,  already used, or expired → 400
    if (
      !challenge ||
      challenge.consumedAt ||
      challenge.expiresAt.getTime() <= Date.now()
    ) {
      throw new BadRequestException(INVALID_CODE_MESSAGE);
    }

    // 2. locked by 5 wrong codes → 429, even if this code is right
    if (challenge.attempts >= MAX_WRONG_CODES) {
      throw new HttpException(
        TOO_MANY_TRIES_MESSAGE,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    // 3. compare the typed code with the stored hash (your helper from S13)
    const codeIsRight = verifyOtp(
      this.config.get('SECRETS_HMAC_KEY'),
      body.attemptId,
      body.code,
      challenge.secretHash,
    );

    if (!codeIsRight) {
      await this.prisma.registrationChallenge.update({
        where: { id: challenge.id },
        data: { attempts: { increment: 1 } },
      });

      throw new BadRequestException(INVALID_CODE_MESSAGE);
    }

    // right code → use up the attempt and activate the user: both, or neither
    const user = await this.prisma.$transaction(async (tx) => {
      const consumed = await tx.registrationChallenge.updateMany({
        where: { id: challenge.id, consumedAt: null },
        data: { consumedAt: new Date() },
      });

      // 0 rows → another request used this attempt a moment ago
      if (consumed.count === 0) {
        throw new BadRequestException(INVALID_CODE_MESSAGE);
      }

      // TODO RBAC (module 2): give this user the `user` role here, in this transaction

      return tx.user.update({
        where: { id: challenge.userId }, // the row tells us whose attempt this is
        data: { status: 'active' },
        select: { id: true, email: true, status: true }, // never send the password hash
      });
    });

    return user;
  }
}
