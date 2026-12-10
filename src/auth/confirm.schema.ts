import { z } from 'zod';

export const confirmSchema = z.object({
  attemptId: z.uuid().toLowerCase(),
  code: z.string().regex(/^\d{6}$/, 'Please enter a valid 6 digit code'),
});

export type ConfirmBody = z.infer<typeof confirmSchema>;
