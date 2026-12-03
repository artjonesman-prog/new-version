-- The Warroom (life-crm) schema. Safe to re-run: tables use IF NOT EXISTS, seeds use INSERT OR IGNORE.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS departments (
  id     INTEGER PRIMARY KEY AUTOINCREMENT,
  name   TEXT NOT NULL UNIQUE,
  icon   TEXT NOT NULL DEFAULT '',
  stages TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(stages) AND json_type(stages) = 'array'),
  sort   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS items (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  department_id INTEGER NOT NULL REFERENCES departments(id),
  title         TEXT NOT NULL,
  stage         TEXT NOT NULL,
  priority      INTEGER NOT NULL DEFAULT 0,
  due_date      TEXT,
  fields        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(fields) AND json_type(fields) = 'object'),
  archived      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  updated_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_items_department ON items(department_id, archived);

-- Append-only: rows are inserted, never updated or deleted.
CREATE TABLE IF NOT EXISTS activity (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id    INTEGER NOT NULL REFERENCES items(id),
  type       TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_activity_item ON activity(item_id, id);

CREATE TRIGGER IF NOT EXISTS activity_no_update BEFORE UPDATE ON activity
BEGIN SELECT RAISE(ABORT, 'activity is append-only'); END;
CREATE TRIGGER IF NOT EXISTS activity_no_delete BEFORE DELETE ON activity
BEGIN SELECT RAISE(ABORT, 'activity is append-only'); END;

-- Migration: "Careers" was renamed "Applications". Items reference departments by id, so they move with it.
UPDATE departments SET name = 'Applications' WHERE name = 'Careers'
  AND NOT EXISTS (SELECT 1 FROM departments WHERE name = 'Applications');

INSERT OR IGNORE INTO departments (name, icon, stages, sort) VALUES
  ('Applications', '💼', '["Wishlist","Applied","Screening","Interview","Offer","Closed"]', 1),
  ('Ventures',    '🚀', '["Idea","Scoping","Building","Live","Paused","Done"]',            2),
  ('Life Events', '📅', '["Planned","Upcoming","Done"]',                                    3);

-- ---------- Phase B additions (core tables above are unchanged) ----------

-- An item's ordered steps. Checking/unchecking a step writes an activity row (done in the API).
CREATE TABLE IF NOT EXISTS tasks (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id    INTEGER NOT NULL REFERENCES items(id),
  title      TEXT NOT NULL,
  position   INTEGER NOT NULL DEFAULT 0,
  done       INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_tasks_item ON tasks(item_id, position);

-- Items pinned to the sidebar.
CREATE TABLE IF NOT EXISTS pins (
  item_id    INTEGER PRIMARY KEY REFERENCES items(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);

-- Global key/value settings.
CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
);
-- resume_url: a PUBLIC link (e.g. Drive share), edited in the UI.
-- resume_department_id: which department shows the resume link (data, not code).
INSERT OR IGNORE INTO settings (key, value) VALUES ('resume_url', '');
INSERT OR IGNORE INTO settings (key, value)
  SELECT 'resume_department_id', CAST(id AS TEXT) FROM departments WHERE name = 'Applications';
