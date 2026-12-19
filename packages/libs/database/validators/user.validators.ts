import { z } from 'zod';

// =================================
// USER / PROFILE VALIDATORS
// =================================

// multipart/form-data sends every value as a string:
// - empty string on a required-when-sent field -> treated as not sent
// - empty string / "null" on a clearable field -> null
const emptyToUndefined = (value: unknown) => (value === '' ? undefined : value);
const emptyToNull = (value: unknown) =>
  value === '' || value === 'null' ? null : value;

const formText = (min: number, max: number) =>
  z.preprocess(
    emptyToUndefined,
    z.string().trim().min(min).max(max).optional()
  );
const formNullableText = (max: number) =>
  z.preprocess(emptyToNull, z.string().trim().max(max).nullable().optional());

/**
 * Update Profile Schema
 * For PATCH /users/profile (multipart/form-data or JSON)
 * The optional `avatar` file is handled by multer, not this schema
 */
export const updateProfileSchema = z.object({
  fullName: formText(2, 100),
  firstName: formNullableText(50),
  lastName: formNullableText(50),
  phone: z.preprocess(
    emptyToNull,
    z
      .string()
      .trim()
      .regex(
        /^\+[1-9]\d{6,14}$/,
        'Phone must be in E.164 format, e.g. +14155550123'
      )
      .nullable()
      .optional()
  ),
  bio: formNullableText(500),
});

/**
 * Delete Account Schema
 * For DELETE /users/account
 */
export const deleteAccountSchema = z.object({
  password: z.string().optional(), // Required only for accounts with a password
  reasons: z.array(z.string().trim().min(1).max(100)).max(10).optional(),
  feedback: z.string().trim().max(2000).optional(),
});

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;
