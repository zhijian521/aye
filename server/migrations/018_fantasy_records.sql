CREATE TABLE IF NOT EXISTS aye_fantasy_records (
  owner_id CHAR(36) NOT NULL,
  record_key CHAR(64) CHARACTER SET ascii NOT NULL,
  kind VARCHAR(32) CHARACTER SET ascii NOT NULL,
  seq INT UNSIGNED NOT NULL,
  payload MEDIUMTEXT NOT NULL,
  PRIMARY KEY (owner_id, record_key),
  KEY fantasy_kind (owner_id, kind),
  FOREIGN KEY (owner_id) REFERENCES aye_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
