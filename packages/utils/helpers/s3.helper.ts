import {
  S3Client,
  PutObjectCommand,
  DeleteObjectsCommand,
} from '@aws-sdk/client-s3';
import crypto from 'crypto';
import path from 'path';
import sharp from 'sharp';
import logger from '../../../src/utils/logger';

const AWS_REGION = process.env.AWS_REGION || 'us-east-1';
const S3_BUCKET = process.env.AWS_S3_BUCKET || '';

// Uses AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY when set; otherwise the default
// credential chain (IAM role on EC2/ECS), which is preferred in production.
const s3Client = new S3Client({
  region: AWS_REGION,
  ...(process.env.AWS_ACCESS_KEY_ID &&
    process.env.AWS_SECRET_ACCESS_KEY && {
      credentials: {
        accessKeyId: process.env.AWS_ACCESS_KEY_ID,
        secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
      },
    }),
});

// =================================
// TYPES
// =================================

export interface UploadOptions {
  folder: string; // e.g. `profile-photos`, `bookings/${bookingId}`
  // Images only: resize + convert to WebP. Videos and other files are uploaded as-is.
  resizeImage?: {
    width: number;
    height: number;
    fit?: 'cover' | 'inside'; // cover = crop to exact size, inside = keep ratio (default)
  };
}

export interface UploadedFile {
  url: string;
  key: string; // Save in the DB; needed to delete the file
  mimeType: string;
  size: number; // bytes
  originalName: string;
}

// =================================
// PUBLIC FUNCTIONS
// =================================

/**
 * Upload one file (image, video, document...) from multer to S3.
 * Images are resized to WebP when `resizeImage` is given.
 */
export async function uploadFile(
  file: Express.Multer.File,
  options: UploadOptions
): Promise<UploadedFile> {
  let body = file.buffer;
  let mimeType = file.mimetype;
  let extension = path.extname(file.originalname).toLowerCase();

  // GIFs are kept as-is so animations survive
  const canResize =
    options.resizeImage &&
    file.mimetype.startsWith('image/') &&
    file.mimetype !== 'image/gif';

  if (canResize && options.resizeImage) {
    const { width, height, fit = 'inside' } = options.resizeImage;
    body = await sharp(file.buffer)
      .rotate() // Respect EXIF orientation from phone cameras
      .resize(width, height, { fit, withoutEnlargement: fit === 'inside' })
      .webp({ quality: 85 })
      .toBuffer();
    mimeType = 'image/webp';
    extension = '.webp';
  }

  const key = `${options.folder}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}${extension}`;

  try {
    await s3Client.send(
      new PutObjectCommand({
        Bucket: S3_BUCKET,
        Key: key,
        Body: body,
        ContentType: mimeType,
      })
    );
  } catch (error) {
    logger.error('S3 upload failed', {
      folder: options.folder,
      error: (error as Error).message,
    });
    throw new Error('File upload failed', { cause: error });
  }

  logger.info('File uploaded to S3', { key, size: body.length });

  return {
    url: getPublicUrl(key),
    key,
    mimeType,
    size: body.length,
    originalName: file.originalname,
  };
}

/**
 * Upload many files at once (images, videos, files or a mix).
 * Works with multer `.array()` and `.fields()`:
 *   uploadFiles(req.files as Express.Multer.File[], { folder })
 *   uploadFiles(Object.values(req.files).flat(), { folder })
 * If one upload fails, the ones already uploaded are deleted and the error is thrown.
 */
export async function uploadFiles(
  files: Express.Multer.File[],
  options: UploadOptions
): Promise<UploadedFile[]> {
  const results = await Promise.allSettled(
    files.map(file => uploadFile(file, options))
  );

  const uploaded = results
    .filter(
      (r): r is PromiseFulfilledResult<UploadedFile> => r.status === 'fulfilled'
    )
    .map(r => r.value);

  if (uploaded.length !== files.length) {
    await deleteFiles(uploaded.map(file => file.key));
    throw new Error('File upload failed');
  }

  return uploaded;
}

/**
 * Delete one or many files by key. Never throws (failures are logged),
 * so it is safe to call after the database change has been saved.
 */
export async function deleteFiles(keys: string | string[]): Promise<void> {
  const list = (Array.isArray(keys) ? keys : [keys]).filter(Boolean);
  if (list.length === 0) return;

  try {
    // S3 accepts up to 1000 keys per request
    for (let i = 0; i < list.length; i += 1000) {
      await s3Client.send(
        new DeleteObjectsCommand({
          Bucket: S3_BUCKET,
          Delete: { Objects: list.slice(i, i + 1000).map(Key => ({ Key })) },
        })
      );
    }
    logger.info('Files deleted from S3', { count: list.length });
  } catch (error) {
    logger.error('S3 delete failed', {
      count: list.length,
      error: (error as Error).message,
    });
  }
}

// =================================
// INTERNAL
// =================================

/**
 * Public URL for a key (CloudFront when configured, otherwise S3)
 */
function getPublicUrl(key: string): string {
  const cloudFrontUrl = process.env.AWS_CLOUDFRONT_URL;
  if (process.env.USE_CLOUDFRONT === 'true' && cloudFrontUrl) {
    return `${cloudFrontUrl.replace(/\/$/, '')}/${key}`;
  }
  return `https://${S3_BUCKET}.s3.${AWS_REGION}.amazonaws.com/${key}`;
}
