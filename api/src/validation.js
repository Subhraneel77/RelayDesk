import { z } from 'zod';

export const uuid = z
  .string()
  .uuid()
  .transform((value) => value.toLowerCase());
export const mongoId = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid message ID');
export const registerSchema = z.object({
  name: z.string().trim().min(2).max(60),
  email: z
    .string()
    .trim()
    .email()
    .max(254)
    .transform((v) => v.toLowerCase()),
  password: z
    .string()
    .min(8)
    .refine((v) => Buffer.byteLength(v) <= 72, 'Password must be at most 72 bytes'),
});
export const loginSchema = registerSchema.pick({ email: true, password: true });
export const groupSchema = z.object({
  name: z.string().trim().min(2).max(60),
  memberIds: z.array(uuid).min(1).max(49),
});
export const sendSchema = z.object({
  clientId: uuid,
  text: z.string().trim().min(1).max(4000),
  kind: z.enum(['text', 'action']).default('text'),
});
export const receiptSchema = z.object({
  ids: z.array(mongoId).min(1).max(50),
  state: z.enum(['delivered', 'read']),
});
export const memberSchema = z.object({
  userId: uuid,
  role: z.enum(['admin', 'member']).default('member'),
});
export const pageSchema = z.object({
  before: mongoId.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(30),
});
