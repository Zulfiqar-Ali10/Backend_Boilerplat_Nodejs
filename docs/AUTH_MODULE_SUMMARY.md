# Auth Module

Covers the Login, Sign Up, Verify Email, Forgot Password, Set New Password and Change Password
screens, plus Google/Apple sign-in via Firebase.

All the sign-in/sign-up/OTP/password-reset endpoints are rate limited per IP (`AUTH_RATE_LIMIT_MAX`,
default 10 per 15 minutes).

## Endpoints

| Method | Path                               | Auth   | Screen                       |
| ------ | ---------------------------------- | ------ | ---------------------------- |
| POST   | `/auth/user-register`              | –      | Sign Up                      |
| POST   | `/auth/user-verify`                | –      | Verify your email            |
| POST   | `/auth/resend-otp`                 | –      | "Resend code"                |
| POST   | `/auth/user-login`                 | –      | Login                        |
| POST   | `/auth/firebase/sso`               | –      | Continue with Google / Apple |
| POST   | `/auth/refresh-token`              | –      | (silent token refresh)       |
| POST   | `/auth/logout`                     | Bearer | Settings → Logout            |
| POST   | `/auth/forgot-password`            | –      | Forgot Password              |
| POST   | `/auth/verify-forgot-password-otp` | –      | Reset code entry             |
| POST   | `/auth/reset-password`             | –      | Set New Password             |
| POST   | `/auth/change-password`            | Bearer | Settings → Change Password   |

Full request/response docs are in Swagger (`src/routes/v1/auth.router.ts`).

## Flows

### Sign up

```
POST /auth/user-register  { fullName, email, password, confirmPassword }
  → creates User (PENDING_VERIFICATION) + UserProfile (fullName)
  → emails a 6-digit code                                    → { userId, email }
POST /auth/user-verify    { email, otp }
  → user ACTIVE + verified, session created                  → AuthResponse
```

Registering again with an unverified email updates the password/name and resends the code.

### Login

```
POST /auth/user-login { email, password }                    → AuthResponse
```

- Unverified email → a new code is sent and `403` is returned with
  `details.requiresEmailVerification = true`.
- Google/Apple-only account (no password) → `401` asking to use the social button.

### Google / Apple (Firebase SSO)

```
POST /auth/firebase/sso { idToken, fullName? }               → AuthResponse + isNewUser
```

- Returns `503` when Firebase is not configured.
- Firebase `sign_in_provider` is mapped to `AuthProvider`: `google.com` → `GOOGLE`, `apple.com` →
  `APPLE`, anything else → `FIREBASE`.
- New email → creates a verified user + profile (name from token, or `fullName`, which Apple only
  provides on first sign-in).
- Existing email → links the provider (only when the provider verified the email) and activates a
  pending email sign-up.

### Forgot password

```
POST /auth/forgot-password            { email }              → generic message (never reveals if email exists)
POST /auth/verify-forgot-password-otp { email, otp }         → { resetToken, expiresInSeconds: 600 }
POST /auth/reset-password             { resetToken, newPassword, confirmPassword }
  → password updated, all sessions revoked → app shows "Password updated" → Login
```

The reset token is a signed JWT (10 min) and is single-use: it also requires the verified OTP row,
which is deleted after the reset.

### Change password

```
POST /auth/change-password { currentPassword, newPassword, confirmPassword }
  → password updated, other devices logged out, current session kept
```

## AuthResponse

```json
{
  "accessToken": "...",
  "refreshToken": "...",
  "accessTokenExpiresAt": "...",
  "refreshTokenExpiresAt": "...",
  "user": {
    "id": "...",
    "email": "...",
    "isVerified": true,
    "role": "USER",
    "hasPassword": true,
    "requiresProfileSetup": true
  },
  "profile": {
    "id": "...",
    "fullName": "Jane Doe",
    "firstName": null,
    "lastName": null,
    "avatarUrl": null
  }
}
```

- `requiresProfileSetup` → show onboarding/profile setup or Home. The app calls
  `PATCH /users/profile/setup/complete` when onboarding is done.
- `hasPassword = false` → hide Change Password in Settings.

### Token errors (what the app should do)

| Response                      | Meaning                                | App action                             |
| ----------------------------- | -------------------------------------- | -------------------------------------- |
| `401` + `code: TOKEN_EXPIRED` | access token expired                   | call `/auth/refresh-token`, retry once |
| `401` other codes             | session revoked / logged out elsewhere | clear tokens → Login                   |
| `403`                         | account not active                     | show message → Login                   |

## Rules

| Rule                | Value                                                                      |
| ------------------- | -------------------------------------------------------------------------- |
| Password            | 8–128 chars, at least 1 uppercase letter and 1 number (bcrypt, 12 rounds)  |
| Password reuse      | Cannot match current or last 5 passwords (`PasswordHistory`)               |
| OTP                 | 6 digits, bcrypt-hashed, expires in 5 min                                  |
| OTP resend cooldown | 60 s (`429`)                                                               |
| OTP lockout         | 5 wrong attempts → 15 min (`429` on resend)                                |
| Sessions            | One `Session` row per login (access + refresh token); refresh rotates both |
| Password reset      | Revokes all sessions                                                       |
| Password change     | Revokes all sessions except the current one                                |

## Files

- `src/controller/auth.controller.ts` - email/password, OTP, password reset/change
- `src/controller/authsso.controller.ts` - Firebase SSO
- `src/routes/v1/auth.router.ts` - routes + Swagger
- `packages/utils/helpers/auth.helper.ts` - OTP, Firebase user linking, password history,
  `buildAuthResponse`
- `packages/utils/helpers/jwt.helper.ts` - access/refresh/password-reset tokens
- `packages/utils/helpers/session.helper.ts` - session CRUD
- `packages/utils/middlewares/auth.middleware.ts` - `authenticateToken`, `optionalAuthenticate`,
  `requireAdmin`, `requireRole`
- `packages/utils/middlewares/rate-limiter.middleware.ts` - `authRateLimiter`, `createRateLimiter`
- `packages/libs/database/validators/auth.validators.ts` - Zod schemas

## Environment

```env
ACCESS_TOKEN_SECRET=
REFRESH_TOKEN_SECRET=
JWT_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=30d
JWT_ISSUER=myapp-api
AUTH_RATE_LIMIT_MAX=10
FIREBASE_PROJECT_ID=
FIREBASE_PRIVATE_KEY=
FIREBASE_CLIENT_EMAIL=
```
