import { z } from 'zod';

export const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z
    .string()
    .min(8)
    .max(20)
    .regex(/\p{L}/u, 'must contain a letter')
    .regex(/\d/, 'must contain a digit'),
});

export type RegisterBody = z.infer<typeof registerSchema>;
