CREATE TABLE IF NOT EXISTS aye_fantasy_changes (
  owner_id CHAR(36) NOT NULL,
  seq INT UNSIGNED NOT NULL,
  operation CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  digest CHAR(64) CHARACTER SET ascii NOT NULL,
  payload MEDIUMTEXT NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (owner_id, seq),
  UNIQUE KEY fantasy_receipt (owner_id, operation),
  FOREIGN KEY (owner_id) REFERENCES aye_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
