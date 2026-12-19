import express, { Router } from 'express';
import {
  userRegister,
  verifyUserRegistration,
  userLogin,
  forgotPassword,
  verifyForgotPasswordOtp,
  resetPassword,
  changePassword,
  refreshToken,
  userLogout,
  resendVerificationOtp,
} from '../../controller/auth.controller';
import { firebaseSSOLogin } from '../../controller/authsso.controller';
import { authenticateToken } from '../../../packages/utils/middlewares/auth.middleware';
import { authRateLimiter } from '../../../packages/utils/middlewares/rate-limiter.middleware';

const authRouter: Router = express.Router();

/**
 * @swagger
 * components:
 *   schemas:
 *     AuthTokens:
 *       type: object
 *       properties:
 *         accessToken:
 *           type: string
 *           example: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
 *         refreshToken:
 *           type: string
 *           example: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...
 *         accessTokenExpiresAt:
 *           type: string
 *           format: date-time
 *         refreshTokenExpiresAt:
 *           type: string
 *           format: date-time
 *     AuthUser:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *           example: clx1a2b3c4d5e6f7g8h9i0j1k
 *         email:
 *           type: string
 *           example: jane@example.com
 *         isVerified:
 *           type: boolean
 *           example: true
 *         role:
 *           type: string
 *           example: USER
 *         hasPassword:
 *           type: boolean
 *           description: False for Google/Apple-only accounts (hide Change Password)
 *           example: true
 *         requiresProfileSetup:
 *           type: boolean
 *           description: True until profile setup is completed
 *           example: true
 *     AuthProfile:
 *       type: object
 *       nullable: true
 *       properties:
 *         id:
 *           type: string
 *         fullName:
 *           type: string
 *           example: Baker Davis
 *         firstName:
 *           type: string
 *           nullable: true
 *         lastName:
 *           type: string
 *           nullable: true
 *         displayName:
 *           type: string
 *           nullable: true
 *         avatarUrl:
 *           type: string
 *           nullable: true
 *         setupMode:
 *           type: string
 *           nullable: true
 *           enum: [DETAILED, QUICK]
 *         setupStatus:
 *           type: string
 *           enum: [NOT_STARTED, IN_PROGRESS, SKIPPED, COMPLETED]
 *         setupStep:
 *           type: integer
 *           example: 0
 *     AuthResponse:
 *       allOf:
 *         - $ref: '#/components/schemas/AuthTokens'
 *         - type: object
 *           properties:
 *             user:
 *               $ref: '#/components/schemas/AuthUser'
 *             profile:
 *               $ref: '#/components/schemas/AuthProfile'
 */

// =================================
// REGISTRATION & VERIFICATION
// =================================

/**
 * @swagger
 * /auth/user-register:
 *   post:
 *     tags: [Auth]
 *     summary: Register new user
 *     description: |
 *       Sign Up screen. Creates the account and profile (full name), then sends a
 *       6-digit verification code to the email. Registering again with an
 *       unverified email updates the details and resends the code.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [fullName, email, password, confirmPassword]
 *             properties:
 *               fullName:
 *                 type: string
 *                 minLength: 2
 *                 maxLength: 100
 *                 example: Baker Davis
 *               email:
 *                 type: string
 *                 format: email
 *                 example: jane@example.com
 *               password:
 *                 type: string
 *                 minLength: 8
 *                 maxLength: 128
 *                 description: At least 8 characters, 1 uppercase letter and 1 number
 *                 example: MyPass123
 *               confirmPassword:
 *                 type: string
 *                 example: MyPass123
 *     responses:
 *       201:
 *         description: User registered, OTP sent to email
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: OTP sent successfully to your email
 *                 data:
 *                   type: object
 *                   properties:
 *                     userId:
 *                       type: string
 *                     email:
 *                       type: string
 *       400:
 *         description: Validation error
 *       409:
 *         description: Account already exists
 *       429:
 *         description: OTP cooldown active - wait before requesting a new code
 */
authRouter.post('/user-register', authRateLimiter, userRegister);

/**
 * @swagger
 * /auth/user-verify:
 *   post:
 *     tags: [Auth]
 *     summary: Verify email
 *     description: |
 *       Verify Email screen. Verifies the 6-digit code and logs the user in.
 *       Use `user.requiresProfileSetup` to route to "Let's Create Your Profile".
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, otp]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: jane@example.com
 *               otp:
 *                 type: string
 *                 pattern: '^[0-9]{6}$'
 *                 example: "564753"
 *     responses:
 *       200:
 *         description: Email verified and logged in
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: Email verified successfully
 *                 data:
 *                   $ref: '#/components/schemas/AuthResponse'
 *       400:
 *         description: Invalid/expired code or email already verified
 *       404:
 *         description: User not found
 */
authRouter.post('/user-verify', authRateLimiter, verifyUserRegistration);

/**
 * @swagger
 * /auth/resend-otp:
 *   post:
 *     tags: [Auth]
 *     summary: Resend OTP
 *     description: |
 *       "Resend code" on the Verify Email and Forgot Password code screens.
 *       60-second cooldown between requests.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: jane@example.com
 *               type:
 *                 type: string
 *                 enum: [EMAIL_VERIFICATION, PASSWORD_RESET]
 *                 default: EMAIL_VERIFICATION
 *     responses:
 *       200:
 *         description: OTP sent
 *       400:
 *         description: Email already verified
 *       404:
 *         description: User not found (EMAIL_VERIFICATION only)
 *       429:
 *         description: Cooldown or lockout active
 */
authRouter.post('/resend-otp', authRateLimiter, resendVerificationOtp);

// =================================
// LOGIN & SESSION
// =================================

/**
 * @swagger
 * /auth/user-login:
 *   post:
 *     tags: [Auth]
 *     summary: User login
 *     description: |
 *       Login screen. If the email is not verified, a new code is sent and a 403 is
 *       returned with `details.requiresEmailVerification = true` so the app can open
 *       the Verify Email screen.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, password]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: jane@example.com
 *               password:
 *                 type: string
 *                 example: MyPass123
 *     responses:
 *       200:
 *         description: Login successful
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: Login successful
 *                 data:
 *                   $ref: '#/components/schemas/AuthResponse'
 *       401:
 *         description: Invalid email or password, or Google/Apple-only account
 *       403:
 *         description: Email not verified, or account not active
 */
authRouter.post('/user-login', authRateLimiter, userLogin);

/**
 * @swagger
 * /auth/firebase/sso:
 *   post:
 *     tags: [Auth]
 *     summary: Continue with Google / Apple (Firebase SSO)
 *     description: |
 *       Single endpoint for Google and Apple sign-in via Firebase Auth.
 *       Creates the account and profile on first sign-in, or links the provider to an
 *       existing account with the same (provider-verified) email.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [idToken]
 *             properties:
 *               idToken:
 *                 type: string
 *                 description: Firebase ID token from Firebase Auth
 *                 example: "eyJhbGciOiJSUzI1NiIsImtpZCI6..."
 *               fullName:
 *                 type: string
 *                 description: Optional - Apple only returns the name on the first sign-in
 *                 example: Baker Davis
 *     responses:
 *       200:
 *         description: Login or registration successful
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: Firebase SSO login successful
 *                 data:
 *                   allOf:
 *                     - $ref: '#/components/schemas/AuthResponse'
 *                     - type: object
 *                       properties:
 *                         isNewUser:
 *                           type: boolean
 *                           example: true
 *       400:
 *         description: Missing idToken or email
 *       401:
 *         description: Invalid Firebase token, or email not verified by provider
 *       403:
 *         description: Account deleted or not active
 */
authRouter.post('/firebase/sso', authRateLimiter, firebaseSSOLogin);

/**
 * @swagger
 * /auth/refresh-token:
 *   post:
 *     tags: [Auth]
 *     summary: Refresh tokens
 *     description: Rotates both access and refresh tokens for the current session.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [refreshToken]
 *             properties:
 *               refreshToken:
 *                 type: string
 *     responses:
 *       200:
 *         description: Tokens refreshed
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   $ref: '#/components/schemas/AuthTokens'
 *       401:
 *         description: Invalid/expired refresh token or inactive account
 */
authRouter.post('/refresh-token', refreshToken);

/**
 * @swagger
 * /auth/logout:
 *   post:
 *     tags: [Auth]
 *     summary: Logout
 *     description: Invalidates the current session and optionally removes the FCM device token.
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               fcmToken:
 *                 type: string
 *                 description: FCM token to unregister (optional)
 *     responses:
 *       200:
 *         description: Logout successful
 *       401:
 *         description: Invalid or missing token
 */
authRouter.post('/logout', authenticateToken, userLogout);

// =================================
// PASSWORD RESET & CHANGE
// =================================

/**
 * @swagger
 * /auth/forgot-password:
 *   post:
 *     tags: [Auth]
 *     summary: Forgot password (send code)
 *     description: |
 *       Forgot Password screen. Sends a 6-digit reset code. Always returns the same
 *       message so registered emails are not revealed.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: jane@example.com
 *     responses:
 *       200:
 *         description: Code sent (if the account exists)
 *       429:
 *         description: Cooldown or lockout active
 */
authRouter.post('/forgot-password', authRateLimiter, forgotPassword);

/**
 * @swagger
 * /auth/verify-forgot-password-otp:
 *   post:
 *     tags: [Auth]
 *     summary: Verify reset code
 *     description: Verifies the reset code and returns a reset token valid for 10 minutes.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email, otp]
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: jane@example.com
 *               otp:
 *                 type: string
 *                 pattern: '^[0-9]{6}$'
 *                 example: "564753"
 *     responses:
 *       200:
 *         description: Code verified
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: object
 *                   properties:
 *                     resetToken:
 *                       type: string
 *                     expiresInSeconds:
 *                       type: integer
 *                       example: 600
 *       400:
 *         description: Invalid or expired code
 */
authRouter.post(
  '/verify-forgot-password-otp',
  authRateLimiter,
  verifyForgotPasswordOtp
);

/**
 * @swagger
 * /auth/reset-password:
 *   post:
 *     tags: [Auth]
 *     summary: Set new password
 *     description: |
 *       Set New Password screen. The password cannot match the current or the last 5
 *       passwords. Logs out all devices; show "Password updated" then go to Login.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [resetToken, newPassword, confirmPassword]
 *             properties:
 *               resetToken:
 *                 type: string
 *                 description: Token from /auth/verify-forgot-password-otp
 *               newPassword:
 *                 type: string
 *                 description: At least 8 characters, 1 uppercase letter and 1 number
 *                 example: NewPass123
 *               confirmPassword:
 *                 type: string
 *                 example: NewPass123
 *     responses:
 *       200:
 *         description: Password reset successful
 *       400:
 *         description: Validation error or password used before
 *       401:
 *         description: Invalid, expired or already-used reset token
 */
authRouter.post('/reset-password', authRateLimiter, resetPassword);

/**
 * @swagger
 * /auth/change-password:
 *   post:
 *     tags: [Auth]
 *     summary: Change password
 *     description: |
 *       Change Password screen (Settings). Keeps the current session and logs out
 *       other devices. Not available for Google/Apple-only accounts (`hasPassword = false`).
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [currentPassword, newPassword, confirmPassword]
 *             properties:
 *               currentPassword:
 *                 type: string
 *                 example: MyPass123
 *               newPassword:
 *                 type: string
 *                 description: At least 8 characters, 1 uppercase letter and 1 number
 *                 example: NewPass123
 *               confirmPassword:
 *                 type: string
 *                 example: NewPass123
 *     responses:
 *       200:
 *         description: Password changed
 *       400:
 *         description: Wrong current password, validation error, password used before, or no password set
 *       401:
 *         description: Invalid or missing token
 */
authRouter.post('/change-password', authenticateToken, changePassword);

export default authRouter;
