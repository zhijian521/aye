CREATE TABLE IF NOT EXISTS aye_todo_receipts (
  owner_id CHAR(36) NOT NULL,
  operation CHAR(36) NOT NULL,
  digest CHAR(64) NOT NULL,
  receipt JSON NOT NULL,
  PRIMARY KEY(owner_id,operation),
  CONSTRAINT fk_aye_receipt_owner FOREIGN KEY (owner_id) REFERENCES aye_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
