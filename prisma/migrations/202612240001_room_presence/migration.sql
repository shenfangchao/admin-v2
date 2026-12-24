ALTER TABLE room_members
  ADD COLUMN presence_until DATETIME(3) NULL,
  ADD INDEX room_members_presence_idx (left_at, presence_until);
