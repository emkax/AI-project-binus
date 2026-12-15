import { z } from 'zod';

export const brainDumpRequestSchema = z.object({
  text: z
    .string()
    .trim()
    .max(5000, 'Brain dump maksimal 5000 karakter')
    .optional()
    .default(''),
  timezone: z.string().trim().optional(),
});

export type BrainDumpInput = z.infer<typeof brainDumpRequestSchema>;
