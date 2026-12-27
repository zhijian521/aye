CREATE TABLE spaces (
  id TEXT PRIMARY KEY,
  owner TEXT UNIQUE,
  label TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  baseline TEXT,
  settings TEXT NOT NULL DEFAULT '{}'
);
INSERT INTO spaces(id,label) VALUES ('guest','');
CREATE TABLE context (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  current_id TEXT NOT NULL REFERENCES spaces(id),
  lease TEXT NOT NULL,
  local_id TEXT NOT NULL REFERENCES spaces(id)
);
INSERT INTO context VALUES(1,'guest','','guest');
CREATE TABLE projects (
  space TEXT NOT NULL REFERENCES spaces(id),
  id TEXT NOT NULL, position INTEGER NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY(space,id)
);
CREATE INDEX project_order ON projects(space,position);
CREATE TABLE tasks (
  space TEXT NOT NULL, project TEXT NOT NULL, id TEXT NOT NULL,
  position INTEGER NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY(space,project,id),
  FOREIGN KEY(space,project) REFERENCES projects(space,id) ON DELETE CASCADE
);
CREATE INDEX task_order ON tasks(space,project,position);
CREATE TABLE archives (
  space TEXT NOT NULL REFERENCES spaces(id), id TEXT NOT NULL,
  project TEXT NOT NULL, task TEXT NOT NULL, project_title TEXT NOT NULL,
  title TEXT NOT NULL, description TEXT NOT NULL, completed TEXT, archived TEXT NOT NULL,
  restored TEXT, snapshot TEXT NOT NULL,
  PRIMARY KEY(space,id), UNIQUE(space,project,task)
);
CREATE INDEX history_order ON archives(space,restored,completed DESC,archived DESC,id);
CREATE INDEX history_project ON archives(space,restored,project,completed DESC,archived DESC,id);
CREATE INDEX restore_guard ON archives(space,task,restored);
CREATE TABLE objects (
  space TEXT NOT NULL REFERENCES spaces(id), kind TEXT NOT NULL,
  version INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(space,kind)
);
CREATE TABLE migrations (
  space TEXT NOT NULL REFERENCES spaces(id), kind TEXT NOT NULL, checksum TEXT NOT NULL,
  original TEXT NOT NULL, PRIMARY KEY(space,kind)
);
CREATE TABLE backups (
  space TEXT NOT NULL REFERENCES spaces(id), id TEXT NOT NULL, created TEXT NOT NULL,
  data TEXT NOT NULL, PRIMARY KEY(space,id)
);
CREATE TABLE pending (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, space TEXT NOT NULL REFERENCES spaces(id),
  operation TEXT NOT NULL, revision INTEGER NOT NULL, body TEXT NOT NULL,
  UNIQUE(space,operation)
);
CREATE INDEX outgoing ON pending(space,seq);
CREATE TABLE sync_state (
  space TEXT NOT NULL REFERENCES spaces(id), module TEXT NOT NULL,
  data TEXT NOT NULL, PRIMARY KEY(space,module)
);
PRAGMA user_version=1;
