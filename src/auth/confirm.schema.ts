import { z } from 'zod';

const codeSchema = z.object({
  attemptId: z.uuid().toLowerCase(),
  code: z.string().regex(/^\d{6}$/, 'Please enter a valid 6 digit code'),
});

const tokenSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'Invalid link'),
});

export const confirmSchema = z.union([codeSchema, tokenSchema]);

export type ConfirmBody = z.infer<typeof confirmSchema>;
