ALTER TABLE rooms ADD COLUMN mic_limit INTEGER NULL;
ALTER TABLE room_members
  ADD COLUMN seat_number INTEGER NULL,
  ADD COLUMN requested_seat_number INTEGER NULL,
  ADD UNIQUE INDEX room_members_room_seat_key (room_id, seat_number);
