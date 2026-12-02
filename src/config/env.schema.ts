import { z } from 'zod';

export const envSchema = z.object({
  DATABASE_URL: z.url(), // must be a valid URL
  PORT: z.coerce.number().default(3000), // a number; 3000 if the variable is absent
});
