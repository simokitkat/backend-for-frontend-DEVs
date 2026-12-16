import { z } from 'zod';
import { registerSchema } from './register.schema.js';

export const resendSchema = registerSchema.pick({ email: true });

export type ResendBody = z.infer<typeof resendSchema>;
