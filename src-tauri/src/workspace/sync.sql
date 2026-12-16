CREATE TABLE incoming (
  space TEXT NOT NULL REFERENCES spaces(id), kind TEXT NOT NULL,
  project TEXT NOT NULL, id TEXT NOT NULL, entry TEXT NOT NULL,
  PRIMARY KEY(space,kind,project,id)
);
CREATE TABLE replica (
  space TEXT NOT NULL REFERENCES spaces(id), kind TEXT NOT NULL,
  project TEXT NOT NULL, id TEXT NOT NULL, position INTEGER NOT NULL,
  data TEXT NOT NULL, PRIMARY KEY(space,kind,project,id)
);
CREATE INDEX replica_order ON replica(space,kind,project,position);
CREATE TABLE conflicts(
  space TEXT NOT NULL REFERENCES spaces(id), operation TEXT NOT NULL, remote TEXT NOT NULL,
  PRIMARY KEY(space,operation), FOREIGN KEY(space,operation) REFERENCES pending(space,operation) ON DELETE CASCADE
);
PRAGMA user_version=3;
