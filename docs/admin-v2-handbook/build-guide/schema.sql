-- 仅用于空白 MySQL 库，按原始迁移顺序执行。使用 Prisma 部署时改用 migrations 目录。
SET NAMES utf8mb4;

-- 202612170001_platform
CREATE TABLE `App` (
    `id` CHAR(36) NOT NULL,
    `publicId` VARCHAR(48) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `locale` VARCHAR(24) NOT NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `revision` INTEGER NOT NULL DEFAULT 1,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `App_publicId_key`(`publicId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `AppKey` (
    `id` VARCHAR(191) NOT NULL,
    `appId` CHAR(36) NOT NULL,
    `keyHash` CHAR(64) NOT NULL,
    `prefix` VARCHAR(12) NOT NULL,
    `expiresAt` DATETIME(3) NULL,
    `revokedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `AppKey_keyHash_key`(`keyHash`),
    INDEX `AppKey_appId_idx`(`appId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `AppFeature` (
    `appId` CHAR(36) NOT NULL,
    `key` VARCHAR(48) NOT NULL,
    `enabled` BOOLEAN NOT NULL,
    `config` JSON NOT NULL,

    PRIMARY KEY (`appId`, `key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `AppConfigRevision` (
    `appId` CHAR(36) NOT NULL,
    `revision` INTEGER NOT NULL,
    `snapshot` JSON NOT NULL,
    `adminId` CHAR(36) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`appId`, `revision`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `Admin` (
    `id` CHAR(36) NOT NULL,
    `email` VARCHAR(191) NOT NULL,
    `passwordHash` VARCHAR(191) NOT NULL,
    `role` ENUM('PLATFORM', 'MEMBER') NOT NULL DEFAULT 'MEMBER',
    `active` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `Admin_email_key`(`email`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `Membership` (
    `appId` CHAR(36) NOT NULL,
    `adminId` CHAR(36) NOT NULL,
    `role` VARCHAR(191) NOT NULL DEFAULT 'viewer',

    PRIMARY KEY (`adminId`, `appId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `AdminSession` (
    `hash` CHAR(64) NOT NULL,
    `adminId` CHAR(36) NOT NULL,
    `appId` CHAR(36) NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `expiresAt` DATETIME(3) NOT NULL,
    `revokedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `AdminSession_expiresAt_idx`(`expiresAt`),
    PRIMARY KEY (`hash`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `AuditLog` (
    `id` VARCHAR(191) NOT NULL,
    `adminId` CHAR(36) NOT NULL,
    `appId` CHAR(36) NULL,
    `action` VARCHAR(191) NOT NULL,
    `requestId` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `AuditLog_appId_createdAt_id_idx`(`appId`, `createdAt`, `id`),
    INDEX `AuditLog_requestId_idx`(`requestId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `AppKey` ADD CONSTRAINT `AppKey_appId_fkey` FOREIGN KEY (`appId`) REFERENCES `App`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `AppFeature` ADD CONSTRAINT `AppFeature_appId_fkey` FOREIGN KEY (`appId`) REFERENCES `App`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `AppConfigRevision` ADD CONSTRAINT `AppConfigRevision_appId_fkey` FOREIGN KEY (`appId`) REFERENCES `App`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `Membership` ADD CONSTRAINT `Membership_appId_fkey` FOREIGN KEY (`appId`) REFERENCES `App`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `Membership` ADD CONSTRAINT `Membership_adminId_fkey` FOREIGN KEY (`adminId`) REFERENCES `Admin`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `AdminSession` ADD CONSTRAINT `AdminSession_adminId_fkey` FOREIGN KEY (`adminId`) REFERENCES `Admin`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `AdminSession` ADD CONSTRAINT `AdminSession_appId_fkey` FOREIGN KEY (`appId`) REFERENCES `App`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;



-- 202612170002_console
ALTER TABLE `App` ADD COLUMN `navigation` JSON NULL;
ALTER TABLE `Membership` ADD COLUMN `modules` JSON NULL;
ALTER TABLE `AuditLog` ADD COLUMN `detail` JSON NULL;


-- 202612170003_accounts
CREATE TABLE `User` (
    `id` CHAR(36) NOT NULL,
    `appId` CHAR(36) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    `displayName` VARCHAR(80) NOT NULL,
    `bio` VARCHAR(500) NOT NULL DEFAULT '',
    `avatarId` CHAR(36) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `User_appId_status_createdAt_idx`(`appId`, `status`, `createdAt`),
    UNIQUE INDEX `User_appId_id_key`(`appId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `Identity` (
    `appId` CHAR(36) NOT NULL,
    `userId` CHAR(36) NOT NULL,
    `provider` VARCHAR(16) NOT NULL,
    `subject` VARCHAR(190) NOT NULL,
    `passwordHash` VARCHAR(191) NULL,

    UNIQUE INDEX `Identity_appId_userId_provider_key`(`appId`, `userId`, `provider`),
    PRIMARY KEY (`appId`, `provider`, `subject`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `Challenge` (
    `appId` CHAR(36) NOT NULL,
    `subject` VARCHAR(191) NOT NULL,
    `hash` VARCHAR(191) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,

    PRIMARY KEY (`appId`, `subject`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `UserSession` (
    `id` VARCHAR(191) NOT NULL,
    `appId` CHAR(36) NOT NULL,
    `userId` CHAR(36) NOT NULL,
    `accessHash` CHAR(64) NOT NULL,
    `refreshHash` CHAR(64) NOT NULL,
    `accessUntil` DATETIME(3) NOT NULL,
    `expiresAt` DATETIME(3) NOT NULL,
    `revokedAt` DATETIME(3) NULL,
    `deviceId` VARCHAR(191) NULL,

    UNIQUE INDEX `UserSession_accessHash_key`(`accessHash`),
    UNIQUE INDEX `UserSession_refreshHash_key`(`refreshHash`),
    INDEX `UserSession_appId_userId_idx`(`appId`, `userId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `LoginLog` (
    `id` VARCHAR(191) NOT NULL,
    `appId` CHAR(36) NOT NULL,
    `userId` CHAR(36) NOT NULL,
    `provider` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `LoginLog_appId_createdAt_idx`(`appId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `SignupConfig` (
    `appId` CHAR(36) NOT NULL,
    `revision` INTEGER NOT NULL,
    `registration` BOOLEAN NOT NULL,
    `email` BOOLEAN NOT NULL,
    `steps` JSON NOT NULL,
    `tags` JSON NOT NULL,
    `minInterests` INTEGER NOT NULL,

    PRIMARY KEY (`appId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `SignupProfile` (
    `appId` CHAR(36) NOT NULL,
    `userId` CHAR(36) NOT NULL,
    `revision` INTEGER NOT NULL,
    `draft` JSON NOT NULL,
    `completedAt` DATETIME(3) NULL,

    PRIMARY KEY (`appId`, `userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `LegalDocument` (
    `appId` CHAR(36) NOT NULL,
    `locale` VARCHAR(24) NOT NULL,
    `revision` INTEGER NOT NULL,
    `userAgreement` LONGTEXT NOT NULL,
    `privacyPolicy` LONGTEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`appId`, `locale`, `revision`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `Acceptance` (
    `appId` CHAR(36) NOT NULL,
    `userId` CHAR(36) NOT NULL,
    `locale` VARCHAR(24) NOT NULL,
    `revision` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`appId`, `userId`, `locale`, `revision`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `MediaBlob` (
    `appId` CHAR(36) NOT NULL,
    `hash` CHAR(64) NOT NULL,
    `data` LONGBLOB NOT NULL,

    PRIMARY KEY (`appId`, `hash`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `Media` (
    `id` CHAR(36) NOT NULL,
    `appId` CHAR(36) NOT NULL,
    `ownerId` CHAR(36) NULL,
    `shared` BOOLEAN NOT NULL DEFAULT false,
    `hash` CHAR(64) NOT NULL,
    `mime` VARCHAR(191) NOT NULL,
    `size` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Media_appId_createdAt_idx`(`appId`, `createdAt`),
    UNIQUE INDEX `Media_appId_id_key`(`appId`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `Ticket` (
    `id` VARCHAR(191) NOT NULL,
    `appId` CHAR(36) NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `reporterId` VARCHAR(191) NULL,
    `targetType` VARCHAR(191) NULL,
    `targetId` VARCHAR(191) NULL,
    `reason` VARCHAR(191) NOT NULL,
    `detail` TEXT NOT NULL,
    `contact` VARCHAR(191) NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'pending',
    `result` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Ticket_appId_kind_createdAt_idx`(`appId`, `kind`, `createdAt`),
    INDEX `Ticket_appId_reporterId_idx`(`appId`, `reporterId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `User` ADD CONSTRAINT `User_appId_fkey` FOREIGN KEY (`appId`) REFERENCES `App`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `User` ADD CONSTRAINT `User_appId_avatarId_fkey` FOREIGN KEY (`appId`, `avatarId`) REFERENCES `Media`(`appId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `Identity` ADD CONSTRAINT `Identity_appId_userId_fkey` FOREIGN KEY (`appId`, `userId`) REFERENCES `User`(`appId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `Challenge` ADD CONSTRAINT `Challenge_appId_fkey` FOREIGN KEY (`appId`) REFERENCES `App`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `UserSession` ADD CONSTRAINT `UserSession_appId_userId_fkey` FOREIGN KEY (`appId`, `userId`) REFERENCES `User`(`appId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `LoginLog` ADD CONSTRAINT `LoginLog_appId_userId_fkey` FOREIGN KEY (`appId`, `userId`) REFERENCES `User`(`appId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `SignupConfig` ADD CONSTRAINT `SignupConfig_appId_fkey` FOREIGN KEY (`appId`) REFERENCES `App`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `SignupProfile` ADD CONSTRAINT `SignupProfile_appId_userId_fkey` FOREIGN KEY (`appId`, `userId`) REFERENCES `User`(`appId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `LegalDocument` ADD CONSTRAINT `LegalDocument_appId_fkey` FOREIGN KEY (`appId`) REFERENCES `App`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `Acceptance` ADD CONSTRAINT `Acceptance_appId_userId_fkey` FOREIGN KEY (`appId`, `userId`) REFERENCES `User`(`appId`, `id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `MediaBlob` ADD CONSTRAINT `MediaBlob_appId_fkey` FOREIGN KEY (`appId`) REFERENCES `App`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `Media` ADD CONSTRAINT `Media_appId_ownerId_fkey` FOREIGN KEY (`appId`, `ownerId`) REFERENCES `User`(`appId`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `Media` ADD CONSTRAINT `Media_appId_hash_fkey` FOREIGN KEY (`appId`, `hash`) REFERENCES `MediaBlob`(`appId`, `hash`) ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE `Ticket` ADD CONSTRAINT `Ticket_appId_fkey` FOREIGN KEY (`appId`) REFERENCES `App`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;



-- 202612170004_business
ALTER TABLE `User` ADD COLUMN `attributes` JSON NOT NULL,
    ADD COLUMN `avatar_url` VARCHAR(1000) NULL,
    ADD COLUMN `birthDate` DATETIME(3) NULL,
    ADD COLUMN `deleted_at` DATETIME(3) NULL,
    ADD COLUMN `externalId` VARCHAR(191) NULL,
    ADD COLUMN `game_scores` JSON NULL,
    ADD COLUMN `gender` VARCHAR(191) NULL,
    ADD COLUMN `inviteCode` VARCHAR(32) NULL,
    ADD COLUMN `locale` VARCHAR(191) NULL,
    ADD COLUMN `sortOrder` INTEGER NULL;

ALTER TABLE `Media` ADD COLUMN `attributes` JSON NOT NULL,
    ADD COLUMN `category` VARCHAR(191) NOT NULL DEFAULT 'image',
    ADD COLUMN `deletedAt` DATETIME(3) NULL,
    ADD COLUMN `durationMs` INTEGER NULL,
    ADD COLUMN `height` INTEGER NULL,
    ADD COLUMN `publicUrl` VARCHAR(1000) NOT NULL DEFAULT '',
    ADD COLUMN `status` VARCHAR(191) NOT NULL DEFAULT 'active',
    ADD COLUMN `width` INTEGER NULL;

CREATE TABLE `app_settings` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `key` VARCHAR(128) NOT NULL,
    `value` JSON NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `app_settings_app_id_key_key`(`app_id`, `key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `resource_schemas` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `resource_group` VARCHAR(64) NOT NULL,
    `kind` VARCHAR(64) NOT NULL,
    `version` INTEGER NOT NULL DEFAULT 1,
    `schema` JSON NOT NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `resource_schemas_app_id_resource_group_kind_active_idx`(`app_id`, `resource_group`, `kind`, `active`),
    UNIQUE INDEX `resource_schemas_app_id_resource_group_kind_version_key`(`app_id`, `resource_group`, `kind`, `version`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `user_follows` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `follower_id` CHAR(36) NOT NULL,
    `following_id` CHAR(36) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `user_follows_app_id_following_id_idx`(`app_id`, `following_id`),
    UNIQUE INDEX `user_follows_app_id_follower_id_following_id_key`(`app_id`, `follower_id`, `following_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `user_blocks` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `blocker_id` CHAR(36) NOT NULL,
    `blocked_id` CHAR(36) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `user_blocks_app_id_blocked_id_idx`(`app_id`, `blocked_id`),
    UNIQUE INDEX `user_blocks_app_id_blocker_id_blocked_id_key`(`app_id`, `blocker_id`, `blocked_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `notifications` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `type` VARCHAR(64) NOT NULL,
    `title` VARCHAR(255) NOT NULL,
    `body` TEXT NOT NULL,
    `target_type` VARCHAR(64) NULL,
    `target_id` VARCHAR(191) NULL,
    `data` JSON NOT NULL,
    `read_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `notifications_app_id_user_id_read_at_created_at_idx`(`app_id`, `user_id`, `read_at`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `discover_items` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `external_id` VARCHAR(191) NULL,
    `owner_id` CHAR(36) NULL,
    `kind` VARCHAR(64) NOT NULL,
    `section` VARCHAR(64) NULL,
    `title` VARCHAR(255) NOT NULL,
    `subtitle` VARCHAR(500) NULL,
    `description` LONGTEXT NULL,
    `cover_url` VARCHAR(1000) NULL,
    `location_name` VARCHAR(255) NULL,
    `location_address` VARCHAR(500) NULL,
    `latitude` DECIMAL(10, 7) NULL,
    `longitude` DECIMAL(10, 7) NULL,
    `start_at` DATETIME(3) NULL,
    `end_at` DATETIME(3) NULL,
    `schedule_label` VARCHAR(255) NULL,
    `rating` DECIMAL(3, 2) NULL,
    `review_count` INTEGER NOT NULL DEFAULT 0,
    `like_count` INTEGER NOT NULL DEFAULT 0,
    `favorite_count` INTEGER NOT NULL DEFAULT 0,
    `comment_count` INTEGER NOT NULL DEFAULT 0,
    `is_paid` BOOLEAN NOT NULL DEFAULT false,
    `price` DECIMAL(18, 2) NULL,
    `currency` VARCHAR(8) NULL,
    `tags` JSON NOT NULL,
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `status` VARCHAR(32) NOT NULL DEFAULT 'published',
    `schema_version` INTEGER NOT NULL DEFAULT 1,
    `attributes` JSON NOT NULL,
    `published_at` DATETIME(3) NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `discover_items_app_id_kind_section_status_deleted_at_idx`(`app_id`, `kind`, `section`, `status`, `deleted_at`),
    INDEX `discover_items_app_id_sort_order_idx`(`app_id`, `sort_order`),
    UNIQUE INDEX `discover_items_app_id_external_id_key`(`app_id`, `external_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `discover_media` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `discover_item_id` CHAR(36) NOT NULL,
    `media_id` CHAR(36) NOT NULL,
    `role` VARCHAR(32) NOT NULL DEFAULT 'gallery',
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `discover_media_app_id_discover_item_id_sort_order_idx`(`app_id`, `discover_item_id`, `sort_order`),
    UNIQUE INDEX `discover_media_app_id_discover_item_id_media_id_role_key`(`app_id`, `discover_item_id`, `media_id`, `role`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `discover_favorites` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `discover_item_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `discover_favorites_app_id_user_id_idx`(`app_id`, `user_id`),
    UNIQUE INDEX `discover_favorites_app_id_discover_item_id_user_id_key`(`app_id`, `discover_item_id`, `user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `discover_likes` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `discover_item_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `discover_likes_app_id_user_id_idx`(`app_id`, `user_id`),
    UNIQUE INDEX `discover_likes_app_id_discover_item_id_user_id_key`(`app_id`, `discover_item_id`, `user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `discover_participants` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `discover_item_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'joined',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `discover_participants_app_id_user_id_status_idx`(`app_id`, `user_id`, `status`),
    UNIQUE INDEX `discover_participants_app_id_discover_item_id_user_id_key`(`app_id`, `discover_item_id`, `user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `contents` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `external_id` VARCHAR(191) NULL,
    `author_id` CHAR(36) NOT NULL,
    `kind` VARCHAR(64) NOT NULL,
    `title` VARCHAR(255) NULL,
    `summary` VARCHAR(1000) NULL,
    `body` LONGTEXT NULL,
    `body_json` JSON NULL,
    `cover_url` VARCHAR(1000) NULL,
    `location_name` VARCHAR(255) NULL,
    `visibility` VARCHAR(32) NOT NULL DEFAULT 'public',
    `status` VARCHAR(32) NOT NULL DEFAULT 'published',
    `is_paid` BOOLEAN NOT NULL DEFAULT false,
    `price` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `currency` VARCHAR(8) NOT NULL DEFAULT 'COIN',
    `tags` JSON NOT NULL,
    `like_count` INTEGER NOT NULL DEFAULT 0,
    `comment_count` INTEGER NOT NULL DEFAULT 0,
    `view_count` INTEGER NOT NULL DEFAULT 0,
    `bookmark_count` INTEGER NOT NULL DEFAULT 0,
    `vote_count` INTEGER NOT NULL DEFAULT 0,
    `content_type` VARCHAR(64) NULL,
    `schema_version` INTEGER NOT NULL DEFAULT 1,
    `attributes` JSON NOT NULL,
    `published_at` DATETIME(3) NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `contents_app_id_kind_status_deleted_at_published_at_idx`(`app_id`, `kind`, `status`, `deleted_at`, `published_at`),
    INDEX `contents_app_id_author_id_deleted_at_idx`(`app_id`, `author_id`, `deleted_at`),
    UNIQUE INDEX `contents_app_id_external_id_key`(`app_id`, `external_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `content_media` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `content_id` CHAR(36) NOT NULL,
    `media_id` CHAR(36) NOT NULL,
    `role` VARCHAR(32) NOT NULL DEFAULT 'gallery',
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `content_media_app_id_content_id_sort_order_idx`(`app_id`, `content_id`, `sort_order`),
    UNIQUE INDEX `content_media_app_id_content_id_media_id_role_key`(`app_id`, `content_id`, `media_id`, `role`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `comments` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `external_id` VARCHAR(191) NULL,
    `content_id` CHAR(36) NULL,
    `discover_item_id` CHAR(36) NULL,
    `author_id` CHAR(36) NOT NULL,
    `parent_id` CHAR(36) NULL,
    `body` TEXT NOT NULL,
    `like_count` INTEGER NOT NULL DEFAULT 0,
    `attributes` JSON NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `comments_app_id_content_id_deleted_at_created_at_idx`(`app_id`, `content_id`, `deleted_at`, `created_at`),
    INDEX `comments_app_id_discover_item_id_deleted_at_created_at_idx`(`app_id`, `discover_item_id`, `deleted_at`, `created_at`),
    UNIQUE INDEX `comments_app_id_external_id_key`(`app_id`, `external_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `content_reactions` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `content_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `type` VARCHAR(32) NOT NULL DEFAULT 'like',
    `attributes` JSON NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `content_reactions_app_id_user_id_type_idx`(`app_id`, `user_id`, `type`),
    UNIQUE INDEX `content_reactions_app_id_content_id_user_id_type_key`(`app_id`, `content_id`, `user_id`, `type`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `content_bookmarks` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `content_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `content_bookmarks_app_id_user_id_idx`(`app_id`, `user_id`),
    UNIQUE INDEX `content_bookmarks_app_id_content_id_user_id_key`(`app_id`, `content_id`, `user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `content_unlocks` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `content_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `amount` DECIMAL(18, 2) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `content_unlocks_app_id_user_id_idx`(`app_id`, `user_id`),
    UNIQUE INDEX `content_unlocks_app_id_content_id_user_id_key`(`app_id`, `content_id`, `user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `user_records` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `external_id` VARCHAR(191) NULL,
    `user_id` CHAR(36) NOT NULL,
    `record_type` VARCHAR(64) NOT NULL,
    `title` VARCHAR(255) NULL,
    `summary` TEXT NULL,
    `visibility` VARCHAR(32) NOT NULL DEFAULT 'private',
    `occurred_at` DATETIME(3) NULL,
    `schema_version` INTEGER NOT NULL DEFAULT 1,
    `payload` JSON NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `user_records_app_id_user_id_record_type_deleted_at_idx`(`app_id`, `user_id`, `record_type`, `deleted_at`),
    UNIQUE INDEX `user_records_app_id_external_id_key`(`app_id`, `external_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `budgets` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `name` VARCHAR(128) NOT NULL DEFAULT 'Default',
    `amount` DECIMAL(18, 2) NOT NULL,
    `currency` VARCHAR(8) NOT NULL,
    `start_at` DATETIME(3) NULL,
    `end_at` DATETIME(3) NULL,
    `attributes` JSON NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `budgets_app_id_user_id_deleted_at_idx`(`app_id`, `user_id`, `deleted_at`),
    UNIQUE INDEX `budgets_app_id_user_id_name_key`(`app_id`, `user_id`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `expenses` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `budget_id` CHAR(36) NULL,
    `category` VARCHAR(64) NOT NULL,
    `amount` DECIMAL(18, 2) NOT NULL,
    `currency` VARCHAR(8) NOT NULL,
    `converted_amount` DECIMAL(18, 2) NULL,
    `converted_currency` VARCHAR(8) NULL,
    `exchange_rate` DECIMAL(18, 6) NULL,
    `location_name` VARCHAR(255) NULL,
    `note` TEXT NULL,
    `receipt_media_id` CHAR(36) NULL,
    `occurred_at` DATETIME(3) NOT NULL,
    `attributes` JSON NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `expenses_app_id_user_id_category_occurred_at_deleted_at_idx`(`app_id`, `user_id`, `category`, `occurred_at`, `deleted_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `rooms` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `external_id` VARCHAR(191) NULL,
    `host_id` CHAR(36) NOT NULL,
    `active_host_key` CHAR(36) NULL,
    `discover_item_id` CHAR(36) NULL,
    `name` VARCHAR(255) NOT NULL,
    `topic` VARCHAR(128) NULL,
    `tags` JSON NULL,
    `description` TEXT NULL,
    `cover_url` VARCHAR(1000) NULL,
    `audio_media_id` CHAR(36) NULL,
    `audio_url` VARCHAR(1000) NULL,
    `is_paid` BOOLEAN NOT NULL DEFAULT false,
    `price` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `currency` VARCHAR(8) NOT NULL DEFAULT 'COIN',
    `scheduled_at` DATETIME(3) NULL,
    `sort_order` INTEGER NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'active',
    `settings` JSON NOT NULL,
    `ended_at` DATETIME(3) NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `rooms_active_host_key_key`(`active_host_key`),
    INDEX `rooms_app_id_status_deleted_at_idx`(`app_id`, `status`, `deleted_at`),
    INDEX `rooms_app_id_scheduled_at_status_deleted_at_idx`(`app_id`, `scheduled_at`, `status`, `deleted_at`),
    INDEX `rooms_app_id_discover_item_id_status_deleted_at_idx`(`app_id`, `discover_item_id`, `status`, `deleted_at`),
    INDEX `rooms_app_id_audio_media_id_idx`(`app_id`, `audio_media_id`),
    INDEX `rooms_app_id_sort_order_status_deleted_at_idx`(`app_id`, `sort_order`, `status`, `deleted_at`),
    UNIQUE INDEX `rooms_app_id_external_id_key`(`app_id`, `external_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `room_members` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `room_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `active_user_key` CHAR(36) NULL,
    `role` VARCHAR(32) NOT NULL DEFAULT 'listener',
    `muted` BOOLEAN NOT NULL DEFAULT false,
    `hand_raised_at` DATETIME(3) NULL,
    `joined_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `left_at` DATETIME(3) NULL,

    UNIQUE INDEX `room_members_active_user_key_key`(`active_user_key`),
    INDEX `room_members_app_id_user_id_left_at_idx`(`app_id`, `user_id`, `left_at`),
    INDEX `room_members_app_id_room_id_hand_raised_at_left_at_idx`(`app_id`, `room_id`, `hand_raised_at`, `left_at`),
    UNIQUE INDEX `room_members_app_id_room_id_user_id_key`(`app_id`, `room_id`, `user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `room_invitations` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `room_id` CHAR(36) NOT NULL,
    `inviter_id` CHAR(36) NOT NULL,
    `invitee_id` CHAR(36) NOT NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'pending',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `accepted_at` DATETIME(3) NULL,
    `expires_at` DATETIME(3) NULL,

    INDEX `room_invitations_app_id_room_id_invitee_id_status_idx`(`app_id`, `room_id`, `invitee_id`, `status`),
    INDEX `room_invitations_app_id_invitee_id_status_idx`(`app_id`, `invitee_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `room_reservations` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `room_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'reserved',
    `reserved_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `cancelled_at` DATETIME(3) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `room_reservations_app_id_user_id_status_reserved_at_idx`(`app_id`, `user_id`, `status`, `reserved_at`),
    INDEX `room_reservations_app_id_room_id_status_idx`(`app_id`, `room_id`, `status`),
    UNIQUE INDEX `room_reservations_app_id_room_id_user_id_key`(`app_id`, `room_id`, `user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `room_access_passes` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `room_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `source` VARCHAR(32) NOT NULL,
    `amount_paid` DECIMAL(18, 2) NOT NULL,
    `currency` VARCHAR(8) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `room_access_passes_app_id_user_id_created_at_idx`(`app_id`, `user_id`, `created_at`),
    UNIQUE INDEX `room_access_passes_app_id_room_id_user_id_key`(`app_id`, `room_id`, `user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `room_messages` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `external_id` VARCHAR(191) NULL,
    `room_id` CHAR(36) NOT NULL,
    `sender_id` CHAR(36) NOT NULL,
    `body` TEXT NOT NULL,
    `sent_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `attributes` JSON NOT NULL,
    `deleted_at` DATETIME(3) NULL,

    INDEX `room_messages_app_id_room_id_sent_at_deleted_at_idx`(`app_id`, `room_id`, `sent_at`, `deleted_at`),
    UNIQUE INDEX `room_messages_app_id_external_id_key`(`app_id`, `external_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `conversations` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `external_id` VARCHAR(191) NULL,
    `type` VARCHAR(32) NOT NULL DEFAULT 'direct',
    `title` VARCHAR(255) NULL,
    `last_message_at` DATETIME(3) NULL,
    `attributes` JSON NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `conversations_app_id_last_message_at_deleted_at_idx`(`app_id`, `last_message_at`, `deleted_at`),
    UNIQUE INDEX `conversations_app_id_external_id_key`(`app_id`, `external_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `conversation_members` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `conversation_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `last_read_at` DATETIME(3) NULL,
    `joined_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `conversation_members_app_id_user_id_idx`(`app_id`, `user_id`),
    UNIQUE INDEX `conversation_members_app_id_conversation_id_user_id_key`(`app_id`, `conversation_id`, `user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `direct_messages` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `external_id` VARCHAR(191) NULL,
    `conversation_id` CHAR(36) NOT NULL,
    `sender_id` CHAR(36) NOT NULL,
    `body` TEXT NOT NULL,
    `sent_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `attributes` JSON NOT NULL,
    `deleted_at` DATETIME(3) NULL,

    INDEX `direct_messages_app_id_conversation_id_sent_at_deleted_at_idx`(`app_id`, `conversation_id`, `sent_at`, `deleted_at`),
    UNIQUE INDEX `direct_messages_app_id_external_id_key`(`app_id`, `external_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `wallets` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `currency` VARCHAR(8) NOT NULL DEFAULT 'COIN',
    `balance` DECIMAL(18, 2) NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `wallets_app_id_user_id_currency_key`(`app_id`, `user_id`, `currency`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `wallet_transactions` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `type` VARCHAR(32) NOT NULL,
    `amount` DECIMAL(18, 2) NOT NULL,
    `balance_after` DECIMAL(18, 2) NOT NULL,
    `currency` VARCHAR(8) NOT NULL,
    `reference_type` VARCHAR(64) NULL,
    `reference_id` VARCHAR(191) NULL,
    `note` VARCHAR(500) NULL,
    `metadata` JSON NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `wallet_transactions_app_id_user_id_created_at_idx`(`app_id`, `user_id`, `created_at`),
    INDEX `wallet_transactions_app_id_reference_type_reference_id_idx`(`app_id`, `reference_type`, `reference_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `daily_reward_claims` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `reward_date` DATE NOT NULL,
    `reward_amount` DECIMAL(18, 2) NOT NULL,
    `currency` VARCHAR(8) NOT NULL,
    `streak` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `daily_reward_claims_app_id_user_id_created_at_idx`(`app_id`, `user_id`, `created_at`),
    UNIQUE INDEX `daily_reward_claims_app_id_user_id_reward_date_key`(`app_id`, `user_id`, `reward_date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `user_referrals` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `inviter_id` CHAR(36) NOT NULL,
    `invitee_id` CHAR(36) NOT NULL,
    `invite_code` VARCHAR(32) NOT NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'rewarded',
    `reward` DECIMAL(18, 2) NOT NULL,
    `currency` VARCHAR(8) NOT NULL,
    `rewarded_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `user_referrals_app_id_inviter_id_status_created_at_idx`(`app_id`, `inviter_id`, `status`, `created_at`),
    INDEX `user_referrals_app_id_invite_code_idx`(`app_id`, `invite_code`),
    UNIQUE INDEX `user_referrals_app_id_invitee_id_key`(`app_id`, `invitee_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `store_products` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `product_id` VARCHAR(191) NOT NULL,
    `name` VARCHAR(128) NOT NULL,
    `price` DECIMAL(18, 2) NOT NULL,
    `price_currency` VARCHAR(8) NOT NULL,
    `grant_amount` DECIMAL(18, 2) NOT NULL,
    `grant_currency` VARCHAR(8) NOT NULL,
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `attributes` JSON NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `store_products_app_id_active_sort_order_idx`(`app_id`, `active`, `sort_order`),
    UNIQUE INDEX `store_products_app_id_product_id_key`(`app_id`, `product_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `purchase_transactions` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `transaction_id` VARCHAR(191) NOT NULL,
    `product_id` VARCHAR(191) NOT NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'completed',
    `receipt` LONGTEXT NULL,
    `amount_granted` DECIMAL(18, 2) NOT NULL,
    `metadata` JSON NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `purchase_transactions_app_id_user_id_created_at_idx`(`app_id`, `user_id`, `created_at`),
    UNIQUE INDEX `purchase_transactions_app_id_transaction_id_key`(`app_id`, `transaction_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `catalog_products` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `code` VARCHAR(128) NOT NULL,
    `type` VARCHAR(64) NOT NULL,
    `name` VARCHAR(128) NOT NULL,
    `image_url` VARCHAR(1000) NOT NULL,
    `price` DECIMAL(18, 2) NOT NULL,
    `currency` VARCHAR(8) NOT NULL DEFAULT 'COIN',
    `duration_seconds` INTEGER NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `attributes` JSON NOT NULL,
    `deleted_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `catalog_products_app_id_type_active_deleted_at_sort_order_idx`(`app_id`, `type`, `active`, `deleted_at`, `sort_order`),
    UNIQUE INDEX `catalog_products_app_id_code_key`(`app_id`, `code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `shop_orders` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `product_id` CHAR(36) NOT NULL,
    `request_id` VARCHAR(64) NOT NULL,
    `product_name` VARCHAR(128) NOT NULL,
    `product_type` VARCHAR(64) NOT NULL,
    `image_url` VARCHAR(1000) NOT NULL,
    `amount` DECIMAL(18, 2) NOT NULL,
    `currency` VARCHAR(8) NOT NULL,
    `duration_seconds` INTEGER NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `shop_orders_app_id_user_id_created_at_idx`(`app_id`, `user_id`, `created_at`),
    UNIQUE INDEX `shop_orders_app_id_user_id_request_id_key`(`app_id`, `user_id`, `request_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `inventory_items` (
    `attributes` JSON NULL,
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `product_id` CHAR(36) NOT NULL,
    `order_id` CHAR(36) NULL,
    `type` VARCHAR(64) NOT NULL,
    `name` VARCHAR(128) NOT NULL,
    `image_url` VARCHAR(1000) NOT NULL,
    `acquired_at` DATETIME(3) NOT NULL,
    `expires_at` DATETIME(3) NULL,

    INDEX `inventory_items_app_id_user_id_type_expires_at_idx`(`app_id`, `user_id`, `type`, `expires_at`),
    UNIQUE INDEX `inventory_items_app_id_user_id_product_id_key`(`app_id`, `user_id`, `product_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `user_equipment` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `slot` VARCHAR(64) NOT NULL,
    `inventory_item_id` CHAR(36) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `user_equipment_app_id_user_id_slot_key`(`app_id`, `user_id`, `slot`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `leaderboards` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `leaderboard_key` VARCHAR(64) NOT NULL,
    `name` VARCHAR(128) NOT NULL,
    `source` VARCHAR(16) NOT NULL,
    `currency` VARCHAR(8) NULL,
    `sort_order` INTEGER NOT NULL DEFAULT 0,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `leaderboards_app_id_active_sort_order_idx`(`app_id`, `active`, `sort_order`),
    UNIQUE INDEX `leaderboards_app_id_leaderboard_key_key`(`app_id`, `leaderboard_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `pool_matches` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `request_id` CHAR(36) NOT NULL,
    `room_id` CHAR(36) NOT NULL,
    `reporter_id` CHAR(36) NOT NULL,
    `host_id` CHAR(36) NOT NULL,
    `challenger_id` CHAR(36) NOT NULL,
    `mode` VARCHAR(16) NOT NULL,
    `winner_id` CHAR(36) NULL,
    `points` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `settled_at` DATETIME(3) NULL,

    INDEX `pool_matches_app_id_room_id_created_at_idx`(`app_id`, `room_id`, `created_at`),
    UNIQUE INDEX `pool_matches_app_id_request_id_key`(`app_id`, `request_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `user_interactions` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `owner_id` CHAR(36) NOT NULL,
    `target_id` CHAR(36) NOT NULL,
    `kind` VARCHAR(32) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `user_interactions_app_id_target_id_kind_created_at_idx`(`app_id`, `target_id`, `kind`, `created_at`),
    INDEX `user_interactions_app_id_owner_id_kind_created_at_idx`(`app_id`, `owner_id`, `kind`, `created_at`),
    UNIQUE INDEX `user_interactions_app_id_owner_id_target_id_kind_key`(`app_id`, `owner_id`, `target_id`, `kind`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `connection_requests` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `sender_id` CHAR(36) NOT NULL,
    `recipient_id` CHAR(36) NOT NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'pending',
    `pending_key` VARCHAR(80) NULL,
    `message` VARCHAR(500) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `connection_requests_app_id_recipient_id_status_created_at_idx`(`app_id`, `recipient_id`, `status`, `created_at`),
    INDEX `connection_requests_app_id_sender_id_status_created_at_idx`(`app_id`, `sender_id`, `status`, `created_at`),
    UNIQUE INDEX `connection_requests_app_id_pending_key_key`(`app_id`, `pending_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `conversation_states` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `conversation_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `hidden_at` DATETIME(3) NULL,
    `cleared_at` DATETIME(3) NULL,
    `cleared_message_id` CHAR(36) NULL,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `conversation_states_app_id_user_id_hidden_at_idx`(`app_id`, `user_id`, `hidden_at`),
    UNIQUE INDEX `conversation_states_app_id_conversation_id_user_id_key`(`app_id`, `conversation_id`, `user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `direct_gift_deliveries` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `order_id` CHAR(36) NOT NULL,
    `conversation_id` CHAR(36) NOT NULL,
    `recipient_id` CHAR(36) NOT NULL,
    `message_id` CHAR(36) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `direct_gift_deliveries_order_id_key`(`order_id`),
    UNIQUE INDEX `direct_gift_deliveries_message_id_key`(`message_id`),
    INDEX `direct_gift_deliveries_app_id_recipient_id_created_at_idx`(`app_id`, `recipient_id`, `created_at`),
    INDEX `direct_gift_deliveries_app_id_conversation_id_created_at_idx`(`app_id`, `conversation_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `drift_bottles` (
    `conversation_id` CHAR(36) NULL,
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `request_id` VARCHAR(64) NOT NULL,
    `body` TEXT NOT NULL,
    `picker_id` CHAR(36) NULL,
    `picked_at` DATETIME(3) NULL,
    `owner_read_at` DATETIME(3) NULL,
    `picker_read_at` DATETIME(3) NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'floating',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `drift_bottles_conversation_id_key`(`conversation_id`),
    INDEX `drift_bottles_app_id_status_picker_id_created_at_idx`(`app_id`, `status`, `picker_id`, `created_at`),
    INDEX `drift_bottles_app_id_picker_id_idx`(`app_id`, `picker_id`),
    UNIQUE INDEX `drift_bottles_app_id_user_id_request_id_key`(`app_id`, `user_id`, `request_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `drift_bottle_replies` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `bottle_id` CHAR(36) NOT NULL,
    `request_id` VARCHAR(64) NOT NULL,
    `type` VARCHAR(16) NOT NULL,
    `body` TEXT NOT NULL,
    `media_id` CHAR(36) NULL,
    `media_url` VARCHAR(1000) NULL,
    `duration` DOUBLE NULL,
    `language` VARCHAR(32) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `drift_bottle_replies_app_id_bottle_id_created_at_idx`(`app_id`, `bottle_id`, `created_at`),
    UNIQUE INDEX `drift_bottle_replies_app_id_user_id_request_id_key`(`app_id`, `user_id`, `request_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `drift_bottle_usage` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `day` VARCHAR(10) NOT NULL,
    `thrown` INTEGER NOT NULL DEFAULT 0,
    `picked` INTEGER NOT NULL DEFAULT 0,

    UNIQUE INDEX `drift_bottle_usage_app_id_user_id_day_key`(`app_id`, `user_id`, `day`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `drift_bottle_catches` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `bottle_id` CHAR(36) NOT NULL,
    `request_id` VARCHAR(64) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `drift_bottle_catches_app_id_user_id_request_id_key`(`app_id`, `user_id`, `request_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `video_presence` (
    `user_id` CHAR(36) NOT NULL,
    `session_id` CHAR(36) NOT NULL,
    `seen_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`user_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `video_calls` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `request_id` CHAR(36) NOT NULL,
    `caller_id` CHAR(36) NOT NULL,
    `callee_id` CHAR(36) NOT NULL,
    `caller_session` CHAR(36) NOT NULL,
    `callee_session` CHAR(36) NOT NULL,
    `status` VARCHAR(20) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `accepted_at` DATETIME(3) NULL,
    `ended_at` DATETIME(3) NULL,
    `caller_seen_at` DATETIME(3) NOT NULL,
    `callee_seen_at` DATETIME(3) NOT NULL,

    INDEX `video_calls_caller_id_ended_at_idx`(`caller_id`, `ended_at`),
    INDEX `video_calls_callee_id_ended_at_idx`(`callee_id`, `ended_at`),
    UNIQUE INDEX `video_calls_caller_id_request_id_key`(`caller_id`, `request_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `user_places` (
    `list_id` CHAR(36) NULL,
    `app_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `place_id` CHAR(36) NOT NULL,
    `saved` BOOLEAN NOT NULL DEFAULT false,
    `visited` BOOLEAN NOT NULL DEFAULT false,
    `rating` VARCHAR(16) NULL,
    `is_public` BOOLEAN NOT NULL DEFAULT false,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `user_places_app_id_place_id_is_public_updated_at_idx`(`app_id`, `place_id`, `is_public`, `updated_at`),
    INDEX `user_places_app_id_user_id_updated_at_idx`(`app_id`, `user_id`, `updated_at`),
    PRIMARY KEY (`app_id`, `user_id`, `place_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `place_notes` (
    `list_id` CHAR(36) NULL,
    `content_id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `place_id` CHAR(36) NOT NULL,
    `visit_status` VARCHAR(16) NOT NULL,
    `rating` VARCHAR(16) NULL,

    INDEX `place_notes_app_id_place_id_visit_status_idx`(`app_id`, `place_id`, `visit_status`),
    PRIMARY KEY (`content_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `place_lists` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `owner_id` CHAR(36) NOT NULL,
    `title` VARCHAR(100) NOT NULL,
    `description` VARCHAR(500) NOT NULL DEFAULT '',
    `visibility` VARCHAR(16) NOT NULL DEFAULT 'private',
    `status` VARCHAR(16) NOT NULL DEFAULT 'published',
    `cover_id` CHAR(36) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `place_lists_app_id_owner_id_updated_at_idx`(`app_id`, `owner_id`, `updated_at`),
    INDEX `place_lists_app_id_status_visibility_updated_at_idx`(`app_id`, `status`, `visibility`, `updated_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `place_list_items` (
    `list_id` CHAR(36) NOT NULL,
    `place_id` CHAR(36) NOT NULL,
    `position` INTEGER NOT NULL,

    PRIMARY KEY (`list_id`, `place_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `place_list_members` (
    `list_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `accepted` BOOLEAN NOT NULL DEFAULT false,

    PRIMARY KEY (`list_id`, `user_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `business_fees` (
    `app_id` CHAR(36) NOT NULL,
    `business_type` VARCHAR(64) NOT NULL,
    `name` VARCHAR(64) NOT NULL,
    `description` VARCHAR(255) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    `price` INTEGER NOT NULL,
    `free_limit` INTEGER NOT NULL DEFAULT 0,
    `period` VARCHAR(16) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`app_id`, `business_type`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `business_usages` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `business_type` VARCHAR(64) NOT NULL,
    `request_id` VARCHAR(128) NOT NULL,
    `success_key` CHAR(64) NULL,
    `digest` CHAR(64) NOT NULL,
    `result_id` CHAR(36) NULL,
    `transaction_id` CHAR(36) NULL,
    `outcome` VARCHAR(32) NOT NULL,
    `price` INTEGER NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `business_usages_success_key_key`(`success_key`),
    INDEX `business_usages_app_id_user_id_business_type_outcome_created_idx`(`app_id`, `user_id`, `business_type`, `outcome`, `created_at`),
    INDEX `business_usages_app_id_created_at_idx`(`app_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `chat_groups` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `name` VARCHAR(60) NOT NULL,
    `color` CHAR(7) NOT NULL,
    `avatar_id` CHAR(36) NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'active',
    `last_seq` INTEGER NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `chat_groups_app_id_status_updated_at_idx`(`app_id`, `status`, `updated_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `chat_group_members` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `group_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `joined_seq` INTEGER NOT NULL,
    `read_seq` INTEGER NOT NULL,
    `joined_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `chat_group_members_user_id_group_id_idx`(`user_id`, `group_id`),
    UNIQUE INDEX `chat_group_members_group_id_user_id_key`(`group_id`, `user_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `chat_group_messages` (
    `id` CHAR(36) NOT NULL,
    `group_id` CHAR(36) NOT NULL,
    `sender_id` CHAR(36) NOT NULL,
    `seq` INTEGER NOT NULL,
    `external_id` VARCHAR(128) NOT NULL,
    `digest` CHAR(64) NOT NULL,
    `kind` VARCHAR(16) NOT NULL,
    `text` TEXT NULL,
    `media_id` CHAR(36) NULL,
    `target_id` CHAR(36) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `chat_group_messages_group_id_seq_key`(`group_id`, `seq`),
    UNIQUE INDEX `chat_group_messages_group_id_sender_id_external_id_key`(`group_id`, `sender_id`, `external_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `push_configs` (
    `app_id` CHAR(36) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT false,
    `transport` VARCHAR(12) NOT NULL,
    `bundle_id` VARCHAR(191) NOT NULL,
    `team_id` VARCHAR(10) NOT NULL,
    `key_id` VARCHAR(10) NOT NULL,
    `secret` TEXT NULL,
    `sandbox` BOOLEAN NOT NULL DEFAULT true,
    `production` BOOLEAN NOT NULL DEFAULT false,
    `events` JSON NOT NULL,
    `revision` CHAR(36) NOT NULL,
    `updated_at` DATETIME(3) NOT NULL,

    PRIMARY KEY (`app_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `push_devices` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `session_id` CHAR(36) NOT NULL,
    `installation` CHAR(64) NOT NULL,
    `token_hash` CHAR(64) NOT NULL,
    `token` TEXT NOT NULL,
    `environment` VARCHAR(16) NOT NULL,
    `transport` VARCHAR(12) NOT NULL,
    `bundle_id` VARCHAR(191) NOT NULL,
    `permission` VARCHAR(24) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `binding` CHAR(36) NOT NULL,
    `registered_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `push_devices_app_id_user_id_enabled_idx`(`app_id`, `user_id`, `enabled`),
    UNIQUE INDEX `push_devices_app_id_environment_installation_key`(`app_id`, `environment`, `installation`),
    UNIQUE INDEX `push_devices_app_id_environment_token_hash_key`(`app_id`, `environment`, `token_hash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `push_preferences` (
    `app_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `enabled` BOOLEAN NOT NULL DEFAULT true,
    `preview` BOOLEAN NOT NULL DEFAULT false,
    `events` JSON NOT NULL,
    `muted` JSON NOT NULL,

    PRIMARY KEY (`app_id`, `user_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `push_jobs` (
    `id` CHAR(36) NOT NULL,
    `app_id` CHAR(36) NOT NULL,
    `user_id` CHAR(36) NULL,
    `device_id` CHAR(36) NULL,
    `binding` CHAR(36) NULL,
    `revision` CHAR(36) NOT NULL,
    `transport` VARCHAR(12) NOT NULL,
    `environment` VARCHAR(16) NULL,
    `event_type` VARCHAR(48) NOT NULL,
    `event` JSON NOT NULL,
    `dedupe` CHAR(64) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'pending',
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `due_at` DATETIME(3) NOT NULL,
    `lease` CHAR(36) NULL,
    `reason` VARCHAR(100) NULL,
    `apns_id` VARCHAR(64) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `push_jobs_dedupe_key`(`dedupe`),
    INDEX `push_jobs_transport_status_due_at_idx`(`transport`, `status`, `due_at`),
    INDEX `push_jobs_app_id_created_at_idx`(`app_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `PaymentAttempt` (
    `appId` CHAR(36) NOT NULL,
    `transactionId` VARCHAR(191) NOT NULL,
    `userId` CHAR(36) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `status` VARCHAR(191) NOT NULL DEFAULT 'pending',
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`appId`, `transactionId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `MigrationRecord` (
    `appId` CHAR(36) NOT NULL,
    `kind` VARCHAR(60) NOT NULL,
    `oldId` VARCHAR(128) NOT NULL,
    `newId` VARCHAR(191) NOT NULL,
    `checksum` VARCHAR(191) NOT NULL,

    PRIMARY KEY (`appId`, `kind`, `oldId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE UNIQUE INDEX `User_appId_inviteCode_key` ON `User`(`appId`, `inviteCode`);

CREATE UNIQUE INDEX `User_appId_externalId_key` ON `User`(`appId`, `externalId`);

ALTER TABLE `app_settings` ADD CONSTRAINT `app_settings_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `resource_schemas` ADD CONSTRAINT `resource_schemas_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `user_follows` ADD CONSTRAINT `user_follows_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `user_follows` ADD CONSTRAINT `user_follows_follower_id_fkey` FOREIGN KEY (`follower_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `user_follows` ADD CONSTRAINT `user_follows_following_id_fkey` FOREIGN KEY (`following_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `user_blocks` ADD CONSTRAINT `user_blocks_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `user_blocks` ADD CONSTRAINT `user_blocks_blocker_id_fkey` FOREIGN KEY (`blocker_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `user_blocks` ADD CONSTRAINT `user_blocks_blocked_id_fkey` FOREIGN KEY (`blocked_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `notifications` ADD CONSTRAINT `notifications_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `notifications` ADD CONSTRAINT `notifications_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `discover_items` ADD CONSTRAINT `discover_items_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `discover_items` ADD CONSTRAINT `discover_items_owner_id_fkey` FOREIGN KEY (`owner_id`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `discover_media` ADD CONSTRAINT `discover_media_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `discover_media` ADD CONSTRAINT `discover_media_discover_item_id_fkey` FOREIGN KEY (`discover_item_id`) REFERENCES `discover_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `discover_media` ADD CONSTRAINT `discover_media_media_id_fkey` FOREIGN KEY (`media_id`) REFERENCES `Media`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `discover_favorites` ADD CONSTRAINT `discover_favorites_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `discover_favorites` ADD CONSTRAINT `discover_favorites_discover_item_id_fkey` FOREIGN KEY (`discover_item_id`) REFERENCES `discover_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `discover_favorites` ADD CONSTRAINT `discover_favorites_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `discover_likes` ADD CONSTRAINT `discover_likes_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `discover_likes` ADD CONSTRAINT `discover_likes_discover_item_id_fkey` FOREIGN KEY (`discover_item_id`) REFERENCES `discover_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `discover_likes` ADD CONSTRAINT `discover_likes_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `discover_participants` ADD CONSTRAINT `discover_participants_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `discover_participants` ADD CONSTRAINT `discover_participants_discover_item_id_fkey` FOREIGN KEY (`discover_item_id`) REFERENCES `discover_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `discover_participants` ADD CONSTRAINT `discover_participants_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `contents` ADD CONSTRAINT `contents_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `contents` ADD CONSTRAINT `contents_author_id_fkey` FOREIGN KEY (`author_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `content_media` ADD CONSTRAINT `content_media_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `content_media` ADD CONSTRAINT `content_media_content_id_fkey` FOREIGN KEY (`content_id`) REFERENCES `contents`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `content_media` ADD CONSTRAINT `content_media_media_id_fkey` FOREIGN KEY (`media_id`) REFERENCES `Media`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `comments` ADD CONSTRAINT `comments_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `comments` ADD CONSTRAINT `comments_content_id_fkey` FOREIGN KEY (`content_id`) REFERENCES `contents`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `comments` ADD CONSTRAINT `comments_discover_item_id_fkey` FOREIGN KEY (`discover_item_id`) REFERENCES `discover_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `comments` ADD CONSTRAINT `comments_author_id_fkey` FOREIGN KEY (`author_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `comments` ADD CONSTRAINT `comments_parent_id_fkey` FOREIGN KEY (`parent_id`) REFERENCES `comments`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `content_reactions` ADD CONSTRAINT `content_reactions_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `content_reactions` ADD CONSTRAINT `content_reactions_content_id_fkey` FOREIGN KEY (`content_id`) REFERENCES `contents`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `content_reactions` ADD CONSTRAINT `content_reactions_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `content_bookmarks` ADD CONSTRAINT `content_bookmarks_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `content_bookmarks` ADD CONSTRAINT `content_bookmarks_content_id_fkey` FOREIGN KEY (`content_id`) REFERENCES `contents`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `content_bookmarks` ADD CONSTRAINT `content_bookmarks_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `content_unlocks` ADD CONSTRAINT `content_unlocks_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `content_unlocks` ADD CONSTRAINT `content_unlocks_content_id_fkey` FOREIGN KEY (`content_id`) REFERENCES `contents`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `content_unlocks` ADD CONSTRAINT `content_unlocks_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `user_records` ADD CONSTRAINT `user_records_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `user_records` ADD CONSTRAINT `user_records_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `budgets` ADD CONSTRAINT `budgets_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `budgets` ADD CONSTRAINT `budgets_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `expenses` ADD CONSTRAINT `expenses_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `expenses` ADD CONSTRAINT `expenses_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `expenses` ADD CONSTRAINT `expenses_budget_id_fkey` FOREIGN KEY (`budget_id`) REFERENCES `budgets`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `expenses` ADD CONSTRAINT `expenses_receipt_media_id_fkey` FOREIGN KEY (`receipt_media_id`) REFERENCES `Media`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `rooms` ADD CONSTRAINT `rooms_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `rooms` ADD CONSTRAINT `rooms_host_id_fkey` FOREIGN KEY (`host_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `rooms` ADD CONSTRAINT `rooms_discover_item_id_fkey` FOREIGN KEY (`discover_item_id`) REFERENCES `discover_items`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `rooms` ADD CONSTRAINT `rooms_audio_media_id_fkey` FOREIGN KEY (`audio_media_id`) REFERENCES `Media`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `room_members` ADD CONSTRAINT `room_members_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `room_members` ADD CONSTRAINT `room_members_room_id_fkey` FOREIGN KEY (`room_id`) REFERENCES `rooms`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `room_members` ADD CONSTRAINT `room_members_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `room_invitations` ADD CONSTRAINT `room_invitations_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `room_invitations` ADD CONSTRAINT `room_invitations_room_id_fkey` FOREIGN KEY (`room_id`) REFERENCES `rooms`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `room_invitations` ADD CONSTRAINT `room_invitations_inviter_id_fkey` FOREIGN KEY (`inviter_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `room_invitations` ADD CONSTRAINT `room_invitations_invitee_id_fkey` FOREIGN KEY (`invitee_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `room_reservations` ADD CONSTRAINT `room_reservations_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `room_reservations` ADD CONSTRAINT `room_reservations_room_id_fkey` FOREIGN KEY (`room_id`) REFERENCES `rooms`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `room_reservations` ADD CONSTRAINT `room_reservations_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `room_access_passes` ADD CONSTRAINT `room_access_passes_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `room_access_passes` ADD CONSTRAINT `room_access_passes_room_id_fkey` FOREIGN KEY (`room_id`) REFERENCES `rooms`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `room_access_passes` ADD CONSTRAINT `room_access_passes_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `room_messages` ADD CONSTRAINT `room_messages_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `room_messages` ADD CONSTRAINT `room_messages_room_id_fkey` FOREIGN KEY (`room_id`) REFERENCES `rooms`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `room_messages` ADD CONSTRAINT `room_messages_sender_id_fkey` FOREIGN KEY (`sender_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `conversations` ADD CONSTRAINT `conversations_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `conversation_members` ADD CONSTRAINT `conversation_members_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `conversation_members` ADD CONSTRAINT `conversation_members_conversation_id_fkey` FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `conversation_members` ADD CONSTRAINT `conversation_members_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `direct_messages` ADD CONSTRAINT `direct_messages_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `direct_messages` ADD CONSTRAINT `direct_messages_conversation_id_fkey` FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `direct_messages` ADD CONSTRAINT `direct_messages_sender_id_fkey` FOREIGN KEY (`sender_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `wallets` ADD CONSTRAINT `wallets_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `wallets` ADD CONSTRAINT `wallets_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `wallet_transactions` ADD CONSTRAINT `wallet_transactions_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `wallet_transactions` ADD CONSTRAINT `wallet_transactions_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `daily_reward_claims` ADD CONSTRAINT `daily_reward_claims_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `daily_reward_claims` ADD CONSTRAINT `daily_reward_claims_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `user_referrals` ADD CONSTRAINT `user_referrals_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `user_referrals` ADD CONSTRAINT `user_referrals_inviter_id_fkey` FOREIGN KEY (`inviter_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `user_referrals` ADD CONSTRAINT `user_referrals_invitee_id_fkey` FOREIGN KEY (`invitee_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `store_products` ADD CONSTRAINT `store_products_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `purchase_transactions` ADD CONSTRAINT `purchase_transactions_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `purchase_transactions` ADD CONSTRAINT `purchase_transactions_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `catalog_products` ADD CONSTRAINT `catalog_products_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `shop_orders` ADD CONSTRAINT `shop_orders_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `shop_orders` ADD CONSTRAINT `shop_orders_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `inventory_items` ADD CONSTRAINT `inventory_items_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `inventory_items` ADD CONSTRAINT `inventory_items_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `inventory_items` ADD CONSTRAINT `inventory_items_product_id_fkey` FOREIGN KEY (`product_id`) REFERENCES `catalog_products`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `inventory_items` ADD CONSTRAINT `inventory_items_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `shop_orders`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `user_equipment` ADD CONSTRAINT `user_equipment_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `user_equipment` ADD CONSTRAINT `user_equipment_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `user_equipment` ADD CONSTRAINT `user_equipment_inventory_item_id_fkey` FOREIGN KEY (`inventory_item_id`) REFERENCES `inventory_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `leaderboards` ADD CONSTRAINT `leaderboards_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `pool_matches` ADD CONSTRAINT `pool_matches_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `pool_matches` ADD CONSTRAINT `pool_matches_room_id_fkey` FOREIGN KEY (`room_id`) REFERENCES `rooms`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `pool_matches` ADD CONSTRAINT `pool_matches_reporter_id_fkey` FOREIGN KEY (`reporter_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `pool_matches` ADD CONSTRAINT `pool_matches_host_id_fkey` FOREIGN KEY (`host_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `pool_matches` ADD CONSTRAINT `pool_matches_challenger_id_fkey` FOREIGN KEY (`challenger_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `pool_matches` ADD CONSTRAINT `pool_matches_winner_id_fkey` FOREIGN KEY (`winner_id`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `user_interactions` ADD CONSTRAINT `user_interactions_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `user_interactions` ADD CONSTRAINT `user_interactions_owner_id_fkey` FOREIGN KEY (`owner_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `user_interactions` ADD CONSTRAINT `user_interactions_target_id_fkey` FOREIGN KEY (`target_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `connection_requests` ADD CONSTRAINT `connection_requests_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `connection_requests` ADD CONSTRAINT `connection_requests_sender_id_fkey` FOREIGN KEY (`sender_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `connection_requests` ADD CONSTRAINT `connection_requests_recipient_id_fkey` FOREIGN KEY (`recipient_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `conversation_states` ADD CONSTRAINT `conversation_states_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `conversation_states` ADD CONSTRAINT `conversation_states_conversation_id_fkey` FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `conversation_states` ADD CONSTRAINT `conversation_states_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `direct_gift_deliveries` ADD CONSTRAINT `direct_gift_deliveries_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `direct_gift_deliveries` ADD CONSTRAINT `direct_gift_deliveries_order_id_fkey` FOREIGN KEY (`order_id`) REFERENCES `shop_orders`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `direct_gift_deliveries` ADD CONSTRAINT `direct_gift_deliveries_conversation_id_fkey` FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `direct_gift_deliveries` ADD CONSTRAINT `direct_gift_deliveries_recipient_id_fkey` FOREIGN KEY (`recipient_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `direct_gift_deliveries` ADD CONSTRAINT `direct_gift_deliveries_message_id_fkey` FOREIGN KEY (`message_id`) REFERENCES `direct_messages`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `drift_bottles` ADD CONSTRAINT `drift_bottles_conversation_id_fkey` FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `drift_bottles` ADD CONSTRAINT `drift_bottles_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `drift_bottles` ADD CONSTRAINT `drift_bottles_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `drift_bottle_replies` ADD CONSTRAINT `drift_bottle_replies_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `drift_bottle_replies` ADD CONSTRAINT `drift_bottle_replies_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `drift_bottle_replies` ADD CONSTRAINT `drift_bottle_replies_bottle_id_fkey` FOREIGN KEY (`bottle_id`) REFERENCES `drift_bottles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `drift_bottle_usage` ADD CONSTRAINT `drift_bottle_usage_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `drift_bottle_usage` ADD CONSTRAINT `drift_bottle_usage_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `drift_bottle_catches` ADD CONSTRAINT `drift_bottle_catches_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `drift_bottle_catches` ADD CONSTRAINT `drift_bottle_catches_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `drift_bottle_catches` ADD CONSTRAINT `drift_bottle_catches_bottle_id_fkey` FOREIGN KEY (`bottle_id`) REFERENCES `drift_bottles`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `video_presence` ADD CONSTRAINT `video_presence_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `video_calls` ADD CONSTRAINT `video_calls_caller_id_fkey` FOREIGN KEY (`caller_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `video_calls` ADD CONSTRAINT `video_calls_callee_id_fkey` FOREIGN KEY (`callee_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `user_places` ADD CONSTRAINT `user_places_list_id_fkey` FOREIGN KEY (`list_id`) REFERENCES `place_lists`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `user_places` ADD CONSTRAINT `user_places_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `user_places` ADD CONSTRAINT `user_places_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `user_places` ADD CONSTRAINT `user_places_place_id_fkey` FOREIGN KEY (`place_id`) REFERENCES `discover_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `place_notes` ADD CONSTRAINT `place_notes_list_id_fkey` FOREIGN KEY (`list_id`) REFERENCES `place_lists`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `place_notes` ADD CONSTRAINT `place_notes_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `place_notes` ADD CONSTRAINT `place_notes_place_id_fkey` FOREIGN KEY (`place_id`) REFERENCES `discover_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `place_notes` ADD CONSTRAINT `place_notes_content_id_fkey` FOREIGN KEY (`content_id`) REFERENCES `contents`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `place_lists` ADD CONSTRAINT `place_lists_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `place_lists` ADD CONSTRAINT `place_lists_owner_id_fkey` FOREIGN KEY (`owner_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `place_lists` ADD CONSTRAINT `place_lists_cover_id_fkey` FOREIGN KEY (`cover_id`) REFERENCES `Media`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `place_list_items` ADD CONSTRAINT `place_list_items_list_id_fkey` FOREIGN KEY (`list_id`) REFERENCES `place_lists`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `place_list_items` ADD CONSTRAINT `place_list_items_place_id_fkey` FOREIGN KEY (`place_id`) REFERENCES `discover_items`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `place_list_members` ADD CONSTRAINT `place_list_members_list_id_fkey` FOREIGN KEY (`list_id`) REFERENCES `place_lists`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `place_list_members` ADD CONSTRAINT `place_list_members_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `business_fees` ADD CONSTRAINT `business_fees_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `business_usages` ADD CONSTRAINT `business_usages_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `business_usages` ADD CONSTRAINT `business_usages_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `chat_groups` ADD CONSTRAINT `chat_groups_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `chat_groups` ADD CONSTRAINT `chat_groups_avatar_id_fkey` FOREIGN KEY (`avatar_id`) REFERENCES `Media`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `chat_group_members` ADD CONSTRAINT `chat_group_members_group_id_fkey` FOREIGN KEY (`group_id`) REFERENCES `chat_groups`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `chat_group_members` ADD CONSTRAINT `chat_group_members_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `chat_group_messages` ADD CONSTRAINT `chat_group_messages_group_id_fkey` FOREIGN KEY (`group_id`) REFERENCES `chat_groups`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `chat_group_messages` ADD CONSTRAINT `chat_group_messages_sender_id_fkey` FOREIGN KEY (`sender_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `chat_group_messages` ADD CONSTRAINT `chat_group_messages_media_id_fkey` FOREIGN KEY (`media_id`) REFERENCES `Media`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `push_configs` ADD CONSTRAINT `push_configs_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `push_devices` ADD CONSTRAINT `push_devices_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `push_devices` ADD CONSTRAINT `push_devices_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `push_preferences` ADD CONSTRAINT `push_preferences_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `push_preferences` ADD CONSTRAINT `push_preferences_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `push_jobs` ADD CONSTRAINT `push_jobs_app_id_fkey` FOREIGN KEY (`app_id`) REFERENCES `App`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `push_jobs` ADD CONSTRAINT `push_jobs_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;



-- 202612170005_oss
ALTER TABLE `MediaBlob`
  MODIFY `data` LONGBLOB NULL,
  ADD COLUMN `objectKey` VARCHAR(255) NULL,
  ADD UNIQUE INDEX `MediaBlob_objectKey_key` (`objectKey`);

CREATE TABLE `MediaCleanup` (
  `objectKey` VARCHAR(255) NOT NULL,
  `appId` CHAR(36) NOT NULL,
  `dueAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`objectKey`),
  INDEX `MediaCleanup_dueAt_idx` (`dueAt`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;


-- 202612180001_notification_dismissal
ALTER TABLE `notifications` ADD COLUMN `dismissed_at` DATETIME(3) NULL;

