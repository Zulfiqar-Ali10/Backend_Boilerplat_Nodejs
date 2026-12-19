# Node.js API Boilerplate

Express 5 + TypeScript + Prisma (PostgreSQL) backend with production-ready auth, notifications,
background jobs, real-time sockets, file uploads and deployment templates. Start every new backend
from here and add project modules on top.

## What's inside

| Area          | Included                                                                                                                                                                                                    |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth          | Email + password with email OTP verification, login, refresh-token rotation, logout, forgot/reset/change password, password history, Google/Apple SSO via Firebase, per-device sessions, auth rate limiting |
| Users         | Own profile, avatar upload (S3 + sharp), profile-setup flag, account deletion (App Store requirement)                                                                                                       |
| Notifications | In-app list + unread count + preferences, FCM push, device tokens, live `notification:new` socket event, BullMQ queue                                                                                       |
| Real-time     | Socket.io with JWT auth, personal rooms, presence, optional Redis adapter                                                                                                                                   |
| Jobs          | BullMQ queues/workers (Redis)                                                                                                                                                                               |
| Integrations  | SendGrid email, AWS S3/CloudFront uploads (images, videos, files), Stripe webhook verification                                                                                                              |
| Platform      | Central error handling, Zod validation, Winston logging, Helmet, CORS, compression, Swagger at `/api-docs`, `/health`                                                                                       |
| Ops           | Dockerfile, docker-compose + nginx + certbot templates, Husky + lint-staged                                                                                                                                 |

## Quick start

Requirements: Node 24+ (26 LTS recommended), PostgreSQL 14+, Redis 6+.

```bash
npm install
cp env.example .env              # fill DATABASE_URL, REDIS_*, ACCESS/REFRESH_TOKEN_SECRET at minimum
npm run db:migrate               # create tables
npm run db:seed                  # optional: super admin from ADMIN_EMAIL / ADMIN_PASSWORD
npm run dev                      # http://localhost:6001
```

- Swagger: http://localhost:6001/api-docs
- Health: http://localhost:6001/health

Services that are not configured (Firebase, SendGrid, Stripe, S3) don't stop the server; the feature
that needs them returns a clear error. For local work set `EMAIL_ENABLED=false` to log emails
instead of sending them.

The boilerplate only ships libraries it uses. Install project-specific ones (e.g. `twilio` for SMS)
in the project, after confirming with the backend lead.

## Starting a new project from this boilerplate

1. Copy the repo and rename `name` in `package.json`.
2. In `.env`: `APP_NAME`, `JWT_ISSUER` (unique per project), new secrets, `CORS_ORIGINS`.
3. Email branding: `APP_NAME`, `EMAIL_BRAND_COLOR`, `EMAIL_LOGO_URL`.
4. Extend `UserProfile`, `UserRole` and `NotificationCategory` for the project.
5. Add modules following [docs/AI-DEVELOPMENT-GUIDE.md](docs/AI-DEVELOPMENT-GUIDE.md).
6. Deploy with [docs/DEPLOYMENT-PATTERN.md](docs/DEPLOYMENT-PATTERN.md).

## Docs

| File                                                                   | Contents                                                      |
| ---------------------------------------------------------------------- | ------------------------------------------------------------- |
| [docs/AI-DEVELOPMENT-GUIDE.md](docs/AI-DEVELOPMENT-GUIDE.md)           | Structure, patterns and checklists - read before writing code |
| [docs/AUTH_MODULE_SUMMARY.md](docs/AUTH_MODULE_SUMMARY.md)             | Auth endpoints, flows and rules                               |
| [docs/DEPLOYMENT-PATTERN.md](docs/DEPLOYMENT-PATTERN.md)               | Single EC2 + Docker Compose + RDS + S3 deployment             |
| [packages/error-handaler/README.md](packages/error-handaler/README.md) | Error classes and helpers                                     |

## Scripts

| Command                                                  | What it does                     |
| -------------------------------------------------------- | -------------------------------- |
| `npm run dev`                                            | Development server (nodemon)     |
| `npm run build` / `npm start`                            | Build to `dist/` / run the build |
| `npm run db:migrate`                                     | Create/apply migrations (dev)    |
| `npm run db:migrate:deploy`                              | Apply migrations (prod)          |
| `npm run db:seed` / `npm run db:studio`                  | Seed / Prisma Studio             |
| `npm run type-check` / `npm run lint` / `npm run format` | Code quality                     |

## Versions and updates

- All packages are on their latest stable versions, except **TypeScript, which stays on 5.9**.
  TypeScript 7 is a new native compiler, and `typescript-eslint` (lint and the pre-commit hook) and
  `ts-node` (`npm run dev`, seeds) don't support it yet. Upgrade once they do.
- Prisma stays on 7.x. Its npm `latest` tag can point to an 8.0 RC, so don't run
  `npm install prisma@latest`.
- Every 2–3 months, run:

```bash
npm audit                                              # check for security issues
npm update                                             # minor/patch only, no breaking changes
npm run type-check && npm run lint && npm run build    # verify
```

Do major version upgrades on purpose, one at a time, and confirm with the backend lead first.
