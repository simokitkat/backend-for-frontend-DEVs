import { ConflictException, Injectable } from '@nestjs/common';
import argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { RegisterBody } from './register.schema.js';
import { ConfigService } from '@nestjs/config';
import { Env } from '../config/env.schema.js';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async registerUser(body: RegisterBody) {
    if (this.config.get('REGISTRATION_CONFIRMATION_ENABLED', { infer: true })) {
      return {
        confirmationRequired: true,
        method: this.config.get('REGISTRATION_CONFIRMATION_METHOD', {
          infer: true,
        }),
      };
    }

    try {
      const passwordHash = await argon2.hash(body.password);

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
