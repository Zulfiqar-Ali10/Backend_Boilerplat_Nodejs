import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getAuth, Auth } from 'firebase-admin/auth';
import { getMessaging, Messaging } from 'firebase-admin/messaging';
import logger from '../utils/logger';

/**
 * Firebase Admin SDK (push notifications via FCM + Google/Apple SSO token checks)
 *
 * Configure ONE of:
 *   FIREBASE_SERVICE_ACCOUNT_PATH=./firebase-service-account.json
 *   FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY
 *
 * When neither is set the server still starts: push is skipped and SSO returns 503.
 */
let firebaseReady = false;

const initializeFirebase = () => {
  if (getApps().length > 0) {
    firebaseReady = true;
    return;
  }

  try {
    if (process.env.FIREBASE_SERVICE_ACCOUNT_PATH) {
      initializeApp({
        credential: cert(process.env.FIREBASE_SERVICE_ACCOUNT_PATH),
        projectId: process.env.FIREBASE_PROJECT_ID,
      });
      firebaseReady = true;
      logger.info('Firebase Admin SDK initialized with service account file');
      return;
    }

    if (
      process.env.FIREBASE_PROJECT_ID &&
      process.env.FIREBASE_CLIENT_EMAIL &&
      process.env.FIREBASE_PRIVATE_KEY
    ) {
      initializeApp({
        credential: cert({
          projectId: process.env.FIREBASE_PROJECT_ID,
          clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
          privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
        }),
        projectId: process.env.FIREBASE_PROJECT_ID,
      });
      firebaseReady = true;
      logger.info(
        'Firebase Admin SDK initialized with environment credentials'
      );
      return;
    }

    logger.warn(
      'Firebase is not configured - push notifications and SSO are disabled'
    );
  } catch (error) {
    logger.error('Failed to initialize Firebase Admin SDK:', error);
  }
};

initializeFirebase();

/**
 * Whether Firebase Admin is ready to use
 */
export const isFirebaseConfigured = (): boolean => firebaseReady;

/**
 * Firebase Auth (verify Google/Apple ID tokens). Check isFirebaseConfigured() first.
 */
export const firebaseAuth = (): Auth => getAuth();

/**
 * Firebase Cloud Messaging (push). Check isFirebaseConfigured() first.
 */
export const firebaseMessaging = (): Messaging => getMessaging();
