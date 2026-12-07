CREATE TABLE IF NOT EXISTS aye_note_bodies (
  owner_id CHAR(36) NOT NULL,
  hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  markdown MEDIUMTEXT NOT NULL,
  bytes INT UNSIGNED NOT NULL,
  referenced BOOLEAN NOT NULL DEFAULT FALSE,
  retained_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (owner_id, hash),
  INDEX idx_aye_note_retention (referenced, retained_at),
  FOREIGN KEY (owner_id) REFERENCES aye_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
