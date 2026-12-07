import { z } from 'zod';

export const oneLineReasonSchema = z
  .string()
  .max(200)
  .refine((value) => value.trim().length > 0 && !/[\r\n]/.test(value), 'one line of reason');
