CREATE TABLE IF NOT EXISTS aye_project_todo_archive (
  owner_id CHAR(36) NOT NULL,
  id CHAR(36) NOT NULL,
  task_id CHAR(36) NOT NULL,
  completed_on DATE NULL,
  project_id CHAR(36) NOT NULL,
  project_title VARCHAR(80) NOT NULL,
  title VARCHAR(80) NOT NULL,
  description VARCHAR(1500) NOT NULL,
  snapshot JSON NOT NULL,
  archived_at DATETIME NOT NULL,
  restored_at DATETIME NULL,
  PRIMARY KEY (owner_id, id),
  UNIQUE KEY idx_aye_todo_archive_task (owner_id, project_id, task_id),
  KEY idx_aye_todo_archive_completed (owner_id, restored_at, completed_on DESC, archived_at DESC, id),
  KEY idx_aye_todo_archive_project (owner_id, project_id, restored_at, completed_on),
  KEY idx_aye_todo_archive_active_task (owner_id, task_id, restored_at),
  CONSTRAINT fk_aye_todo_archive_owner FOREIGN KEY (owner_id) REFERENCES aye_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
