import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Env } from '../config/env.schema.js';
import nodemailer from 'nodemailer';

@Injectable()
export class MailService {
  private readonly transporter;

  constructor(private readonly config: ConfigService<Env, true>) {
    this.transporter = nodemailer.createTransport({
      host: this.config.get('SMTP_HOST'),
      port: this.config.get('SMTP_PORT'),
    });
  }

  async sendConfirmationCode(to: string, code: string) {
    await this.transporter.sendMail({
      from: this.config.get('MAIL_FROM'),
      to,
      subject: 'Your confirmation code',
      text: `This is your code: ${code}`,
    });
  }

  async sendConfirmationLink(to: string, token: string) {
    const link = `${this.config.get('CONFIRM_EMAIL_URL')}?token=${token}`;

    await this.transporter.sendMail({
      from: this.config.get('MAIL_FROM'),
      to,
      subject: 'Your confirmation link',
      text: `Open this link to confirm your email: ${link}`,
    });
  }
}
