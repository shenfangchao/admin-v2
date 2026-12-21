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
