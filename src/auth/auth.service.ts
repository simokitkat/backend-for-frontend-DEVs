import { Injectable } from '@nestjs/common';
import argon2 from 'argon2';

@Injectable()
export class AuthService {
  async registerUser(password: string) {
    const passwordHash = await argon2.hash(password);

    return { passwordHashLength: passwordHash.length };
  }
}
