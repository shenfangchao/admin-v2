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

