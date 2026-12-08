# Naiku Technologies — CEO Command Centre

An executive operations, dependency intelligence, and simulation workspace built for startup and mid-market leadership teams to monitor cross-project execution, unblock critical paths, model operational changes safely, and turn unstructured transcripts or documents into structured decisions and tasks.

---

## 1. The Problem

As technology organizations scale across multiple concurrent initiatives, executive visibility breaks down across fragmented tools:

- **Blind spots across interconnected deliverables**: Overdue or at-risk tasks silently stall downstream launches, compliance audits, and infrastructure cutovers because task dependencies are buried in spreadsheets or chat threads.
- **No safe way to test operational trade-offs**: When a key engineer goes out of office, a deadline slips, or urgent scope arrives, leaders lack a real-data sandbox to see who becomes overloaded or which downstream deadlines break before committing changes.
- **Unstructured decision debt**: Strategic meetings, PDFs, and Slack/board notes contain critical decisions, owners, and deadlines that rarely make it into live tracking systems with an auditable trail.
- **Role sprawl vs. operational governance**: Executive tools either give everyone unrestricted edit access or slow teams down with complex permission trees.

---

## 2. Chosen Vertical

**Enterprise SaaS / Executive Operations & AI-Assisted Engineering Governance**

Specifically modeled for a multi-initiative software & AI product company (**Naiku Technologies**, spanning 10 active programs—`Orion`, `Nova`, `Atlas`, `Pulse`, `Nexus`, `Vision`, `Sentinel`, `Mercury`, `Horizon`, `Zenith`—and 40 personnel across Engineering, AI/ML, Product & Project, Design & UX, Quality Assurance, Sales & Marketing, and Operations & Finance).

---

## 3. Solution

The **Naiku Technologies CEO Command Centre** unifies live operational telemetry, dependency graph analysis, non-destructive What-If simulation, and AI-powered document/workspace intelligence in a single full-stack application:

- **CEO Daily Operations Brief**: Real-time KPI strip, 10-program health matrix, overdue/at-risk queue, one-click owner reassignment, and CEO sign-off workflow.
- **Project Dependency Tracker**:
  - Interactive topological SVG dependency graph with project/state filters and task details drawer.
  - Strict Finish-to-Start validation preventing self-dependencies, duplicate links, nonexistent tasks, and multi-hop circular dependency chains (BFS cycle detection).
  - Dynamic blocked-status computation: completing a prerequisite automatically unblocks downstream tasks without mutating their actual task status.
  - Organization-wide vs. operational risk views highlighting blocked tasks, overdue prerequisites, downstream delay cascades, and multi-blocked projects.
- **What-If Business Simulator**:
  - Interactive simulation sandbox backed by real SQLite roster (`40` employees) and deliverable (`120` tasks) data—live operations remain untouched until explicitly applied.
  - Supports **5 scenario models**: Employee Leave / Unavailability (with ranked reassignment candidates), Task Reassignment, Deadline Change (with Finish-to-Start conflict detection), Add New Task, and Priority Reprioritization.
  - Persists saved scenarios + parameter/snapshot records in SQLite, supports multi-scenario side-by-side comparison, and gates live application behind an explicit preview + confirmation modal and server-side RBAC checks.
- **Smart Meeting Intelligence & AI Document Summarizer**:
  - Parses pasted transcripts and uploaded files (`.txt`, `.md`, `.csv`, `.json`, `.pdf`) via `multer` into structured executive summaries, key decisions, action items, risks, participants, and follow-up questions.
  - Persists analyses to SQLite and allows promoting extracted action items directly into tracked tasks.
- **Ask Your Workspace AI**: Conversational executive assistant grounded in a live snapshot of SQLite tasks, employee capacities, pending approvals, decisions, and critical-path dependencies.
- **Executive Decision Register, Activity Timeline & Team RBAC**: Auditable governance ledger, immutable activity log, OOO delegation handoffs, and strict two-role access control (`CEO` and `ADMIN`).

---

## 4. Approach

1. **Single Source of Truth in SQLite**: Built on Node.js built-in `node:sqlite` (`DatabaseSync`) with WAL mode, foreign keys, indexes, and explicit `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK` transactions (`server/db.ts`) seeded from real team (`teams_72a9b08f.csv`) and task (`tasks_dc0fc2b8.csv`) datasets.
2. **Server-Enforced Two-Role RBAC (`CEO` & `ADMIN`)**:
   - Managers and employees exist strictly as operational team records (`employees` table), not authenticated login roles.
   - `CEO` holds organization-wide visibility, RBAC user provisioning, full dependency deletion, and live application of executive simulator changes (`new_task`, `priority_change`, and approval-gated deliverables).
   - `ADMIN` holds operational management permissions (creating/editing operational dependencies, deleting Admin-created links, running/saving/comparing simulations, and applying non-approval operational reassignments/deadline shifts).
3. **Deterministic Graph & Simulation Math + Grounded AI**:
   - Dependency cycle checks, blocked states, capacity utilization percentages, and schedule conflicts are computed deterministically on the backend—never fabricated by an LLM.
   - AI features (`server/ai.ts`) support Groq (`llama-3.3-70b-versatile`) when `GROQ_API_KEY` is configured with automatic fallback and retry handling on Gemini (`gemini-4-hydrogen` / `gemini-3.1-flash-lite`) via `@google/genai`, ensuring structured JSON outputs grounded strictly in database records or uploaded files.
4. **Hackathon-Friendly Demo Access**: Provides a 1-click **Demo CEO Login** (`POST /api/auth/demo-login`) alongside standard `scrypt`-hashed credential login and SHA-256 bearer sessions stored strictly in browser memory.

---

## 5. Technology Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4 (`@tailwindcss/vite`), Lucide React (`lucide-react`), Motion (`motion`) |
| **Backend** | Node.js 22, Express 4 (`express`), `tsx`, Multer (`multer` for multipart document uploads) |
| **Database** | SQLite via Node.js native `node:sqlite` (`DatabaseSync`) with WAL mode, FKs, and transactional writes |
| **AI Integration** | `@google/genai` (`gemini-4-hydrogen`, `gemini-3.1-flash-lite`) & Groq REST API (`llama-3.3-70b-versatile`) |
| **Auth & Security** | Node `crypto` (`scryptSync` password hashing, `timingSafeEqual`, SHA-256 session tokens), server-side RBAC middleware |

---

## 6. Assumptions

1. **Two Authenticated Roles Only**: Only `CEO` and `ADMIN` authenticate into the Command Centre; all other staff (managers, leads, engineers, analysts) are modeled as `employees` roster records for capacity and task ownership tracking.
2. **Weekly Capacity Baseline**: Each team member defaults to a `40`-hour weekly capacity baseline (`employees.capacity`), and utilization percentages are derived directly from assigned task hours divided by available capacity.
3. **Finish-to-Start Dependencies**: Phase 2 models `Finish-to-Start` dependencies exclusively (a successor task is dynamically marked blocked until all direct prerequisites reach `completed` status).
4. **Sprint Calendar Window**: Seeded deliverable due dates (`Dec 04`–`Dec 30`) and simulated date inputs resolve against the active Q4/Q1 sprint calendar (Nov/Dec 2026 and Jan+ 2027) for deterministic schedule conflict calculations.
5. **AI Provider Configuration**: AI features (`Ask Workspace AI` and `Smart Meeting Intelligence`) require either `GROQ_API_KEY` or `GEMINI_API_KEY` configured in the server environment; non-AI operational modules (Daily Brief, Dependencies, What-If Simulator, Decision Register, Timeline, Team & Access) operate deterministically without external API calls.
6. **Hackathon Demo Mode**: A 1-click Demo CEO Login is intentionally enabled on the sign-in screen so evaluators can test full CEO capabilities immediately without manual account bootstrapping, while custom `ADMIN` accounts can be provisioned via `Team & Access` to verify role boundaries.

---

## Running Locally

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables (optional AI keys in .env)
cp .env.example .env

# 3. Start full-stack Express + Vite server on port 3000
npm run dev

# 4. Run automated unit and API integration tests (isolated temp SQLite DB)
npm test

# 5. Type-check and build for production
npm run lint
npm run build
```
