-- Phase 1: secure schedule pilot for Beitar A/B. Additive only; existing COFFEE CHAMPIONS data is untouched.
CREATE TABLE IF NOT EXISTS schedule_employees (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 2 AND 80),
  phone TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_schedule_employees_name ON schedule_employees(name COLLATE NOCASE);
CREATE TABLE IF NOT EXISTS schedule_employee_branches (
  employee_id TEXT NOT NULL REFERENCES schedule_employees(id) ON DELETE CASCADE,
  branch TEXT NOT NULL CHECK(branch IN ('ביתר עילית A','ביתר עילית B')),
  PRIMARY KEY(employee_id, branch)
);
CREATE TABLE IF NOT EXISTS schedule_employee_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id TEXT NOT NULL REFERENCES schedule_employees(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_schedule_links_employee ON schedule_employee_links(employee_id, revoked_at);
CREATE TABLE IF NOT EXISTS schedule_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id TEXT NOT NULL REFERENCES schedule_employees(id),
  branch TEXT NOT NULL CHECK(branch IN ('ביתר עילית A','ביתר עילית B')),
  shift_date TEXT NOT NULL,
  slot TEXT NOT NULL CHECK(slot IN ('morning','evening','late','off')),
  start_time TEXT,
  end_time TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(employee_id, shift_date, slot),
  CHECK((slot='off' AND start_time IS NULL AND end_time IS NULL) OR
        (slot<>'off' AND start_time IS NOT NULL AND end_time IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_schedule_assignments_week ON schedule_assignments(shift_date, branch);
CREATE INDEX IF NOT EXISTS idx_schedule_assignments_employee ON schedule_assignments(employee_id, shift_date);
CREATE TABLE IF NOT EXISTS schedule_availability (
  employee_id TEXT NOT NULL REFERENCES schedule_employees(id),
  shift_date TEXT NOT NULL,
  note TEXT,
  source TEXT NOT NULL CHECK(source IN ('employee','manager')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY(employee_id, shift_date)
);
CREATE TABLE IF NOT EXISTS schedule_confirmations (
  employee_id TEXT NOT NULL REFERENCES schedule_employees(id),
  week_start TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('sent','confirmed','constraint')),
  note TEXT,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY(employee_id, week_start)
);
CREATE TABLE IF NOT EXISTS schedule_day_notes (
  branch TEXT NOT NULL CHECK(branch IN ('ביתר עילית A','ביתר עילית B')),
  shift_date TEXT NOT NULL,
  note TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY(branch, shift_date)
);
CREATE TABLE IF NOT EXISTS schedule_audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_type TEXT NOT NULL CHECK(actor_type IN ('manager','employee')),
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_schedule_audit_created ON schedule_audit_log(created_at);
CREATE TABLE IF NOT EXISTS schedule_special_days (
  branch TEXT NOT NULL CHECK(branch IN ('ביתר עילית A','ביתר עילית B')),
  shift_date TEXT NOT NULL,
  closed INTEGER NOT NULL DEFAULT 0 CHECK(closed IN (0,1)),
  morning_start TEXT,
  morning_end TEXT,
  evening_start TEXT,
  evening_end TEXT,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY(branch, shift_date)
);

-- Seed the pilot rosters from the existing branch roster table without modifying it.
INSERT OR IGNORE INTO schedule_employees(id,name,phone)
SELECT lower(hex(randomblob(16))), roster.employee, NULL
FROM (SELECT DISTINCT employee FROM branch_employees WHERE branch IN ('ביתר עילית A','ביתר עילית B')) AS roster;
INSERT OR IGNORE INTO schedule_employee_branches(employee_id,branch)
SELECT e.id, roster.branch
FROM schedule_employees e
JOIN branch_employees roster ON roster.employee=e.name
WHERE roster.branch IN ('ביתר עילית A','ביתר עילית B');
