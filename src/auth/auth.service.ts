import {
  ConflictException,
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
import { generateOtp, hashOtp } from './secrets.js';
import { MailService } from '../mail/mail.service.js';

const CODE_TTL_SECONDS = 600; // the code lives 10 minutes
const RESEND_AFTER_SECONDS = 60; // a new code may be asked for after 1 minute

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
}
