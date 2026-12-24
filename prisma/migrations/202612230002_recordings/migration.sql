ALTER TABLE Media
  ADD COLUMN voiceRequestId VARCHAR(96) NULL,
  ADD UNIQUE INDEX Media_appId_ownerId_voiceRequestId_key(appId, ownerId, voiceRequestId);

CREATE TABLE VoiceRecording (
  id BIGINT NOT NULL AUTO_INCREMENT,
  appId CHAR(36) NOT NULL,
  userId CHAR(36) NOT NULL,
  mediaId CHAR(36) NOT NULL,
  selected BOOLEAN NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE INDEX VoiceRecording_appId_mediaId_key(appId,mediaId),
  UNIQUE INDEX VoiceRecording_appId_userId_selected_key(appId,userId,selected),
  INDEX VoiceRecording_appId_userId_id_idx(appId,userId,id),
  CONSTRAINT VoiceRecording_appId_userId_fkey FOREIGN KEY (appId,userId)
    REFERENCES User(appId,id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT VoiceRecording_appId_mediaId_fkey FOREIGN KEY (appId,mediaId)
    REFERENCES Media(appId,id) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
