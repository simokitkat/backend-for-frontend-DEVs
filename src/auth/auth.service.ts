import { Injectable } from '@nestjs/common';
import argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

  async registerUser(body: { email: string; password: string }) {
    const passwordHash = await argon2.hash(body.password);

    const user = await this.prisma.user.create({
      data: { email: body.email, passwordHash, status: 'active' },
      select: { id: true, email: true, status: true },
    });

    return user;
  }
}
