import type { User } from '@prisma/client'

export function publicUser(user: User) {
  return {
    id: user.id,
    externalId: user.externalId,

    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    bio: user.bio,
    status: user.status,
    locale: user.locale,
    attributes: user.attributes,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  }
}
