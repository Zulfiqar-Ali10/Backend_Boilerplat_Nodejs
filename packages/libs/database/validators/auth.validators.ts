import z from 'zod';
import { OtpType } from '@prisma/client';

// =================================
// AUTH VALIDATORS
// =================================

// Shared fields
const emailField = z
  .string()
  .trim()
  .toLowerCase()
  .email('Invalid email address')
  .max(255, 'Email must be at most 255 characters');

// "Contain at least 1 uppercase letter, 8 characters, 1 number"
const passwordField = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters')
  .regex(/[A-Z]/, 'Password must contain at least 1 uppercase letter')
  .regex(/\d/, 'Password must contain at least 1 number');

const otpField = z.string().regex(/^\d{6}$/, 'OTP must be a 6-digit number');

// User Registration (Sign Up screen)
export const UserRegisterSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(2, 'Full name must be at least 2 characters')
      .max(100, 'Full name must be at most 100 characters'),
    email: emailField,
    password: passwordField,
    confirmPassword: z.string(),
  })
  .refine(data => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

// Verify email with OTP
export const verifyUserSchema = z.object({
  email: emailField,
  otp: otpField,
});

// User login
export const loginSchema = z.object({
  email: emailField,
  password: z.string().min(1, 'Password is required').max(128),
});

// Forgot password
export const forgotPasswordSchema = z.object({
  email: emailField,
});

// Verify forgot password OTP
export const verifyForgotPasswordSchema = z.object({
  email: emailField,
  otp: otpField,
});

// Reset password (Set New Password screen)
export const resetPasswordSchema = z
  .object({
    resetToken: z.string().min(1, 'Reset token is required'),
    newPassword: passwordField,
    confirmPassword: z.string(),
  })
  .refine(data => data.newPassword === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

// Change password (Change Password screen)
export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: passwordField,
    confirmPassword: z.string(),
  })
  .refine(data => data.newPassword === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  })
  .refine(data => data.newPassword !== data.currentPassword, {
    message: 'New password must be different from current password',
    path: ['newPassword'],
  });

// Resend OTP
export const resendOtpSchema = z.object({
  email: emailField,
  type: z.nativeEnum(OtpType).optional().default(OtpType.EMAIL_VERIFICATION),
});

// Refresh token
export const refreshTokenSchema = z.object({
  refreshToken: z.string().min(1, 'Refresh token is required'),
});

// Logout
export const logoutSchema = z.object({
  fcmToken: z.string().optional(),
});

// Firebase SSO (Google / Apple)
export const firebaseSSOSchema = z.object({
  idToken: z.string().min(1, 'Firebase ID token is required'),
  fullName: z.string().trim().min(2).max(100).optional(), // Apple only shares the name on first sign-in
});

// Export types
export type UserRegisterInput = z.infer<typeof UserRegisterSchema>;
export type VerifyUserInput = z.infer<typeof verifyUserSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type VerifyForgotPasswordInput = z.infer<
  typeof verifyForgotPasswordSchema
>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type FirebaseSSOInput = z.infer<typeof firebaseSSOSchema>;
