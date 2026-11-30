CREATE TABLE `weekly_prospecting` (
  `id` VARCHAR(191) NOT NULL,
  `organizationId` VARCHAR(191) NOT NULL,
  `requestKey` VARCHAR(100) NOT NULL,
  `keyword` VARCHAR(100) NOT NULL,
  `location` VARCHAR(200) NOT NULL,
  `campaignId` VARCHAR(191) NOT NULL,
  `runId` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE INDEX `weekly_prospecting_campaignId_key` (`campaignId`),
  UNIQUE INDEX `weekly_prospecting_runId_key` (`runId`),
  UNIQUE INDEX `weekly_prospecting_organizationId_requestKey_key` (`organizationId`, `requestKey`),
  INDEX `weekly_prospecting_organizationId_createdAt_idx` (`organizationId`, `createdAt`),
  PRIMARY KEY (`id`),
  CONSTRAINT `weekly_prospecting_organizationId_fkey` FOREIGN KEY (`organizationId`) REFERENCES `Organization` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `weekly_prospecting_campaignId_fkey` FOREIGN KEY (`campaignId`) REFERENCES `Campaign` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `weekly_prospecting_runId_fkey` FOREIGN KEY (`runId`) REFERENCES `AutomationRun` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
