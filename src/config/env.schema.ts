import { z } from 'zod';

export const envSchema = z.object({
  DATABASE_URL: z.url(), // must be a valid URL
  PORT: z.coerce.number().default(3000), // a number; 3000 if the variable is absent

  REGISTRATION_CONFIRMATION_ENABLED: z.stringbool().default(false),
  REGISTRATION_CONFIRMATION_METHOD: z
    .enum(['otp', 'magic_link'])
    .default('otp'),
  SECRETS_HMAC_KEY: z.string().min(32),

  SMTP_HOST: z.string().nonempty(),
  SMTP_PORT: z.coerce.number().min(1),
  MAIL_FROM: z.string().email(),

  CONFIRM_EMAIL_URL: z.url(), // the frontend page the link opens
});

export type Env = z.infer<typeof envSchema>;
