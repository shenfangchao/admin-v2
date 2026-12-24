ALTER TABLE SignupConfig
  ADD COLUMN guestLogin BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN guestReadOnly BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN recoveryEnabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN enforceOnboarding BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN minVoiceSeconds INT NOT NULL DEFAULT 0;

ALTER TABLE Identity ADD COLUMN recoveryHash CHAR(64) NULL;
ALTER TABLE SignupProfile ADD COLUMN ageConfirmedAt DATETIME(3) NULL;

ALTER TABLE User
  ADD COLUMN username VARCHAR(80) NULL,
  ADD COLUMN voiceIntroId CHAR(36) NULL,
  ADD UNIQUE INDEX User_appId_username_key(appId, username),
  ADD CONSTRAINT User_appId_voiceIntroId_fkey FOREIGN KEY (appId, voiceIntroId)
    REFERENCES Media(appId, id) ON DELETE RESTRICT ON UPDATE CASCADE;
