CREATE TABLE IF NOT EXISTS aye_fantasy_devices (
  owner_id CHAR(36) NOT NULL,
  device CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  seq INT UNSIGNED NOT NULL,
  PRIMARY KEY(owner_id, device),
  FOREIGN KEY (owner_id,seq) REFERENCES aye_fantasy_changes(owner_id,seq) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
