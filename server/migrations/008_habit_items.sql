CREATE TABLE IF NOT EXISTS aye_habit_items (
  owner_id CHAR(36) NOT NULL,
  habit_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  record_id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  revision INT UNSIGNED NOT NULL,
  payload JSON NULL,
  PRIMARY KEY (owner_id, habit_id, record_id),
  INDEX idx_aye_habit_changes (owner_id, revision, habit_id, record_id),
  FOREIGN KEY (owner_id) REFERENCES aye_habits(owner_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
