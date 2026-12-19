import express, { Router } from 'express';
import {
  getMyProfile,
  updateProfile,
  completeProfileSetup,
  updateAvatar,
  deleteAvatar,
  deleteAccount,
} from '../../controller/user.controller';
import { authenticateToken } from '../../../packages/utils/middlewares/auth.middleware';
import { upload } from '../../config/file-upload';

const userRouter: Router = express.Router();

// All routes require authentication
userRouter.use(authenticateToken);

/**
 * @swagger
 * components:
 *   schemas:
 *     MyProfile:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *         email:
 *           type: string
 *           example: jane@example.com
 *         role:
 *           type: string
 *           enum: [SUPER_ADMIN, ADMIN, USER]
 *         isEmailVerified:
 *           type: boolean
 *         hasPassword:
 *           type: boolean
 *           description: false for Google / Apple-only accounts
 *         requiresProfileSetup:
 *           type: boolean
 *         createdAt:
 *           type: string
 *           format: date-time
 *         profile:
 *           type: object
 *           properties:
 *             fullName:
 *               type: string
 *               example: Jane Doe
 *             firstName:
 *               type: string
 *               nullable: true
 *             lastName:
 *               type: string
 *               nullable: true
 *             phone:
 *               type: string
 *               nullable: true
 *               example: '+14155550123'
 *             bio:
 *               type: string
 *               nullable: true
 *             avatarUrl:
 *               type: string
 *               nullable: true
 */

// =================================
// OWN PROFILE
// =================================

/**
 * @swagger
 * /users/me:
 *   get:
 *     tags: [Users]
 *     summary: Get own account and profile
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: Profile fetched
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   $ref: '#/components/schemas/MyProfile'
 *       401:
 *         description: Not authenticated
 */
userRouter.get('/me', getMyProfile);

/**
 * @swagger
 * /users/profile:
 *   patch:
 *     tags: [Users]
 *     summary: Update profile
 *     description: |
 *       Send only the fields being changed. Accepts JSON or multipart/form-data
 *       (multipart is needed when sending the `avatar` file). Empty string or "null"
 *       clears a nullable field.
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               fullName:
 *                 type: string
 *               firstName:
 *                 type: string
 *               lastName:
 *                 type: string
 *               phone:
 *                 type: string
 *                 example: '+14155550123'
 *               bio:
 *                 type: string
 *               avatar:
 *                 type: string
 *                 format: binary
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               fullName:
 *                 type: string
 *               firstName:
 *                 type: string
 *                 nullable: true
 *               lastName:
 *                 type: string
 *                 nullable: true
 *               phone:
 *                 type: string
 *                 nullable: true
 *               bio:
 *                 type: string
 *                 nullable: true
 *     responses:
 *       200:
 *         description: Profile updated (returns the same shape as GET /users/me)
 *       400:
 *         description: Validation error
 */
userRouter.patch('/profile', upload.single('avatar'), updateProfile);

/**
 * @swagger
 * /users/profile/setup/complete:
 *   patch:
 *     tags: [Users]
 *     summary: Mark profile setup / onboarding as completed
 *     description: Sets `requiresProfileSetup` to false.
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: Setup completed (returns the same shape as GET /users/me)
 */
userRouter.patch('/profile/setup/complete', completeProfileSetup);

/**
 * @swagger
 * /users/avatar:
 *   put:
 *     tags: [Users]
 *     summary: Upload or replace profile photo
 *     description: Resized to 800x800 WebP (GIFs are kept as-is). Max 5MB; JPEG, PNG, GIF or WebP.
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [avatar]
 *             properties:
 *               avatar:
 *                 type: string
 *                 format: binary
 *     responses:
 *       200:
 *         description: Photo updated (data.avatarUrl)
 *       400:
 *         description: Missing or invalid file
 *   delete:
 *     tags: [Users]
 *     summary: Remove profile photo
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: Photo removed
 */
userRouter.put('/avatar', upload.single('avatar'), updateAvatar);
userRouter.delete('/avatar', deleteAvatar);

// =================================
// ACCOUNT
// =================================

/**
 * @swagger
 * /users/account:
 *   delete:
 *     tags: [Users]
 *     summary: Delete own account
 *     description: |
 *       Soft deletes the account, signs out every device and removes the profile photo.
 *       `password` is required for accounts that have one (not for Google / Apple-only accounts).
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               password:
 *                 type: string
 *               reasons:
 *                 type: array
 *                 items:
 *                   type: string
 *               feedback:
 *                 type: string
 *     responses:
 *       200:
 *         description: Account deleted
 *       400:
 *         description: Password missing or incorrect
 */
userRouter.delete('/account', deleteAccount);

export default userRouter;
