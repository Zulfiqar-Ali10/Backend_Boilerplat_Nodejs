# AI Development Guide - Backend Boilerplate

> **Purpose**: How this codebase is organised and the exact patterns to follow when adding or
> changing features. Written for developers and AI agents. **When this guide and the code disagree,
> the code wins - update this guide in the same change.**

---

## ⚠️ Golden rules (read first)

1. **Keep it simple.** Build the simplest thing that works for the current requirement. No extra
   layers, abstractions, "just in case" options or features nobody asked for.
2. **Confirm before adding anything new.** Before using a new library, service, pattern, queue,
   table or architectural change, confirm with the backend lead (**Saleem Raza**) first.
3. **Database changes need extra care.** Every schema change must be confirmed with Saleem Raza
   before it is written. The design must not create limitations later and must scale: correct
   relations, indexes on foreign keys and filtered columns, no hard-coded limits, no data that can't
   be migrated.
4. **Clean code.** Small focused functions, clear names, no dead or commented-out code, no unused
   helpers. Reuse existing patterns in this guide instead of inventing new ones.

---

## 0. Tech stack

| Area         | Choice                                                                                       |
| ------------ | -------------------------------------------------------------------------------------------- |
| Runtime      | Node.js 24+ (Docker image: Node 26 LTS), TypeScript 5.9 (strict), CommonJS                   |
| HTTP         | Express 5 (async errors reach the error middleware)                                          |
| Database     | PostgreSQL + Prisma 7 (driver adapter `@prisma/adapter-pg`)                                  |
| Validation   | Zod 4 (errors are in `error.issues`)                                                         |
| Auth         | JWT access + refresh tokens bound to a `Session` row, email OTP, Firebase (Google/Apple) SSO |
| Jobs         | BullMQ on Redis                                                                              |
| Real-time    | Socket.io (optional Redis adapter for several instances)                                     |
| Files        | AWS S3 (+ optional CloudFront), images resized with `sharp`                                  |
| Email / Push | SendGrid, Firebase Cloud Messaging                                                           |
| Payments     | Stripe REST client + verified webhooks (`packages/libs/stripe`)                              |
| Docs         | Swagger (swagger-jsdoc) at `/api-docs`                                                       |
| Logging      | Winston (console; JSON files in production)                                                  |

---

## 1. Project structure

```
.
├── src/
│   ├── server.ts                  # App entry: middleware, routes, socket, graceful shutdown
│   ├── config/                    # firebase, queue (BullMQ), redis, swagger, file-upload (multer)
│   ├── controller/                # Request handlers: {module}.controller.ts
│   ├── routes/
│   │   ├── health.router.ts       # GET /health
│   │   └── v1/                    # {module}.router.ts + index.ts (registers every router)
│   ├── jobs/
│   │   ├── workers.ts             # One BullMQ Worker per queue
│   │   └── processors/            # Job logic: {module}.processor.ts
│   ├── socket/
│   │   ├── index.ts               # Socket.io server setup
│   │   ├── io.ts                  # getSocketIO(), emitToUser()
│   │   ├── auth.middleware.ts     # JWT + session check on connect
│   │   ├── events.ts              # SOCKET_EVENTS constants
│   │   └── handlers/              # connection.handler.ts + register{X}Handlers
│   └── utils/logger.ts
├── packages/
│   ├── error-handaler/            # AppError classes, errorMiddleware, response helpers
│   ├── libs/
│   │   ├── prisma/                # Prisma client singleton
│   │   ├── stripe/                # Stripe REST client + webhook signature check
│   │   └── database/
│   │       ├── enums/             # App-level enums not stored as Prisma enums
│   │       └── validators/        # Zod schemas: {module}.validators.ts
│   └── utils/
│       ├── helpers/               # {module}.helper.ts (auth, jwt, session, notification, s3, user)
│       ├── middlewares/           # auth.middleware.ts, rate-limiter.middleware.ts
│       └── email-templates/       # layout + one file per template, sendEmail()
├── prisma/
│   ├── schema.prisma
│   ├── migrations/                # Committed; production runs `prisma migrate deploy`
│   ├── seed.ts                    # Calls every seed in ./seeds
│   └── seeds/
├── deploy/                        # docker-compose + nginx templates (see docs/DEPLOYMENT-PATTERN.md)
└── docs/
```

Import paths: relative imports are the norm. The alias `@packages/*` also works (tsconfig paths in
dev, `module-alias` in `dist`).

### What the boilerplate already contains

| Module        | Endpoints                              | Notes                                                                                                                         |
| ------------- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Health        | `GET /`, `GET /health`                 | `/health` checks the database                                                                                                 |
| Auth          | `/api/v1/auth/*`                       | register, verify email, login, refresh, logout, forgot/reset/change password, Firebase SSO. See `docs/AUTH_MODULE_SUMMARY.md` |
| Users         | `/api/v1/users/*`                      | me, update profile (+avatar), complete setup, avatar, delete account                                                          |
| Notifications | `/api/v1/notifications/*`              | list, unread count, read, delete, device tokens, preferences, test                                                            |
| Payments      | `POST /api/v1/payments/webhook/stripe` | verified webhook skeleton; add event handlers                                                                                 |
| Socket.io     | `notification:new`, `presence:check`   | personal room `user:{id}` per user                                                                                            |

---

## 2. Creating a new feature module

Follow this exact sequence (example module: `booking`).

### Step 1: Database schema - `prisma/schema.prisma`

Add models under the `PROJECT MODULES` marker.

```prisma
model Booking {
  id        String        @id @default(cuid())
  userId    String
  user      User          @relation(fields: [userId], references: [id], onDelete: Cascade)
  startsAt  DateTime
  status    BookingStatus @default(PENDING)
  notes     String?       @db.VarChar(1000)
  priceCents Int          // money: integer minor units, never Float

  // Soft delete
  isDeleted Boolean   @default(false)
  deletedAt DateTime?

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@index([userId])
  @@index([isDeleted])
  @@map("bookings")
}
```

Then add the back-relation on `User` (`bookings Booking[]`) and create the migration:

```bash
npm run db:migrate -- --name add_bookings   # creates prisma/migrations/<timestamp>_add_bookings
```

**Rules**

- Primary key `@id @default(cuid())`.
- Foreign keys: `onDelete: Cascade` for owned child rows; `SetNull` / `Restrict` when history must
  survive.
- Soft delete (`isDeleted`, `deletedAt`) for user-facing content. Ledgers, payments and audit rows
  are never deleted.
- Timestamps `createdAt`, `updatedAt` on every model.
- `@@index` on foreign keys and frequently filtered columns.
- `@@map("snake_case_plural")` for table names.
- **Money is stored as integer cents (`Int`) or `Decimal`, never `Float`.**
- Times are stored in UTC (`DateTime`).
- Always commit the generated migration folder.

### Step 2: Validation - `packages/libs/database/validators/booking.validators.ts`

```typescript
import { z } from 'zod';

export const createBookingSchema = z.object({
  startsAt: z.coerce.date(),
  notes: z.string().trim().max(1000).optional(),
});

export const updateBookingSchema = createBookingSchema.partial();

export const listBookingsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export type CreateBookingInput = z.infer<typeof createBookingSchema>;
```

**Rules**

- Every body, query and param from the client is validated with Zod (`safeParse`).
- Use `z.coerce` for query-string numbers/dates.
- Separate schemas for create / update / list.
- For `multipart/form-data`, every value arrives as a string - see the `emptyToNull` helpers in
  `user.validators.ts`.

### Step 3: Helpers - `packages/utils/helpers/booking.helper.ts`

Reusable queries, Prisma `select` objects and business rules that more than one controller (or a
job) needs.

```typescript
import prisma from '../../libs/prisma';
import { Prisma } from '@prisma/client';

export const bookingSelect = {
  id: true,
  startsAt: true,
  status: true,
  notes: true,
  createdAt: true,
} satisfies Prisma.BookingSelect;

/**
 * Find a booking owned by the user (null when missing, deleted or not theirs)
 */
export function findOwnBooking(bookingId: string, userId: string) {
  return prisma.booking.findFirst({
    where: { id: bookingId, userId, isDeleted: false },
    select: bookingSelect,
  });
}
```

**Rules**

- File name `{module}.helper.ts`; JSDoc on every exported function.
- Always filter `isDeleted: false` on soft-deleted models.
- Share `select` objects with `satisfies Prisma.XSelect` so responses never leak columns.

### Step 4: Controller - `src/controller/booking.controller.ts`

```typescript
import { Request, Response } from 'express';
import {
  ValidationError,
  NotFoundError,
  UnauthorizedError,
} from '../../packages/error-handaler/index';
import {
  asyncHandler,
  sendSuccessResponse,
  handleDatabaseOperation,
} from '../../packages/error-handaler/error-middleware';
import { sendPaginatedResponse } from '../../packages/error-handaler/helpers';
import prisma from '../../packages/libs/prisma';
import {
  createBookingSchema,
  listBookingsQuerySchema,
} from '../../packages/libs/database/validators/booking.validators';
import { bookingSelect, findOwnBooking } from '../../packages/utils/helpers/booking.helper';
import logger from '../utils/logger';

/**
 * Get authenticated user ID or throw 401
 */
function getCurrentUserId(req: Request): string {
  const userId = req.user?.id;
  if (!userId) {
    throw new UnauthorizedError('User not authenticated');
  }
  return userId;
}

/**
 * POST /bookings
 * Create a booking
 */
export const createBooking = asyncHandler(async (req: Request, res: Response) => {
  const userId = getCurrentUserId(req);

  const validatedData = createBookingSchema.safeParse(req.body);
  if (!validatedData.success) {
    throw new ValidationError(
      'Invalid booking data',
      validatedData.error.issues.map(issue => issue.message)
    );
  }

  const booking = await handleDatabaseOperation(
    () =>
      prisma.booking.create({
        data: { userId, ...validatedData.data, priceCents: 0 },
        select: bookingSelect,
      }),
    'creating booking'
  );

  logger.info('Booking created', { userId, bookingId: booking.id });

  return sendSuccessResponse(res, booking, 'Booking created successfully', 201);
});

/**
 * GET /bookings
 * Paginated list of own bookings (newest first)
 */
export const listBookings = asyncHandler(async (req: Request, res: Response) => {
  const userId = getCurrentUserId(req);

  const validatedQuery = listBookingsQuerySchema.safeParse(req.query);
  if (!validatedQuery.success) {
    throw new ValidationError(
      'Invalid query',
      validatedQuery.error.issues.map(issue => issue.message)
    );
  }

  const { page, limit } = validatedQuery.data;
  const where = { userId, isDeleted: false };

  const [items, total] = await Promise.all([
    prisma.booking.findMany({
      where,
      select: bookingSelect,
      orderBy: { createdAt: 'desc' },
      take: limit,
      skip: (page - 1) * limit,
    }),
    prisma.booking.count({ where }),
  ]);

  return sendPaginatedResponse(
    res,
    items,
    { page, limit, total, totalPages: Math.ceil(total / limit) },
    'Bookings fetched successfully'
  );
});

/**
 * DELETE /bookings/:bookingId
 * Soft delete own booking
 */
export const deleteBooking = asyncHandler(async (req: Request, res: Response) => {
  const userId = getCurrentUserId(req);
  const bookingId = req.params.bookingId as string;

  const booking = await findOwnBooking(bookingId, userId);
  if (!booking) {
    // 404 (not 403) so other users' IDs can't be probed
    throw new NotFoundError('Booking not found');
  }

  await handleDatabaseOperation(
    () =>
      prisma.booking.update({
        where: { id: bookingId },
        data: { isDeleted: true, deletedAt: new Date() },
      }),
    'deleting booking'
  );

  logger.info('Booking deleted', { userId, bookingId });

  return sendSuccessResponse(res, null, 'Booking deleted successfully', 200);
});
```

**Controller rules**

1. Wrap every handler in `asyncHandler` (from `packages/error-handaler/error-middleware`).
2. Get the user with `getCurrentUserId(req)` → **401 `UnauthorizedError`** when missing.
3. Validate input with Zod `safeParse` → `ValidationError` with the messages.
4. Check ownership / role / tenant **before** reading or writing. Return `404` for resources the
   user may not see.
5. Wrap writes and important reads in `handleDatabaseOperation(() => ..., 'context')` (maps Prisma
   errors to `409/404/500`).
6. Use `prisma.$transaction` when several writes must succeed together.
7. Log important actions with `logger.info/warn/error` (IDs only, no personal data).
8. Respond with `sendSuccessResponse` / `sendPaginatedResponse` and the right status (200, 201).
9. Never return secrets or internal columns (`passwordHash`, tokens, S3 keys) - use `select`.
10. Money, prices, permissions and limits are computed on the server, never trusted from the client.
11. Slow or retryable side effects (push, email, SMS) go to a queue, not inline.

### Step 5: Routes - `src/routes/v1/booking.router.ts`

```typescript
import express, { Router } from 'express';
import { createBooking, listBookings, deleteBooking } from '../../controller/booking.controller';
import { authenticateToken } from '../../../packages/utils/middlewares/auth.middleware';

const bookingRouter: Router = express.Router();

// All routes require authentication
bookingRouter.use(authenticateToken);

/**
 * @swagger
 * /bookings:
 *   post:
 *     tags: [Bookings]
 *     summary: Create a booking
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [startsAt]
 *             properties:
 *               startsAt:
 *                 type: string
 *                 format: date-time
 *               notes:
 *                 type: string
 *     responses:
 *       201:
 *         description: Booking created
 *       400:
 *         description: Validation error
 *   get:
 *     tags: [Bookings]
 *     summary: List own bookings
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: Paginated bookings
 */
bookingRouter.post('/', createBooking);
bookingRouter.get('/', listBookings);
bookingRouter.delete('/:bookingId', deleteBooking);

export default bookingRouter;
```

**Router rules**

- One `express.Router()` per module; auth middleware at router level (or per route for public
  endpoints).
- Swagger JSDoc (`@swagger`) on every endpoint, in the same style as the existing routers
  (`auth.router.ts`, `user.router.ts`, `notification.router.ts`): `tags`, `summary`, `security` for
  protected routes, `requestBody` and `responses`. Copy one of them as the starting point.
- RESTful verbs and readable paths (`/bookings/:bookingId`).
- Role checks: `requireAdmin` or `requireRole(UserRole.ADMIN, ...)` after `authenticateToken`.
- Public endpoints that work better with a user: `optionalAuthenticate`.
- Sensitive public endpoints: add `authRateLimiter` or `createRateLimiter({...})`.
- File uploads: multer middleware from `src/config/file-upload.ts` (see section 10).

### Step 6: Register the router - `src/routes/v1/index.ts`

```typescript
import bookingRouter from './booking.router';

v1Router.use('/bookings', bookingRouter);
```

### Step 7: Docs

Update this guide (if a new pattern appears), `env.example` (new variables) and the module's
Swagger.

---

## 3. Error handling

### Error classes - `packages/error-handaler/index.ts`

| Class                  | Status | Use for                                       |
| ---------------------- | ------ | --------------------------------------------- |
| `ValidationError`      | 400    | invalid input                                 |
| `BadRequestError`      | 400    | request not allowed in the current state      |
| `UnauthorizedError`    | 401    | not signed in / bad token                     |
| `ForbiddenError`       | 403    | signed in but not allowed                     |
| `NotFoundError`        | 404    | missing (or not visible to this user)         |
| `ConflictError`        | 409    | duplicate / state conflict                    |
| `BusinessLogicError`   | 422    | business rule broken                          |
| `RateLimitError`       | 429    | too many requests                             |
| `ExternalServiceError` | 503    | Stripe/SendGrid/etc. failed or not configured |
| `DatabaseError`        | 500    | wrapped by `handleDatabaseOperation`          |

All extend `AppError(message, statusCode, isOperational, details, errorCode)`. Pass extra data as
the second argument: `throw new BadRequestError('Slot taken', { slotId })`.

### Response formats

Success (`sendSuccessResponse`):

```json
{ "success": true, "message": "Booking created successfully", "data": {}, "timestamp": "..." }
```

Paginated (`sendPaginatedResponse`):

```json
{
  "success": true,
  "message": "Bookings fetched successfully",
  "data": [],
  "pagination": { "page": 1, "limit": 20, "total": 45, "totalPages": 3 },
  "timestamp": "..."
}
```

Error (`errorMiddleware`):

```json
{
  "success": false,
  "error": {
    "type": "ValidationError",
    "code": "VALIDATION_ERROR",
    "message": "Invalid booking data",
    "statusCode": 400,
    "timestamp": "...",
    "requestId": "...",
    "details": ["..."]
  },
  "meta": { "path": "/api/v1/bookings", "method": "POST" }
}
```

- In production, 5xx responses never include `details` or stack traces.
- Apps should branch on `error.code` (e.g. `TOKEN_EXPIRED` → refresh the token), not on `message`.

---

## 4. Authentication & authorization

- `Authorization: Bearer <accessToken>` on every protected request.
- `authenticateToken` verifies the JWT, checks that its `Session` row exists and still holds this
  token, loads the user and rejects deleted / inactive accounts. It sets `req.user`,
  `req.sessionId`.
- Refresh: `POST /auth/refresh-token` rotates both tokens; the old access token stops working.
- Logout / password change / account deletion delete sessions, so tokens die immediately.
- Roles: `UserRole` (`SUPER_ADMIN`, `ADMIN`, `USER`) on `User`. Add project roles to the enum and
  check them with `requireRole(...)`.
- Ownership/tenant checks live in the controller/helper (Step 4, rule 4).

Details: `docs/AUTH_MODULE_SUMMARY.md`.

---

## 5. Logging - `src/utils/logger.ts`

```typescript
import logger from '../utils/logger';

logger.info('Booking created', { userId, bookingId });
logger.warn('Payment retry', { bookingId, attempt });
logger.error('Failed to send email', { userId, error: (error as Error).message });
```

**Do log**: auth events, create/update/delete, payments, email/SMS/push sends, file uploads, job
runs, security events (failed logins, rate limits).

**Never log**: passwords, OTP codes, tokens, card data, health data, full request bodies, or
personal data (emails/phones) beyond what is needed to debug. Use IDs.

---

## 6. Background jobs (BullMQ)

Queues live in `src/config/queue.ts`, workers in `src/jobs/workers.ts`, job logic in
`src/jobs/processors/{module}.processor.ts`. Redis settings come from `src/config/redis.ts`.

### Add a queue

```typescript
// src/config/queue.ts
export const emailQueue = new Queue('email', defaultQueueOptions);
const allQueues = [notificationQueue, emailQueue]; // for health + shutdown
```

### Add a processor

```typescript
// src/jobs/processors/email.processor.ts
import { Job } from 'bullmq';
import { sendEmail } from '../../../packages/utils/email-templates';
import logger from '../../utils/logger';

export interface SendEmailJobData {
  to: string;
  subject: string;
  text: string;
  template: string;
  data: Record<string, string>;
}

export async function processSendEmail(job: Job<SendEmailJobData>): Promise<void> {
  const { to, subject, text, template, data } = job.data;
  await sendEmail(to, subject, text, template, data);
  logger.info('Email job processed', { jobId: job.id, template });
  // Throwing here makes BullMQ retry with backoff
}
```

### Register the worker

```typescript
// src/jobs/workers.ts
export const emailWorker = new Worker(
  'email',
  async job => {
    switch (job.name) {
      case 'send-email':
        return processSendEmail(job);
      default:
        logger.warn(`Unknown email job type: ${job.name}`);
    }
  },
  { connection: redisConnection, concurrency: 5 } as WorkerOptions
);
const allWorkers = [notificationWorker, emailWorker];
```

### Enqueue

```typescript
await emailQueue.add('send-email', data); // now
await emailQueue.add('send-email', data, { delay: 60_000 }); // in 1 minute
await emailQueue.add('send-email', data, { jobId: `reminder:${bookingId}` }); // de-duplicated
```

### Scheduled (repeatable) jobs

Use BullMQ job schedulers, not `node-cron` (cron would run once per API instance):

```typescript
// e.g. in a schedule function called from server.ts after listen()
await maintenanceQueue.upsertJobScheduler(
  'daily-cleanup', // scheduler id (idempotent)
  { pattern: '0 2 * * *' }, // every day at 02:00 UTC
  { name: 'cleanup', data: {} }
);
```

**Rules**: processors are idempotent (jobs can run twice), use `jobId` to de-duplicate, keep
payloads small (IDs, not whole records), log start/finish/failure.

---

## 7. Notifications

```typescript
import { queueNotification } from '../../packages/utils/helpers/notification.helper';
import { NotificationCategory } from '../../packages/libs/database/enums';

await queueNotification({
  userId,
  category: NotificationCategory.ACCOUNT,
  title: 'Password changed',
  message: 'Your password was changed. If this was not you, contact support.',
  data: { screen: 'SECURITY' }, // deep link for the app
});
```

`notifyUser` (run by the worker) respects the user's preferences, stores the in-app notification,
emits `notification:new` over Socket.io and sends FCM push to the user's devices.

**Adding a category**: add it to `NotificationCategory` (`packages/libs/database/enums`), map it in
`CATEGORY_PREFERENCE_FIELD` (`notification.helper.ts`), and - if users can turn it off - add a
Boolean to `NotificationPreference`, `DEFAULT_NOTIFICATION_PREFERENCES` and
`updateNotificationPreferencesSchema`.

---

## 8. WebSockets (Socket.io)

- Clients connect with `auth: { token: accessToken }`. `src/socket/auth.middleware.ts` verifies the
  JWT + session and sets `socket.data.user = { id, email }`.
- Each socket joins its personal room `user:{userId}`. From anywhere on the server:
  `emitToUser(userId, SOCKET_EVENTS.X, payload)` (`src/socket/io.ts`).
- Event names: `{module}:{action}` in `src/socket/events.ts`.

### Add a handler

```typescript
// src/socket/handlers/booking.handler.ts
import { Server, Socket } from 'socket.io';
import { SOCKET_EVENTS } from '../events';
import logger from '../../utils/logger';

export const registerBookingHandlers = (io: Server, socket: Socket) => {
  const userId = socket.data.user.id;

  socket.on(SOCKET_EVENTS.BOOKING_WATCH, async (data: { bookingId?: string }) => {
    try {
      // 1. validate input  2. check access in the DB  3. join room / emit
      if (!data?.bookingId) return;
      socket.join(`booking:${data.bookingId}`);
    } catch (error) {
      logger.error('booking:watch failed', { userId, error: (error as Error).message });
      socket.emit(SOCKET_EVENTS.ERROR, { message: 'Could not watch booking' });
    }
  });
};
```

Register it in `src/socket/handlers/connection.handler.ts` next to
`registerPresenceHandlers(io, socket)`.

**Rules**: validate every payload, check DB permissions before joining a room, never trust IDs from
the client, wrap handlers in try/catch (socket errors don't reach the Express error middleware).
Writes that must be reliable go through the REST API; sockets are for live updates.

---

## 9. Database patterns

### Soft delete

```typescript
await prisma.booking.update({
  where: { id },
  data: { isDeleted: true, deletedAt: new Date() },
});
// Every query on soft-deleted models filters isDeleted: false
```

### Pagination

- **Page-based** (admin tables, notifications): `page`, `limit` → `sendPaginatedResponse`.
- **Cursor-based** (infinite feeds, chat):

```typescript
const items = await prisma.item.findMany({
  where: { isDeleted: false },
  take: limit + 1,
  ...(cursor && { cursor: { id: cursor }, skip: 1 }),
  orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
});
const hasMore = items.length > limit;
const page = hasMore ? items.slice(0, limit) : items;
return sendSuccessResponse(res, {
  items: page,
  meta: { limit, nextCursor: hasMore ? page[page.length - 1].id : null, hasMore },
});
```

(Don't use `id < cursor` with cuid: IDs are not ordered by time.)

### Transactions

```typescript
const booking = await prisma.$transaction(async tx => {
  const created = await tx.booking.create({ data });
  await tx.auditLog.create({
    data: { userId, action: 'CREATE', resource: 'booking', resourceId: created.id },
  });
  return created;
});
```

### Batch

```typescript
await prisma.notification.updateMany({
  where: { userId, isRead: false },
  data: { isRead: true, readAt: new Date() },
});
```

### Avoid N+1

Fetch related data with `select`/`include` or one `findMany({ where: { id: { in: ids } } })`, never
a query inside a loop.

---

## 10. Files (S3)

Three functions in `packages/utils/helpers/s3.helper.ts` cover every case:

| Function                      | Use                                                  |
| ----------------------------- | ---------------------------------------------------- |
| `uploadFile(file, options)`   | one image / video / document                         |
| `uploadFiles(files, options)` | many files, any mix of types (rolls back on failure) |
| `deleteFiles(keyOrKeys)`      | delete one or many (never throws)                    |

Each upload returns `{ url, key, mimeType, size, originalName }`. **Save `url` and `key` in the DB**
(the key is needed to delete the file).

### 1. Router: pick the multer middleware (`src/config/file-upload.ts`)

```typescript
import { upload, createUpload, FILE_TYPES } from '../../config/file-upload';

// Images (default preset: 5MB, up to 10 files)
router.put('/avatar', upload.single('avatar'), handler);
router.post('/photos', upload.array('photos', 10), handler);

// Images + videos together
const mediaUpload = createUpload({
  allowedTypes: [...FILE_TYPES.image, ...FILE_TYPES.video],
  maxFileSizeMB: 50,
  maxFiles: 10,
});
router.post(
  '/media',
  mediaUpload.fields([
    { name: 'images', maxCount: 5 },
    { name: 'videos', maxCount: 2 },
  ]),
  handler
);
```

### 2. Controller: upload

```typescript
import { uploadFile, uploadFiles, deleteFiles } from '../../packages/utils/helpers/s3.helper';

// One file (image resized to WebP)
const photo = await uploadFile(req.file!, {
  folder: `bookings/${bookingId}`,
  resizeImage: { width: 1600, height: 1600 },
});

// Many files from .array()
const photos = await uploadFiles(req.files as Express.Multer.File[], {
  folder: `bookings/${bookingId}`,
  resizeImage: { width: 1600, height: 1600 }, // applied to images only; videos/files go as-is
});

// Many files from .fields()
const files = req.files as Record<string, Express.Multer.File[]>;
const media = await uploadFiles(Object.values(files).flat(), { folder: `posts/${postId}` });

// Delete (after the DB change is saved)
await deleteFiles(oldKey);
await deleteFiles(oldKeys);
```

**Rules**

- Upload only after validation passes; delete the old object only after the DB update succeeds.
- Files are held in memory by multer. Keep `maxFileSizeMB` sensible. For large videos, confirm the
  approach with Saleem Raza first (direct upload from the app to S3 is the scalable option).

---

## 11. Email

```typescript
import { sendEmail } from '../../packages/utils/email-templates';
await sendEmail(to, subject, plainText, 'welcomeTemplate', { name, url });
```

New email template: create `packages/utils/email-templates/{name}Template.ts` using
`renderEmailLayout`, `heading`, `paragraph`, `button`, `notice`, `escapeHtml` from `layout.ts`, and
register it in `templates.ts`. Always `escapeHtml` user-provided values. `EMAIL_ENABLED=false` logs
instead of sending.

SMS is not part of the boilerplate. When a project needs it, confirm the provider with Saleem Raza
and install it in that project.

---

## 12. Stripe

- `packages/libs/stripe` - REST client (`stripe.checkout`, `refunds`, `customers`, `subscriptions`,
  `billingPortal`) and `constructWebhookEvent(rawBody, signature)`.
- Webhook: `POST /api/v1/payments/webhook/stripe` (`src/controller/payment.controller.ts`).
  `server.ts` keeps the raw body for this path and skips the rate limiter. Add a `case` per event;
  handlers must be idempotent (Stripe retries).
- Pass an `idempotencyKey` for create calls triggered by user actions.

---

## 13. Security checklist (every PR)

**Authentication**

- [ ] `authenticateToken` on protected routes; `getCurrentUserId(req)` in handlers

**Authorization**

- [ ] Ownership / role / tenant checked before every read and write
- [ ] Hidden resources return 404

**Input**

- [ ] Every body/query/param validated with Zod
- [ ] File uploads limited by size and type (multer preset)
- [ ] Raw SQL only through `prisma.$queryRaw` tagged templates (parameterised)

**Data**

- [ ] Passwords/OTPs hashed with bcrypt (12 / 10 rounds) - already handled by auth helpers
- [ ] No secrets, tokens or personal data in logs, URLs or responses (`select`, not `include` of
      whole rows)
- [ ] Soft delete for user content

**Abuse**

- [ ] Rate limit on public/sensitive endpoints (`authRateLimiter`, `createRateLimiter`)

**Secrets**

- [ ] New env variables added to `env.example` with empty/placeholder values only

---

## 14. Code quality checklist

- [ ] `npm run type-check` and `npm run lint:check` pass (pre-commit runs lint-staged, pre-push runs
      type-check)
- [ ] No `any` unless unavoidable; named types for inputs (`z.infer`)
- [ ] Small functions, one job each; shared logic in helpers
- [ ] No commented-out code
- [ ] JSDoc on exported helpers; Swagger on every endpoint
- [ ] Migration committed with the schema change

---

## 15. Deployment checklist

- [ ] `npm run db:migrate:deploy` runs on start (Dockerfile CMD) - migrations tested locally first
- [ ] All env variables set; `ACCESS_TOKEN_SECRET` / `REFRESH_TOKEN_SECRET` are long random values
- [ ] `CORS_ORIGINS` and `SOCKET_CORS_ORIGINS` list the real web origins
- [ ] `ENABLE_SWAGGER=false` in production unless the docs should be public
- [ ] `/health` returns 200
- [ ] Logs reachable; error tracking configured
- [ ] Database backups enabled (RDS automated backups)

Full recipe: `docs/DEPLOYMENT-PATTERN.md`.

---

## 16. Commands

| Command                                                  | What it does                       |
| -------------------------------------------------------- | ---------------------------------- |
| `npm run dev`                                            | Start with nodemon + ts-node       |
| `npm run build` / `npm start`                            | Compile to `dist/` / run the build |
| `npm run db:migrate -- --name x`                         | Create + apply a migration (dev)   |
| `npm run db:migrate:deploy`                              | Apply migrations (prod)            |
| `npm run db:seed`                                        | Run `prisma/seed.ts`               |
| `npm run db:studio`                                      | Prisma Studio                      |
| `npm run type-check` / `npm run lint` / `npm run format` | Quality                            |

---

## 17. Troubleshooting

| Problem                                                                  | Check                                                                                |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| Server exits: `ACCESS_TOKEN_SECRET and REFRESH_TOKEN_SECRET must be set` | `.env` copied from `env.example`                                                     |
| `P2002 Unique constraint failed` → 409                                   | duplicate; check before creating or handle the conflict                              |
| `401 TOKEN_EXPIRED`                                                      | app must call `/auth/refresh-token`                                                  |
| `401 Session not found`                                                  | user logged out / changed password; sign in again                                    |
| Socket connect error `Authentication failed`                             | token passed as `auth.token`; session still exists                                   |
| Jobs stuck in `waiting`                                                  | Redis reachable (`REDIS_HOST`); worker registered in `workers.ts`                    |
| Push not delivered                                                       | Firebase configured (log says "Firebase is not configured"); device token registered |
| S3 upload fails                                                          | `AWS_S3_BUCKET`, region, IAM permissions                                             |
| Email not sent                                                           | `SENDGRID_API_KEY`, verified sender `SENDGRID_FROM_EMAIL`, `EMAIL_ENABLED`           |

---

> **Remember**: consistency is the point. Copy the closest existing module, follow these steps, and
> keep this guide true to the code.
