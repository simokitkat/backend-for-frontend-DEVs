import { Body, Controller, Post, Res } from '@nestjs/common';
import { AuthService } from './auth.service.js';
import { registerSchema, type RegisterBody } from './register.schema.js';
import { type Response } from 'express';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  async register(
    @Body({ schema: registerSchema }) body: RegisterBody,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.registerUser(body);

    if ('confirmationRequired' in result) {
      res.status(202);
    }

    return result;
  }
}
