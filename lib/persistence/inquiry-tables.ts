import { applySchemaMigrations } from '@openmaic/storage/pg-migrations';
import type { Queryable } from '@openmaic/storage/document/pg';

/**
 * Inquiry store: tasks, sessions, the append-only event log, and the
 * projections reports and the teacher view read from.
 *
 * The domain state is event-sourced (lib/inquiry/domain/state.ts); `state` is
 * the folded snapshot for fast reads, while `inquiry_events` stays the source
 * of truth. `revision` is the compare-and-swap token the API layer uses
 * (plan §3.10) — it lives here, not in the domain state, so event replay stays
 * byte-identical.
 */
export const INQUIRY_MIGRATIONS = {
  store: 'inquiry',
  migrations: [
    {
      version: 1,
      name: 'inquiry-core',
      transaction: true,
      up: `
CREATE TABLE inquiry_tasks (
 id TEXT PRIMARY KEY,
 key TEXT NOT NULL UNIQUE,
 name TEXT NOT NULL,
 grade TEXT NOT NULL,
 version TEXT NOT NULL,
 goals JSONB NOT NULL,
 concepts JSONB NOT NULL,
 knowledge JSONB NOT NULL,
 intro JSONB,
 materials JSONB NOT NULL,
 liquids JSONB NOT NULL,
 safety JSONB NOT NULL,
 phases JSONB NOT NULL,
 rubric JSONB,
 published BOOLEAN NOT NULL DEFAULT false,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE inquiry_studies (
 id TEXT PRIMARY KEY,
 task_id TEXT NOT NULL REFERENCES inquiry_tasks(id),
 owner_id TEXT NOT NULL,
 learner_key TEXT NOT NULL,
 state JSONB NOT NULL,
 status TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 0,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX inquiry_studies_owner_idx ON inquiry_studies(owner_id, task_id);
CREATE INDEX inquiry_studies_learner_idx ON inquiry_studies(learner_key);

CREATE TABLE inquiry_events (
 study_id TEXT NOT NULL REFERENCES inquiry_studies(id) ON DELETE CASCADE,
 sequence INTEGER NOT NULL,
 event JSONB NOT NULL,
 recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(study_id, sequence)
);

CREATE TABLE inquiry_commands (
 study_id TEXT NOT NULL REFERENCES inquiry_studies(id) ON DELETE CASCADE,
 command_id TEXT NOT NULL,
 result JSONB,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(study_id, command_id)
);

CREATE TABLE inquiry_evidence (
 id BIGSERIAL PRIMARY KEY,
 study_id TEXT NOT NULL REFERENCES inquiry_studies(id) ON DELETE CASCADE,
 phase TEXT NOT NULL,
 kind TEXT NOT NULL,
 actor TEXT NOT NULL,
 detail JSONB NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX inquiry_evidence_study_idx ON inquiry_evidence(study_id, id);

CREATE TABLE inquiry_experiments (
 id TEXT PRIMARY KEY,
 study_id TEXT NOT NULL REFERENCES inquiry_studies(id) ON DELETE CASCADE,
 trial_no INTEGER NOT NULL,
 material_id TEXT NOT NULL,
 liquid_id TEXT NOT NULL,
 source TEXT NOT NULL,
 params JSONB NOT NULL,
 result JSONB NOT NULL,
 derived_from JSONB,
 superseded BOOLEAN NOT NULL DEFAULT false,
 created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(study_id, id)
);
CREATE INDEX inquiry_experiments_study_idx ON inquiry_experiments(study_id, trial_no);

CREATE TABLE inquiry_evaluations (
 id TEXT PRIMARY KEY,
 study_id TEXT NOT NULL REFERENCES inquiry_studies(id) ON DELETE CASCADE,
 phase TEXT NOT NULL,
 kind TEXT NOT NULL,
 rubric JSONB,
 verdict JSONB NOT NULL,
 evidence_refs JSONB,
 derived_from JSONB,
 superseded BOOLEAN NOT NULL DEFAULT false,
 created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX inquiry_evaluations_study_idx ON inquiry_evaluations(study_id, phase);

CREATE TABLE inquiry_reports (
 study_id TEXT PRIMARY KEY REFERENCES inquiry_studies(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL,
 status TEXT NOT NULL,
 document JSONB,
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);`,
    },
    {
      version: 2,
      name: 'task-definition',
      // The canonical task config (phases, hint templates, materials, review
      // provenance) as one JSONB document; the individual columns stay for
      // listing queries. Seeded from lib/inquiry/tasks/*.
      transaction: true,
      up: 'ALTER TABLE inquiry_tasks ADD COLUMN definition JSONB;',
    },
    {
      version: 3,
      name: 'study-creation-command',
      // Idempotent study creation: a retried create command finds the study it
      // already made instead of creating a second one.
      transaction: true,
      up: `
ALTER TABLE inquiry_studies ADD COLUMN creation_command_id TEXT;
CREATE UNIQUE INDEX inquiry_studies_creation_cmd
  ON inquiry_studies(owner_id, creation_command_id)
  WHERE creation_command_id IS NOT NULL;`,
    },
    {
      version: 4,
      name: 'evaluation-reports-and-review',
      transaction: true,
      up: `
ALTER TABLE inquiry_tasks ADD COLUMN review JSONB;
ALTER TABLE inquiry_reports
  ADD COLUMN study_revision INTEGER,
  ADD COLUMN evaluation_version TEXT;
CREATE TABLE inquiry_report_versions (
 study_id TEXT NOT NULL REFERENCES inquiry_studies(id) ON DELETE CASCADE,
 revision INTEGER NOT NULL,
 evaluation_version TEXT NOT NULL,
 study_revision INTEGER NOT NULL,
 status TEXT NOT NULL,
 document JSONB NOT NULL,
 generated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY (study_id, revision)
);`,
    },
    {
      version: 5,
      name: 'scope-projection-keys',
      // Deterministic evaluation ids (e.g. a completion-time soft check) are
      // only unique within a study; the projection key must say so too.
      transaction: true,
      up: `
ALTER TABLE inquiry_evaluations DROP CONSTRAINT inquiry_evaluations_pkey;
ALTER TABLE inquiry_evaluations ADD PRIMARY KEY (study_id, id);
ALTER TABLE inquiry_experiments DROP CONSTRAINT inquiry_experiments_study_id_id_key;
ALTER TABLE inquiry_experiments DROP CONSTRAINT inquiry_experiments_pkey;
ALTER TABLE inquiry_experiments ADD PRIMARY KEY (study_id, id);`,
    },
    {
      version: 6,
      name: 'task-generation',
      // Student-initiated tasks: an AI-generated definition lives in a draft
      // (versioned, owner-scoped) until the student confirms it, at which
      // point it becomes a personal row in inquiry_tasks (owner_id set).
      transaction: true,
      up: `
ALTER TABLE inquiry_tasks ADD COLUMN owner_id TEXT;
CREATE TABLE inquiry_task_drafts (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  original_question TEXT NOT NULL,
  refined_question TEXT,
  definition JSONB NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'draft',
  feedback TEXT,
  confirmed_study_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX inquiry_task_drafts_owner_idx
  ON inquiry_task_drafts(owner_id, updated_at DESC);`,
    },
    {
      version: 7,
      name: 'task-generation-lifecycle',
      // P5-A-2: the draft now carries a generation lifecycle. `definition` is
      // nullable so the original question can be persisted BEFORE the slow
      // model call; only a fully validated result may reach status='ready'.
      // The lease is held by the in-request executor, not a durable worker.
      transaction: true,
      up: `
ALTER TABLE inquiry_task_drafts ALTER COLUMN definition DROP NOT NULL;
ALTER TABLE inquiry_task_drafts ADD COLUMN generation_status TEXT NOT NULL DEFAULT 'ready';
ALTER TABLE inquiry_task_drafts ADD COLUMN generation_step TEXT;
ALTER TABLE inquiry_task_drafts ADD COLUMN attempt_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE inquiry_task_drafts ADD COLUMN idempotency_key TEXT;
ALTER TABLE inquiry_task_drafts ADD COLUMN safe_error_code TEXT;
ALTER TABLE inquiry_task_drafts ADD COLUMN lease_owner TEXT;
ALTER TABLE inquiry_task_drafts ADD COLUMN lease_expires_at TIMESTAMPTZ;
ALTER TABLE inquiry_task_drafts ADD COLUMN started_at TIMESTAMPTZ;
ALTER TABLE inquiry_task_drafts ADD COLUMN finished_at TIMESTAMPTZ;
ALTER TABLE inquiry_task_drafts ADD COLUMN schema_version INTEGER NOT NULL DEFAULT 1;
CREATE UNIQUE INDEX inquiry_task_drafts_idempotency_idx
  ON inquiry_task_drafts(owner_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX inquiry_task_drafts_recovery_idx
  ON inquiry_task_drafts(owner_id, generation_status, updated_at DESC);

CREATE TABLE inquiry_generation_events (
  draft_id TEXT NOT NULL REFERENCES inquiry_task_drafts(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  type TEXT NOT NULL,
  status TEXT,
  attempt INTEGER NOT NULL DEFAULT 0,
  safe_error_code TEXT,
  payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (draft_id, seq)
);`,
    },
    {
      version: 8,
      name: 'evaluation-runs',
      // P5-A-4: evaluation is now an auditable, repeatable run independent of
      // reports. A frozen evidence snapshot may feed many runs; a run may be
      // research-only (no report, no review change). Nothing here rewrites the
      // P4 scoring logic or historical reports; legacy rows are labelled.
      transaction: true,
      up: `
CREATE TABLE inquiry_evidence_snapshots (
  id TEXT PRIMARY KEY,
  study_id TEXT NOT NULL REFERENCES inquiry_studies(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  study_revision INTEGER NOT NULL,
  schema_version TEXT NOT NULL,
  payload JSONB NOT NULL,
  input_snapshot_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX inquiry_evidence_snapshots_study_idx
  ON inquiry_evidence_snapshots(study_id, created_at DESC);

CREATE TABLE inquiry_evaluation_runs (
  id TEXT PRIMARY KEY,
  study_id TEXT NOT NULL REFERENCES inquiry_studies(id) ON DELETE CASCADE,
  snapshot_id TEXT NOT NULL REFERENCES inquiry_evidence_snapshots(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL,
  status TEXT NOT NULL,
  evaluation_mode TEXT NOT NULL,
  purpose TEXT NOT NULL,
  evaluation_version TEXT,
  rubric_version TEXT,
  rule_version TEXT,
  semantic_prompt_version TEXT,
  semantic_output_schema_version TEXT,
  evidence_schema_version TEXT,
  merge_strategy_version TEXT,
  engine_version TEXT,
  rubric_snapshot JSONB,
  rule_definitions JSONB,
  model_provider TEXT,
  model_name TEXT,
  model_string TEXT,
  model_configuration JSONB,
  semantic_trace JSONB,
  rule_results JSONB,
  semantic_results JSONB,
  merged_results JSONB,
  evidence_refs JSONB,
  input_snapshot_hash TEXT NOT NULL,
  output_snapshot_hash TEXT,
  error_code TEXT,
  fallback_reason TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  report_revision INTEGER,
  metadata_completeness TEXT NOT NULL DEFAULT 'complete'
);
CREATE INDEX inquiry_evaluation_runs_study_idx
  ON inquiry_evaluation_runs(study_id, created_at DESC);
CREATE INDEX inquiry_evaluation_runs_snapshot_idx
  ON inquiry_evaluation_runs(snapshot_id);
CREATE INDEX inquiry_evaluation_runs_owner_idx
  ON inquiry_evaluation_runs(owner_id, created_at DESC);`,
    },
    {
      version: 9,
      name: 'study-home-visibility',
      up: `CREATE TABLE inquiry_study_visibility (
        study_id TEXT PRIMARY KEY REFERENCES inquiry_studies(id) ON DELETE CASCADE,
        removed BOOLEAN NOT NULL
      );`,
    },
  ],
};

export const ensureInquirySchema = (db: Queryable) => applySchemaMigrations(db, INQUIRY_MIGRATIONS);
