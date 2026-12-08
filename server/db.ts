import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = path.resolve(process.cwd(), '.data');
const DB_PATH = process.env.NAIKU_DB_PATH
  ? path.resolve(process.env.NAIKU_DB_PATH)
  : path.join(DATA_DIR, 'naiku.db');

const dbDir = path.dirname(DB_PATH);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA busy_timeout = 5000;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    department TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS employees (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    department TEXT NOT NULL,
    capacity INTEGER NOT NULL DEFAULT 40,
    email TEXT UNIQUE NOT NULL,
    availability TEXT NOT NULL DEFAULT 'available',
    delegate_id TEXT
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    project TEXT NOT NULL,
    owner TEXT NOT NULL,
    due TEXT NOT NULL,
    hours INTEGER NOT NULL,
    status TEXT NOT NULL,
    risk TEXT NOT NULL DEFAULT '',
    approval INTEGER NOT NULL DEFAULT 0,
    approval_impact TEXT NOT NULL DEFAULT '',
    approval_status TEXT NOT NULL DEFAULT 'none',
    priority INTEGER NOT NULL DEFAULT 999
  );

  CREATE TABLE IF NOT EXISTS task_dependencies (
    id TEXT PRIMARY KEY,
    blocker_task_id TEXT NOT NULL,
    blocked_task_id TEXT NOT NULL,
    dependency_type TEXT NOT NULL,
    impact_note TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (blocker_task_id) REFERENCES tasks(id) ON DELETE CASCADE,
    FOREIGN KEY (blocked_task_id) REFERENCES tasks(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS decisions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    project TEXT NOT NULL,
    category TEXT NOT NULL,
    owner TEXT NOT NULL,
    status TEXT NOT NULL,
    financial_impact TEXT NOT NULL,
    rationale TEXT NOT NULL,
    linked_task_id TEXT,
    decided_by TEXT,
    decided_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS activity_logs (
    id TEXT PRIMARY KEY,
    actor_name TEXT NOT NULL,
    actor_role TEXT NOT NULL,
    action_type TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    summary TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS meeting_analyses (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    source_type TEXT NOT NULL,
    file_name TEXT,
    focus_lens TEXT NOT NULL,
    provider TEXT NOT NULL,
    summary TEXT NOT NULL,
    key_decisions_json TEXT NOT NULL,
    action_items_json TEXT NOT NULL,
    risks_json TEXT NOT NULL,
    participants_json TEXT NOT NULL,
    follow_ups_json TEXT NOT NULL,
    sentiment TEXT NOT NULL,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS simulation_scenarios (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    scenario_type TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_by TEXT NOT NULL,
    created_by_role TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'saved',
    applied_by TEXT,
    applied_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS simulation_parameters (
    id TEXT PRIMARY KEY,
    scenario_id TEXT NOT NULL,
    target_project TEXT NOT NULL DEFAULT 'all',
    employee_id TEXT,
    absence_start TEXT,
    absence_end TEXT,
    absence_days INTEGER,
    task_id TEXT,
    proposed_owner TEXT,
    proposed_due TEXT,
    proposed_priority INTEGER,
    new_task_title TEXT,
    new_task_hours INTEGER,
    new_task_due TEXT,
    new_task_priority INTEGER,
    params_json TEXT NOT NULL,
    FOREIGN KEY (scenario_id) REFERENCES simulation_scenarios(id) ON DELETE CASCADE,
    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE SET NULL,
    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS simulation_snapshots (
    id TEXT PRIMARY KEY,
    scenario_id TEXT NOT NULL,
    baseline_json TEXT NOT NULL,
    proposed_json TEXT NOT NULL,
    comparison_metrics_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (scenario_id) REFERENCES simulation_scenarios(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_tasks_project_status ON tasks(project, status);
  CREATE INDEX IF NOT EXISTS idx_tasks_owner ON tasks(owner);
  CREATE INDEX IF NOT EXISTS idx_activity_logs_created ON activity_logs(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_task_deps_blocker ON task_dependencies(blocker_task_id);
  CREATE INDEX IF NOT EXISTS idx_task_deps_blocked ON task_dependencies(blocked_task_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
`);

function runPhase2Migrations(): void {
  const depColumns = db.prepare(`PRAGMA table_info(task_dependencies)`).all() as Array<{ name: string }>;
  const hasCreatedBy = depColumns.some((c) => c.name === 'created_by');
  if (!hasCreatedBy) {
    db.exec(`ALTER TABLE task_dependencies ADD COLUMN created_by TEXT NOT NULL DEFAULT 'System'`);
  }

  // Normalize seeded dependency types to Finish-to-Start while preserving gate context in impact_note
  const nonFsDeps = db
    .prepare(`SELECT id, dependency_type, impact_note FROM task_dependencies WHERE dependency_type != 'Finish-to-Start'`)
    .all() as Array<{ id: string; dependency_type: string; impact_note: string }>;
  if (nonFsDeps.length > 0) {
    const updateDep = db.prepare(
      `UPDATE task_dependencies SET dependency_type = 'Finish-to-Start', impact_note = ? WHERE id = ?`
    );
    for (const row of nonFsDeps) {
      const prefix = `[${row.dependency_type}] `;
      const note = row.impact_note.startsWith('[') ? row.impact_note : `${prefix}${row.impact_note}`;
      updateDep.run(note, row.id);
    }
  }

  // Enforce Global Rule 1: only CEO and ADMIN roles exist
  db.exec(`UPDATE users SET role = 'ADMIN' WHERE role NOT IN ('CEO', 'ADMIN')`);

  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_task_deps_unique_pair
      ON task_dependencies(blocker_task_id, blocked_task_id);
    CREATE INDEX IF NOT EXISTS idx_task_deps_blocker
      ON task_dependencies(blocker_task_id);
    CREATE INDEX IF NOT EXISTS idx_task_deps_blocked
      ON task_dependencies(blocked_task_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_owner
      ON tasks(owner);
    CREATE INDEX IF NOT EXISTS idx_tasks_project
      ON tasks(project);
    CREATE INDEX IF NOT EXISTS idx_tasks_status
      ON tasks(status);
    CREATE INDEX IF NOT EXISTS idx_activity_created
      ON activity_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sim_scenarios_created
      ON simulation_scenarios(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_sim_params_scenario
      ON simulation_parameters(scenario_id);
    CREATE INDEX IF NOT EXISTS idx_sim_snapshots_scenario
      ON simulation_snapshots(scenario_id);
  `);
}

runPhase2Migrations();

export function runInTransaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors if transaction already aborted
    }
    throw err;
  }
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function readCsvRows(filePath: string): Record<string, string>[] {
  if (!fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, 'utf-8').trim();
  if (!raw) return [];
  const lines = raw.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]);
  return lines.slice(1).map((line) => {
    const values = parseCsvLine(line);
    const row: Record<string, string> = {};
    headers.forEach((h, idx) => {
      row[h] = values[idx] ?? '';
    });
    return row;
  });
}

export function logActivity(params: {
  actorName: string;
  actorRole: string;
  actionType: string;
  entityType: string;
  entityId: string;
  summary: string;
}): void {
  const id = `ACT-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const createdAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO activity_logs (id, actor_name, actor_role, action_type, entity_type, entity_id, summary, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.actorName,
    params.actorRole,
    params.actionType,
    params.entityType,
    params.entityId,
    params.summary,
    createdAt
  );
}

function seedDatabaseIfEmpty(): void {
  const empCountRow = db.prepare('SELECT COUNT(*) as count FROM employees').get() as { count: number };
  if (empCountRow.count === 0) {
    const teamsCsvPath = path.resolve(process.cwd(), 'public/assets/aistudio/teams_72a9b08f.csv');
    const employees = readCsvRows(teamsCsvPath);
    const insertEmp = db.prepare(
      `INSERT INTO employees (id, name, role, department, capacity, email, availability, delegate_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const emp of employees) {
      let availability = 'available';
      let delegateId: string | null = null;
      if (emp.id === 'EMP-006') {
        availability = 'out-of-office';
        delegateId = 'EMP-005';
      } else if (emp.id === 'EMP-022') {
        availability = 'out-of-office';
        delegateId = 'EMP-021';
      }
      insertEmp.run(
        emp.id,
        emp.name,
        emp.role,
        emp.department,
        Number(emp.capacity) || 40,
        emp.email,
        availability,
        delegateId
      );
    }
  }

  const taskCountRow = db.prepare('SELECT COUNT(*) as count FROM tasks').get() as { count: number };
  if (taskCountRow.count === 0) {
    const tasksCsvPath = path.resolve(process.cwd(), 'public/assets/aistudio/tasks_dc0fc2b8.csv');
    const tasks = readCsvRows(tasksCsvPath);
    const insertTask = db.prepare(
      `INSERT INTO tasks (id, title, project, owner, due, hours, status, risk, approval, approval_impact, approval_status, priority)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const t of tasks) {
      const project = (t.title || '').split(/\s+/)[0] || 'General';
      const needsApproval = t.approval === 'true' ? 1 : 0;
      insertTask.run(
        t.id,
        t.title,
        project,
        t.owner,
        t.due,
        Number(t.hours) || 8,
        t.status || 'on-track',
        t.risk || '',
        needsApproval,
        t.approval_impact || '',
        needsApproval ? 'pending' : 'none',
        Number(t.priority) || 999
      );
    }
  }

  const depCountRow = db.prepare('SELECT COUNT(*) as count FROM task_dependencies').get() as { count: number };
  if (depCountRow.count === 0) {
    const now = new Date().toISOString();
    const deps = [
      ['DEP-001', 'TSK-001', 'TSK-002', 'Hard Blocker', 'Embedding latency fix required before re-indexing shard validation'],
      ['DEP-002', 'TSK-002', 'TSK-009', 'Data Upstream', 'Vector shard telemetry cannot stabilize until shard failure resolved'],
      ['DEP-003', 'TSK-013', 'TSK-015', 'Schema Gate', 'Legacy CRM schema mapping gates automated pipeline stage transitions'],
      ['DEP-004', 'TSK-014', 'TSK-024', 'Launch Gate', 'Deduplication accuracy must clear threshold prior to Nova commercial sign-off'],
      ['DEP-005', 'TSK-025', 'TSK-027', 'Infra Prerequisite', 'AWS VPC peering routing must complete before cross-region RDS replica setup'],
      ['DEP-006', 'TSK-026', 'TSK-035', 'Cutover Gate', 'Kubernetes autoscaling Terraform lock blocks Atlas DNS cutover'],
      ['DEP-007', 'TSK-037', 'TSK-048', 'Release Blocker', 'App resume navigation crash blocks Pulse App Store submission'],
      ['DEP-008', 'TSK-049', 'TSK-060', 'Compliance Gate', 'Statutory payroll tax slab revision required before annual HR sign-off'],
      ['DEP-009', 'TSK-061', 'TSK-072', 'Design Token Gate', 'Dark mode token migration gates Vision v2 design system governance'],
      ['DEP-010', 'TSK-073', 'TSK-083', 'Audit Gate', 'Vulnerability scanner tuning gates SOC2 compliance evidence collection'],
      ['DEP-011', 'TSK-098', 'TSK-108', 'Budget Gate', 'Q1 paid acquisition ROI modeling gates Horizon GTM campaign approval'],
      ['DEP-012', 'TSK-085', 'TSK-096', 'QA Gate', 'Flaky Selenium locator refactoring blocks Mercury v3 framework sign-off'],
    ];
    const insertDep = db.prepare(
      `INSERT INTO task_dependencies (id, blocker_task_id, blocked_task_id, dependency_type, impact_note, created_at, created_by)
       VALUES (?, ?, ?, 'Finish-to-Start', ?, ?, 'System')`
    );
    for (const d of deps) {
      insertDep.run(d[0], d[1], d[2], `[${d[3]}] ${d[4]}`, now);
    }
  }

  const decCountRow = db.prepare('SELECT COUNT(*) as count FROM decisions').get() as { count: number };
  if (decCountRow.count === 0) {
    const now = new Date().toISOString();
    const initialDecisions = [
      {
        id: 'DEC-001',
        title: 'Approve Orion GPU cluster expansion budget ($65k)',
        project: 'Orion',
        category: 'Capital Allocation',
        owner: 'Dr. Aditi Sen',
        status: 'pending',
        financial_impact: '$65,000 Q4 OpEx',
        rationale: 'Resolves 3-day production latency spike on embedding pipeline (TSK-001) and unblocks enterprise search SLA.',
        linked_task_id: 'TSK-001',
        decided_by: null,
        decided_at: null,
      },
      {
        id: 'DEC-002',
        title: 'Authorize Nova legacy client billing schema cutover',
        project: 'Nova',
        category: 'Architecture & Data',
        owner: 'Sunita Rao',
        status: 'pending',
        financial_impact: '$140,000 ARR Retention',
        rationale: 'Resolves 4-day schema mismatch blocking CRM migration and downstream stage automation.',
        linked_task_id: 'TSK-013',
        decided_by: null,
        decided_at: null,
      },
      {
        id: 'DEC-003',
        title: 'Certify Nexus statutory payroll tax slab update',
        project: 'Nexus',
        category: 'Regulatory & Compliance',
        owner: 'Sunita Rao',
        status: 'pending',
        financial_impact: 'Statutory Compliance',
        rationale: 'Mandatory December payroll run compliance sign-off (TSK-049) ahead of month-end close.',
        linked_task_id: 'TSK-049',
        decided_by: null,
        decided_at: null,
      },
      {
        id: 'DEC-004',
        title: 'Approve Sentinel SOC2 audit clearance & scanner exception window',
        project: 'Sentinel',
        category: 'Security Governance',
        owner: 'Manish Gupta',
        status: 'pending',
        financial_impact: 'Enterprise Deal Gate',
        rationale: 'Suppresses verified false-positive alerts (TSK-073) to keep SOC2 attestation evidence on schedule.',
        linked_task_id: 'TSK-073',
        decided_by: null,
        decided_at: null,
      },
      {
        id: 'DEC-005',
        title: 'Approve Horizon Q1 paid acquisition budget allocation',
        project: 'Horizon',
        category: 'Go-To-Market',
        owner: 'Rakesh Verma',
        status: 'pending',
        financial_impact: '$95,000 Q1 Media Spend',
        rationale: 'Unlocks paid acquisition campaign launch (TSK-098) pending finance CAC/ROI guardrail verification.',
        linked_task_id: 'TSK-098',
        decided_by: null,
        decided_at: null,
      },
      {
        id: 'DEC-006',
        title: 'Standardize multi-region AWS failover RPO at 15 minutes',
        project: 'Atlas',
        category: 'Infrastructure',
        owner: 'Vikram Malhotra',
        status: 'approved',
        financial_impact: '$12,000/mo Cross-Region Replication',
        rationale: 'Establishes enterprise disaster recovery SLA prior to Atlas production DNS cutover.',
        linked_task_id: 'TSK-027',
        decided_by: 'Aarav Sharma',
        decided_at: '2026-12-06T14:20:00.000Z',
      },
    ];
    const insertDec = db.prepare(
      `INSERT INTO decisions (id, title, project, category, owner, status, financial_impact, rationale, linked_task_id, decided_by, decided_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const dec of initialDecisions) {
      insertDec.run(
        dec.id,
        dec.title,
        dec.project,
        dec.category,
        dec.owner,
        dec.status,
        dec.financial_impact,
        dec.rationale,
        dec.linked_task_id,
        dec.decided_by,
        dec.decided_at,
        now
      );
    }
  }

  const actCountRow = db.prepare('SELECT COUNT(*) as count FROM activity_logs').get() as { count: number };
  if (actCountRow.count === 0) {
    const events = [
      ['ACT-001', 'Aarav Sharma', 'CEO', 'DECISION_APPROVED', 'decision', 'DEC-006', 'Approved 15-minute multi-region failover RPO for Atlas', '2026-12-06T14:20:00.000Z'],
      ['ACT-002', 'Dr. Aditi Sen', 'AI/ML Research Lead', 'RISK_ESCALATED', 'task', 'TSK-001', 'Escalated GPU cluster bottleneck on Orion embedding pipeline (3d overdue)', '2026-12-07T08:15:00.000Z'],
      ['ACT-003', 'Sunita Rao', 'Senior Controller', 'APPROVAL_REQUESTED', 'task', 'TSK-013', 'Requested CEO sign-off on Nova legacy billing schema cutover', '2026-12-07T10:40:00.000Z'],
      ['ACT-004', 'Vikram Malhotra', 'VP Engineering', 'OOO_DELEGATED', 'employee', 'EMP-006', 'Configured absence coverage: Pooja Patil delegated to Amit Joshi', '2026-12-07T13:05:00.000Z'],
      ['ACT-005', 'Manish Gupta', 'QA Director', 'DEPENDENCY_FLAGGED', 'dependency', 'DEP-010', 'Linked Sentinel scanner tuning (TSK-073) to SOC2 evidence gate (TSK-083)', '2026-12-07T16:30:00.000Z'],
      ['ACT-006', 'Rakesh Verma', 'VP Sales & Growth', 'BUDGET_SUBMITTED', 'decision', 'DEC-005', 'Submitted Q1 paid acquisition model ($95k) for executive review', '2026-12-07T18:10:00.000Z'],
    ];
    const insertAct = db.prepare(
      `INSERT INTO activity_logs (id, actor_name, actor_role, action_type, entity_type, entity_id, summary, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    for (const ev of events) {
      insertAct.run(ev[0], ev[1], ev[2], ev[3], ev[4], ev[5], ev[6], ev[7]);
    }
  }

  const mtgCountRow = db.prepare('SELECT COUNT(*) as count FROM meeting_analyses').get() as { count: number };
  if (mtgCountRow.count === 0) {
    const insertMtg = db.prepare(
      `INSERT INTO meeting_analyses (id, title, source_type, file_name, focus_lens, provider, summary, key_decisions_json, action_items_json, risks_json, participants_json, follow_ups_json, sentiment, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    insertMtg.run(
      'MTG-001',
      'Q4 Infrastructure & Orion Latency War Room',
      'transcript',
      null,
      'Executive Brief',
      'Seeded Executive Archive',
      'Engineering and AI leadership reviewed the 3-day embedding latency spike on Orion and Terraform state lock blockers on Atlas. Consensus reached to prioritize GPU cluster burst capacity while freezing non-critical dashboard work until December 10.',
      JSON.stringify([
        'Request $65k emergency GPU cluster burst budget for Orion embedding pipeline.',
        'Freeze non-critical UI polish tasks on Orion until shard failure root cause is closed.',
      ]),
      JSON.stringify([
        { task: 'Provision temporary A100 burst node pool pending CEO budget sign-off', owner: 'Dr. Aditi Sen', priority: 'P0', deadline: 'Dec 09' },
        { task: 'Clear Terraform state lock and verify EKS autoscaling policy', owner: 'Tanvi Joshi', priority: 'P1', deadline: 'Dec 08' },
        { task: 'Re-run cross-region RDS latency benchmark after VPC peering fix', owner: 'Rohan Deshmukh', priority: 'P1', deadline: 'Dec 10' },
      ]),
      JSON.stringify([
        'Production search accuracy remains degraded until TSK-002 shard failure resolves.',
        'Atlas RDS replica setup risks slipping past Dec 10 cutover window.',
      ]),
      JSON.stringify(['Aarav Sharma', 'Vikram Malhotra', 'Dr. Aditi Sen', 'Tanvi Joshi', 'Rohan Deshmukh']),
      JSON.stringify([
        'Confirm whether $65k GPU spend hits Q4 CapEx or OpEx envelope.',
        'Schedule 48-hour post-cutover reliability checkpoint.',
      ]),
      'Urgent / Focused',
      'Aarav Sharma',
      '2026-12-07T15:00:00.000Z'
    );
  }
}

seedDatabaseIfEmpty();
