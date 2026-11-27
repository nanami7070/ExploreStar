/**
 * P5-A-4: persistence for evidence snapshots and immutable evaluation runs.
 *
 * A run is append-only: `createEvaluationRun` inserts once; only `finalize`
 * may fill outcome fields, and only while the run is still in a
 * non-terminal state. Historical runs are never overwritten — repeat
 * evaluations insert a NEW row with a new id against the SAME snapshot.
 */
import { randomUUID } from 'node:crypto';

import type { InquiryQueryable } from './db';
import { InquiryStoreError } from './store';

export type EvaluationMode = 'rule_only' | 'hybrid';
export type EvaluationPurpose = 'production' | 'research';
export type EvaluationRunStatus = 'pending' | 'running' | 'completed' | 'partial' | 'failed';
export type MetadataCompleteness = 'complete' | 'legacy' | 'metadata_incomplete';

const RUN_COLUMNS = `
  id, study_id, snapshot_id, owner_id, status, evaluation_mode, purpose,
  evaluation_version, rubric_version, rule_version, semantic_prompt_version,
  semantic_output_schema_version, evidence_schema_version, merge_strategy_version,
  engine_version, rubric_snapshot, rule_definitions, model_provider, model_name,
  model_string, model_configuration, semantic_trace, rule_results, semantic_results,
  merged_results, evidence_refs, input_snapshot_hash, output_snapshot_hash,
  error_code, fallback_reason, started_at, finished_at, created_at, report_revision,
  metadata_completeness`;

export interface EvaluationRunRow {
  id: string;
  studyId: string;
  snapshotId: string;
  ownerId: string;
  status: EvaluationRunStatus;
  evaluationMode: EvaluationMode;
  purpose: EvaluationPurpose;
  evaluationVersion: string | null;
  rubricVersion: string | null;
  ruleVersion: string | null;
  semanticPromptVersion: string | null;
  semanticOutputSchemaVersion: string | null;
  evidenceSchemaVersion: string | null;
  mergeStrategyVersion: string | null;
  engineVersion: string | null;
  rubricSnapshot: unknown | null;
  ruleDefinitions: unknown | null;
  modelProvider: string | null;
  modelName: string | null;
  modelString: string | null;
  modelConfiguration: unknown | null;
  semanticTrace: unknown | null;
  ruleResults: unknown | null;
  semanticResults: unknown | null;
  mergedResults: unknown | null;
  evidenceRefs: unknown | null;
  inputSnapshotHash: string;
  outputSnapshotHash: string | null;
  errorCode: string | null;
  fallbackReason: string | null;
  startedAt: string;
  finishedAt: string | null;
  createdAt: string;
  reportRevision: number | null;
  metadataCompleteness: MetadataCompleteness;
}

function mapRun(row: Record<string, unknown>): EvaluationRunRow {
  const json = (value: unknown): unknown | null => {
    if (value === null || value === undefined) return null;
    if (typeof value === 'string') {
      try {
        return JSON.parse(value) as unknown;
      } catch {
        return value;
      }
    }
    return value;
  };
  return {
    id: String(row.id),
    studyId: String(row.study_id),
    snapshotId: String(row.snapshot_id),
    ownerId: String(row.owner_id),
    status: row.status as EvaluationRunStatus,
    evaluationMode: row.evaluation_mode as EvaluationMode,
    purpose: row.purpose as EvaluationPurpose,
    evaluationVersion: (row.evaluation_version as string) ?? null,
    rubricVersion: (row.rubric_version as string) ?? null,
    ruleVersion: (row.rule_version as string) ?? null,
    semanticPromptVersion: (row.semantic_prompt_version as string) ?? null,
    semanticOutputSchemaVersion: (row.semantic_output_schema_version as string) ?? null,
    evidenceSchemaVersion: (row.evidence_schema_version as string) ?? null,
    mergeStrategyVersion: (row.merge_strategy_version as string) ?? null,
    engineVersion: (row.engine_version as string) ?? null,
    rubricSnapshot: json(row.rubric_snapshot),
    ruleDefinitions: json(row.rule_definitions),
    modelProvider: (row.model_provider as string) ?? null,
    modelName: (row.model_name as string) ?? null,
    modelString: (row.model_string as string) ?? null,
    modelConfiguration: json(row.model_configuration),
    semanticTrace: json(row.semantic_trace),
    ruleResults: json(row.rule_results),
    semanticResults: json(row.semantic_results),
    mergedResults: json(row.merged_results),
    evidenceRefs: json(row.evidence_refs),
    inputSnapshotHash: String(row.input_snapshot_hash),
    outputSnapshotHash: (row.output_snapshot_hash as string) ?? null,
    errorCode: (row.error_code as string) ?? null,
    fallbackReason: (row.fallback_reason as string) ?? null,
    startedAt: String(row.started_at),
    finishedAt: (row.finished_at as string) ?? null,
    createdAt: String(row.created_at),
    reportRevision: (row.report_revision as number) ?? null,
    metadataCompleteness: (row.metadata_completeness as MetadataCompleteness) ?? 'complete',
  };
}

export interface CreateSnapshotInput {
  studyId: string;
  ownerId: string;
  snapshotId?: string;
  studyRevision: number;
  schemaVersion: string;
  payload: unknown;
  /** Hash of the canonical snapshot core; computed by the caller. */
  inputSnapshotHash: string;
  createdAt?: string;
}

export async function saveEvidenceSnapshot(
  db: InquiryQueryable,
  input: CreateSnapshotInput,
): Promise<string> {
  // Content-addressed by (study, input hash): the same evidence may be
  // evaluated many times against ONE frozen snapshot. A concurrent insert
  // losing a race is fine — both callers then use the same existing id.
  const existing = await db.query(
    `SELECT id FROM inquiry_evidence_snapshots
     WHERE study_id = $1 AND input_snapshot_hash = $2 ORDER BY created_at LIMIT 1`,
    [input.studyId, input.inputSnapshotHash],
  );
  if (existing.rows[0]) return String(existing.rows[0]!.id);
  const id = input.snapshotId ?? randomUUID();
  await db.query(
    `INSERT INTO inquiry_evidence_snapshots
       (id, study_id, owner_id, study_revision, schema_version, payload, input_snapshot_hash, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7, COALESCE($8, now()))
     ON CONFLICT DO NOTHING`,
    [
      id,
      input.studyId,
      input.ownerId,
      input.studyRevision,
      input.schemaVersion,
      JSON.stringify(input.payload),
      input.inputSnapshotHash,
      input.createdAt ?? null,
    ],
  );
  return id;
}

export async function loadEvidenceSnapshot(
  db: InquiryQueryable,
  snapshotId: string,
  ownerId?: string,
): Promise<Record<string, unknown> | null> {
  const result = ownerId
    ? await db.query(
        `SELECT * FROM inquiry_evidence_snapshots WHERE id = $1 AND owner_id = $2`,
        [snapshotId, ownerId],
      )
    : await db.query(`SELECT * FROM inquiry_evidence_snapshots WHERE id = $1`, [snapshotId]);
  const row = result.rows[0];
  if (!row) return null;
  const value = row.payload;
  return (typeof value === 'string' ? JSON.parse(value) : value) as Record<string, unknown>;
}

export interface CreateRunInput {
  studyId: string;
  snapshotId: string;
  ownerId: string;
  evaluationMode: EvaluationMode;
  purpose: EvaluationPurpose;
  evaluationVersion: string;
  rubricVersion: string;
  ruleVersion: string;
  semanticPromptVersion: string;
  semanticOutputSchemaVersion: string;
  evidenceSchemaVersion: string;
  mergeStrategyVersion: string;
  engineVersion: string;
  rubricSnapshot: unknown;
  ruleDefinitions: unknown;
  modelProvider: string | null;
  modelName: string | null;
  modelString: string | null;
  modelConfiguration: unknown;
  inputSnapshotHash: string;
  startedAt?: string;
}

/** Insert one run in `running` state. A duplicate id returns CONFLICT. */
export async function createEvaluationRun(
  db: InquiryQueryable,
  input: CreateRunInput,
  runId: string = randomUUID(),
): Promise<string> {
  await db.query(
    `INSERT INTO inquiry_evaluation_runs (
       id, study_id, snapshot_id, owner_id, status, evaluation_mode, purpose,
       evaluation_version, rubric_version, rule_version, semantic_prompt_version,
       semantic_output_schema_version, evidence_schema_version, merge_strategy_version,
       engine_version, rubric_snapshot, rule_definitions, model_provider, model_name,
       model_string, model_configuration, input_snapshot_hash, started_at
     ) VALUES (
       $1,$2,$3,$4,'running',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,
       COALESCE($22, now())
     )`,
    [
      runId,
      input.studyId,
      input.snapshotId,
      input.ownerId,
      input.evaluationMode,
      input.purpose,
      input.evaluationVersion,
      input.rubricVersion,
      input.ruleVersion,
      input.semanticPromptVersion,
      input.semanticOutputSchemaVersion,
      input.evidenceSchemaVersion,
      input.mergeStrategyVersion,
      input.engineVersion,
      JSON.stringify(input.rubricSnapshot),
      JSON.stringify(input.ruleDefinitions),
      input.modelProvider,
      input.modelName,
      input.modelString,
      JSON.stringify(input.modelConfiguration),
      input.inputSnapshotHash,
      input.startedAt ?? null,
    ],
  );
  return runId;
}

export interface FinalizeRunInput {
  runId: string;
  status: EvaluationRunStatus;
  semanticTrace: unknown;
  ruleResults: unknown;
  semanticResults: unknown;
  mergedResults: unknown;
  evidenceRefs: unknown;
  outputSnapshotHash: string;
  errorCode?: string | null;
  fallbackReason?: string | null;
  finishedAt?: string;
}

/** Finalize a non-terminal run. Terminal rows are immutable. */
export async function finalizeEvaluationRun(
  db: InquiryQueryable,
  input: FinalizeRunInput,
): Promise<EvaluationRunRow> {
  const current = await db.query(
    `SELECT status FROM inquiry_evaluation_runs WHERE id = $1`,
    [input.runId],
  );
  const existing = current.rows[0];
  if (!existing) throw new InquiryStoreError('NOT_FOUND', 'evaluation run not found');
  if (!['pending', 'running'].includes(String(existing.status))) {
    throw new InquiryStoreError('CONFLICT', 'terminal evaluation run is immutable');
  }
  const result = await db.query(
    `UPDATE inquiry_evaluation_runs SET
       status = $2, semantic_trace = $3, rule_results = $4, semantic_results = $5,
       merged_results = $6, evidence_refs = $7, output_snapshot_hash = $8,
       error_code = $9, fallback_reason = $10,
       finished_at = COALESCE($11, now())
     WHERE id = $1
     RETURNING ${RUN_COLUMNS}`,
    [
      input.runId,
      input.status,
      JSON.stringify(input.semanticTrace ?? null),
      JSON.stringify(input.ruleResults ?? null),
      JSON.stringify(input.semanticResults ?? null),
      JSON.stringify(input.mergedResults ?? null),
      JSON.stringify(input.evidenceRefs ?? null),
      input.outputSnapshotHash,
      input.errorCode ?? null,
      input.fallbackReason ?? null,
      input.finishedAt ?? null,
    ],
  );
  return mapRun(result.rows[0]!);
}

/** Mark a run failed on an unexpected error (still only from a live state). */
export async function failEvaluationRun(
  db: InquiryQueryable,
  runId: string,
  errorCode: string,
  fallbackReason: string,
): Promise<void> {
  try {
    await finalizeEvaluationRun(db, {
      runId,
      status: 'failed',
      semanticTrace: null,
      ruleResults: null,
      semanticResults: null,
      mergedResults: null,
      evidenceRefs: null,
      outputSnapshotHash: '',
      errorCode,
      fallbackReason,
    });
  } catch {
    // Best-effort: never mask the original error; a stuck run is visible in
    // the list with status='running' and can be reconciled later.
  }
}

/** Link a report revision to a completed production run (idempotent). */
export async function linkRunToReport(
  db: InquiryQueryable,
  runId: string,
  reportRevision: number,
): Promise<void> {
  await db.query(
    `UPDATE inquiry_evaluation_runs SET report_revision = $2
     WHERE id = $1 AND report_revision IS NULL`,
    [runId, reportRevision],
  );
}

export async function getEvaluationRun(
  db: InquiryQueryable,
  runId: string,
  ownerId?: string,
): Promise<EvaluationRunRow | null> {
  const result = ownerId
    ? await db.query(`SELECT ${RUN_COLUMNS} FROM inquiry_evaluation_runs WHERE id = $1 AND owner_id = $2`, [runId, ownerId])
    : await db.query(`SELECT ${RUN_COLUMNS} FROM inquiry_evaluation_runs WHERE id = $1`, [runId]);
  return result.rows[0] ? mapRun(result.rows[0]!) : null;
}

export interface ListRunsOptions {
  studyId?: string;
  snapshotId?: string;
  ownerId?: string;
  limit?: number;
}

export async function listEvaluationRuns(
  db: InquiryQueryable,
  options: ListRunsOptions = {},
): Promise<EvaluationRunRow[]> {
  const clauses: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown) => {
    params.push(value);
    clauses.push(sql.replace('?', `$${params.length}`));
  };
  if (options.studyId) add('study_id = ?', options.studyId);
  if (options.snapshotId) add('snapshot_id = ?', options.snapshotId);
  if (options.ownerId) add('owner_id = ?', options.ownerId);
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
  params.push(limit);
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const result = await db.query(
    `SELECT ${RUN_COLUMNS} FROM inquiry_evaluation_runs ${where} ORDER BY created_at DESC LIMIT $${params.length}`,
    params,
  );
  return result.rows.map(mapRun);
}
