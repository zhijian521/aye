CREATE TABLE IF NOT EXISTS aye_todo_changes (
  seq BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  owner_id CHAR(36) NOT NULL,
  record_key VARCHAR(80) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  entry JSON NOT NULL,
  PRIMARY KEY(seq),
  KEY idx_aye_change_owner (owner_id,seq),
  KEY idx_aye_change_record (owner_id,record_key,seq),
  CONSTRAINT fk_aye_change_owner FOREIGN KEY (owner_id) REFERENCES aye_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
