/**
 * P5-A-4 orchestration: run one evaluation against a frozen evidence snapshot
 * and archive everything, without touching the study, its revision, the
 * report, or the teacher review.
 *
 * Production report generation calls `runEvaluation` then links the run to
 * the report revision. Research calls it with purpose='research' and never
 * links to a report — this is the isolation boundary.
 */
import { randomUUID } from 'node:crypto';

import { evaluateInquiry } from '@/lib/inquiry/evaluation/evaluate';
import { buildInquiryReport, REPORT_EVALUATION_VERSION } from '@/lib/inquiry/evaluation/report';
import { evaluateRules } from '@/lib/inquiry/evaluation/rules';
import {
  createSemanticTrace,
  type SemanticEvaluator,
  type SemanticTrace,
} from '@/lib/inquiry/evaluation/semantic';
import {
  buildEvidenceSnapshot,
  evidenceSnapshotHash,
  type EvidenceSnapshot,
} from '@/lib/inquiry/evaluation/snapshot';
import type { EvaluationBundle } from '@/lib/inquiry/evaluation/types';
import {
  EVALUATION_ENGINE_VERSION,
  MERGE_STRATEGY_VERSION,
  RUBRIC_VERSION,
  RULES_VERSION,
  contentHash,
  RULE_DEFINITIONS,
  rubricSnapshot,
} from '@/lib/inquiry/evaluation/versions';

import type { InquiryDb } from './db';
import {
  createEvaluationRun,
  failEvaluationRun,
  finalizeEvaluationRun,
  linkRunToReport,
  saveEvidenceSnapshot,
  type EvaluationMode,
  type EvaluationPurpose,
  type EvaluationRunStatus,
  type EvaluationRunRow,
} from './evaluation-runs';
import { InquiryStoreError, loadInquiryStudy, loadInquiryStudyForTeacher } from './store';
import { saveInquiryReport, type StoredReport } from './reports';
import type { InquiryStudy } from './store';

export interface RunEvaluationInput {
  studyId: string;
  /** Student owner (owner-scoped) OR omitted for a teacher/research request. */
  ownerId?: string;
  mode: EvaluationMode;
  purpose: EvaluationPurpose;
  /** Semantic evaluator factory; absence => rule_only regardless of mode. */
  createSemantic?: (trace: SemanticTrace) => SemanticEvaluator | null;
  generatedAt?: string;
}

export interface RunEvaluationOutcome {
  run: EvaluationRunRow;
  snapshot: EvidenceSnapshot;
  bundle: EvaluationBundle;
  study: InquiryStudy;
}

/**
 * Execute and archive one evaluation. Returns the SAME bundle that report
 * generation would have used; callers decide whether to build a report.
 */
export async function runEvaluation(
  db: InquiryDb,
  input: RunEvaluationInput,
): Promise<RunEvaluationOutcome> {
  const study = input.ownerId
    ? await loadInquiryStudy(db, input.studyId, input.ownerId)
    : await loadInquiryStudyForTeacher(db, input.studyId);
  if (!study) throw new InquiryStoreError('NOT_FOUND', 'study not found');
  if (study.state.status !== 'completed') {
    throw new InquiryStoreError(
      'REPORT_NOT_READY',
      'the inquiry is not completed yet; finish all six phases before evaluating',
    );
  }

  const now = input.generatedAt ?? new Date().toISOString();
  const trace = createSemanticTrace();
  const semantic = input.mode === 'hybrid' ? input.createSemantic?.(trace) ?? null : null;
  const effectiveMode: EvaluationMode = semantic ? 'hybrid' : 'rule_only';
  let createdRunId: string | null = null;

  try {
    // Evaluate first so the snapshot is derived from the exact evidence used.
    const bundle = await evaluateInquiry({
      task: study.task,
      state: study.state,
      evaluationVersion: REPORT_EVALUATION_VERSION,
      semantic,
    });
    const ruleResults = evaluateRules(study.task, study.state);

    const snapshot = buildEvidenceSnapshot({
      snapshotId: randomUUID(),
      studyId: study.id,
      ownerId: study.ownerId,
      task: study.task,
      state: study.state,
      studyRevision: study.revision,
      bundle,
      createdAt: now,
    });
    const inputHash = evidenceSnapshotHash(snapshot);
    // Content-addressed: repeated evaluations of the same study revision
    // share one frozen snapshot id.
    const persistedSnapshotId = await saveEvidenceSnapshot(db, {
      studyId: study.id,
      ownerId: study.ownerId,
      snapshotId: snapshot.snapshotId,
      studyRevision: study.revision,
      schemaVersion: snapshot.schemaVersion,
      payload: { ...snapshot, snapshotId: snapshot.snapshotId },
      inputSnapshotHash: inputHash,
      createdAt: now,
    });
    snapshot.snapshotId = persistedSnapshotId;

    createdRunId = await createEvaluationRun(db, {
      studyId: study.id,
      snapshotId: persistedSnapshotId,
      ownerId: study.ownerId,
      evaluationMode: effectiveMode,
      purpose: input.purpose,
      evaluationVersion: REPORT_EVALUATION_VERSION,
      rubricVersion: RUBRIC_VERSION,
      ruleVersion: RULES_VERSION,
      semanticPromptVersion: trace.promptVersion,
      semanticOutputSchemaVersion: trace.outputSchemaVersion,
      evidenceSchemaVersion: trace.inputSchemaVersion,
      mergeStrategyVersion: MERGE_STRATEGY_VERSION,
      engineVersion: EVALUATION_ENGINE_VERSION,
      rubricSnapshot: rubricSnapshot(),
      ruleDefinitions: RULE_DEFINITIONS,
      modelProvider: trace.modelProvider,
      modelName: trace.modelName,
      modelString: trace.modelString,
      modelConfiguration: trace.modelConfiguration,
      inputSnapshotHash: inputHash,
      startedAt: trace.startedAt,
    });

    const mergedResults = bundle.dimensions.map((dimension) => {
      const rule = ruleResults.find((entry) => entry.dimension === dimension.dimension);
      return {
        dimension: dimension.dimension,
        title: dimension.title,
        ruleCap: dimension.ruleCap,
        semanticLevel: dimension.semanticLevel,
        finalLevel: dimension.level,
        evidenceStatus: dimension.status,
        evaluationSource: dimension.source,
        evidenceRefs: dimension.evidenceRefs,
        // rule.findings are the real reasons the cap moved; never invent ones.
        ruleReasons: rule?.findings ?? [],
        semanticReasons: [],
        fallbackReason: null,
      };
    });
    const outputHash = contentHash({
      bundle,
      ruleResults,
      mergedResults,
    });

    // Rule-only is a valid completed run; it is NOT a failure. partial means
    // a hybrid run degraded or a dimension lacked evidence.
    const anyInsufficient = bundle.dimensions.some(
      (dimension) => dimension.status === 'insufficient_evidence',
    );
    let status: EvaluationRunStatus = 'completed';
    let fallbackReason: string | null = null;
    if (effectiveMode === 'hybrid' && bundle.semanticStatus !== 'merged') {
      status = 'partial';
      fallbackReason = trace.failureReason ?? `semantic_${bundle.semanticStatus}`;
    } else if (effectiveMode === 'rule_only' && input.mode === 'hybrid') {
      status = 'partial';
      fallbackReason = 'semantic_evaluator_unavailable';
    } else if (anyInsufficient) {
      status = 'partial';
      fallbackReason = 'some_dimensions_insufficient_evidence';
    }

    const run = await finalizeEvaluationRun(db, {
      runId: createdRunId!,
      status,
      semanticTrace: trace,
      ruleResults,
      semanticResults: null,
      mergedResults,
      evidenceRefs: bundle.activeEvidence,
      outputSnapshotHash: outputHash,
      errorCode: null,
      fallbackReason,
    });

    return { run, snapshot, bundle, study };
  } catch (error) {
    if (createdRunId) {
      await failEvaluationRun(
        db,
        createdRunId,
        error instanceof InquiryStoreError ? error.code : 'EVALUATION_FAILED',
        error instanceof Error ? error.message : 'evaluation failed',
      );
    }
    throw error;
  }
}

/**
 * Report generation path: run evaluation, build a report version, and link
 * the run to that report. The report document itself is unchanged (P4/P5-A-3
 * compatibility) — the link lives on the run row.
 */
export async function generateReportWithRun(
  db: InquiryDb,
  input: RunEvaluationInput & { generatedAt?: string },
): Promise<{ outcome: RunEvaluationOutcome; report: StoredReport }> {
  const outcome = await runEvaluation(db, input);
  const document = buildInquiryReport({
    task: outcome.study.task,
    state: outcome.study.state,
    studyRevision: outcome.study.revision,
    learnerKey: outcome.study.learnerKey,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    bundle: outcome.bundle,
  });
  const report = await saveInquiryReport(db, {
    studyId: outcome.study.id,
    ...(input.ownerId ? { ownerId: input.ownerId } : {}),
    document,
  });
  await linkRunToReport(db, outcome.run.id, report.revision);
  return { outcome, report };
}
