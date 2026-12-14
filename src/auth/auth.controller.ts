import {
  Body,
  Controller,
  HttpCode,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { AuthService } from './auth.service.js';
import { registerSchema, type RegisterBody } from './register.schema.js';
import { type Response } from 'express';
import { type ConfirmBody, confirmSchema } from './confirm.schema.js';
import { type ResendBody, resendSchema } from './resend.schema.js';
import { ThrottlerGuard } from '@nestjs/throttler';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @UseGuards(ThrottlerGuard)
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

  @Post('register/confirm')
  @HttpCode(200)
  async confirm(@Body({ schema: confirmSchema }) body: ConfirmBody) {
    const result = await this.authService.confirmRegistration(body);
    return result;
  }

  @Post('register/resend')
  @HttpCode(202)
  @UseGuards(ThrottlerGuard)
  async resend(@Body({ schema: resendSchema }) body: ResendBody) {
    return this.authService.resendConfirmation(body);
  }
}
