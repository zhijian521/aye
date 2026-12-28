CREATE TABLE IF NOT EXISTS aye_home_shortcuts (
  owner_id CHAR(36) PRIMARY KEY,
  revision INT UNSIGNED NOT NULL,
  shortcut_ids JSON NOT NULL,
  FOREIGN KEY (owner_id) REFERENCES aye_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
