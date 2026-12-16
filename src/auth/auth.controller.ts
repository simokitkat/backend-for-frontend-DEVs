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
import { ApiResponse } from '@nestjs/swagger';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  // auth/register
  @Post('register')
  @UseGuards(ThrottlerGuard)
  @ApiResponse({
    status: 201,
    description: 'confirmation is off: the account is active right away',
  })
  @ApiResponse({
    status: 202,
    description:
      'confirmation is on: a pending account, code or link sent by email',
  })
  @ApiResponse({
    status: 400,
    description: 'the body fails the Zod schema (bad email, weak password)',
  })
  @ApiResponse({ status: 409, description: 'the email is already registered' })
  @ApiResponse({
    status: 429,
    description: 'too many register requests from this IP',
  })
  @ApiResponse({ status: 503, description: 'the email could not be sent' })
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

  // auth/register/confirm
  @Post('register/confirm')
  @HttpCode(200)
  @ApiResponse({
    status: 200,
    description: 'the account is confirmed and active',
  })
  @ApiResponse({
    status: 400,
    description:
      'the body fails the Zod schema, or the code or link is wrong, expired or already used',
  })
  @ApiResponse({
    status: 429,
    description:
      'too many wrong codes: this attempt is locked, ask for a resend',
  })
  async confirm(@Body({ schema: confirmSchema }) body: ConfirmBody) {
    const result = await this.authService.confirmRegistration(body);
    return result;
  }

  // auth/register/resend
  @Post('register/resend')
  @HttpCode(202)
  @UseGuards(ThrottlerGuard)
  @ApiResponse({
    status: 202,
    description: 'a new code or link was sent by email',
  })
  @ApiResponse({
    status: 400,
    description:
      'the body fails the Zod schema, or this email has no pending registration',
  })
  @ApiResponse({
    status: 429,
    description:
      'asked again within 60 seconds, or too many resend requests from this IP',
  })
  @ApiResponse({ status: 503, description: 'the email could not be sent' })
  async resend(@Body({ schema: resendSchema }) body: ResendBody) {
    return this.authService.resendConfirmation(body);
  }
}
