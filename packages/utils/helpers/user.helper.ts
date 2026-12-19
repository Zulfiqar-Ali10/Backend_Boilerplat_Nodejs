import { Prisma } from '@prisma/client';

// =================================
// PROFILE FIELDS
// =================================

// Own profile fields (GET /users/me)
export const myProfileSelect = {
  fullName: true,
  firstName: true,
  lastName: true,
  phone: true,
  bio: true,
  avatarUrl: true,
} satisfies Prisma.UserProfileSelect;

export type MyProfile = Prisma.UserProfileGetPayload<{
  select: typeof myProfileSelect;
}>;

// Public card for another user (lists, search results, etc.)
export const publicUserSelect = {
  id: true,
  status: true,
  isDeleted: true,
  profile: {
    select: {
      fullName: true,
      firstName: true,
      lastName: true,
      avatarUrl: true,
    },
  },
} satisfies Prisma.UserSelect;

export type PublicUser = Prisma.UserGetPayload<{
  select: typeof publicUserSelect;
}>;

/**
 * Name shown to other users, e.g. "Maya J."
 */
export function getPublicName(profile: {
  fullName: string;
  firstName: string | null;
  lastName: string | null;
}): string {
  if (profile.firstName) {
    return profile.lastName
      ? `${profile.firstName} ${profile.lastName.charAt(0).toUpperCase()}.`
      : profile.firstName;
  }
  return profile.fullName;
}

/**
 * Public card for another user; hides details of deleted/inactive accounts
 */
export function toPublicUser(user: PublicUser) {
  const isAvailable = !user.isDeleted && user.status === 'ACTIVE';
  const profile = user.profile;

  return {
    id: user.id,
    name: profile && isAvailable ? getPublicName(profile) : 'Deleted user',
    avatarUrl: isAvailable ? (profile?.avatarUrl ?? null) : null,
    isAvailable,
  };
}
