import multer from 'multer';
import { UnsupportedMediaTypeError } from '../../packages/error-handaler';

/**
 * Allowed MIME types, grouped. Combine groups for mixed uploads:
 *   [...FILE_TYPES.image, ...FILE_TYPES.video]
 */
export const FILE_TYPES = {
  image: ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp'],
  video: ['video/mp4', 'video/quicktime', 'video/webm'],
  document: ['application/pdf'],
};

/**
 * Create a multer upload middleware (files are kept in memory, then sent to S3
 * with uploadFile / uploadFiles from s3.helper).
 *
 * Use it in a router:
 *   upload.single('avatar')                                  one file
 *   upload.array('photos', 10)                               many files, one field
 *   upload.fields([{ name: 'images', maxCount: 5 },
 *                  { name: 'videos', maxCount: 2 }])         many fields
 */
export const createUpload = (options: {
  allowedTypes: string[];
  maxFileSizeMB: number;
  maxFiles?: number;
}) =>
  multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: options.maxFileSizeMB * 1024 * 1024,
      files: options.maxFiles ?? 1,
    },
    fileFilter: (req, file, cb) => {
      if (options.allowedTypes.includes(file.mimetype)) {
        cb(null, true);
      } else {
        cb(
          new UnsupportedMediaTypeError(
            `File type ${file.mimetype} is not allowed`
          )
        );
      }
    },
  });

// Images (avatars, photos): up to 10 files, 5MB each
export const upload = createUpload({
  allowedTypes: FILE_TYPES.image,
  maxFileSizeMB: 5,
  maxFiles: 10,
});
