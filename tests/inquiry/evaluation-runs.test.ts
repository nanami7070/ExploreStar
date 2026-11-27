import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { InquiryStudyAction } from '@/lib/inquiry/actions';
import {
  EVALUATION_ENGINE_VERSION,
  MERGE_STRATEGY_VERSION,
  RUBRIC_VERSION,
  RULES_VERSION,
  contentHash,
  rubricSnapshot,
} from '@/lib/inquiry/evaluation/versions';
import { evidenceSnapshotHash } from '@/lib/inquiry/evaluation/snapshot';
import type { SemanticEvaluator, SemanticTrace } from '@/lib/inquiry/evaluation/semantic';
import { buildEvaluationExport, exportRowsToCsv } from '@/lib/inquiry/server/evaluation-export';
import {
  getEvaluationRun,
  listEvaluationRuns,
} from '@/lib/inquiry/server/evaluation-runs';
import {
  generateReportWithRun,
  runEvaluation,
} from '@/lib/inquiry/server/evaluation-service';
import {
  createInquiryStudy,
  applyInquiryStudyAction,
  loadInquiryStudy,
} from '@/lib/inquiry/server/store';
import { DESIGN, QUESTION, REFLECTION } from './_helpers';
import { createStoreHarness, type StoreHarness } from './_store-harness';

let harness: StoreHarness;
const OWNER = 'p5a4-owner';
const OTHER = 'p5a4-other';

beforeEach(async () => {
  harness = await createStoreHarness();
});
afterEach(async () => {
  await harness.close();
});

async function completedStudy(ownerId = OWNER) {
  const { study } = await createInquiryStudy(harness.db, {
    ownerId,
    taskKey: 'float-sink',
    commandId: `create-${ownerId}`,
  });
  const actions: InquiryStudyAction[] = [
    { action: 'submit', content: QUESTION },
    { action: 'next' },
    { action: 'submit', content: { text: '我觉得木块会浮起来。', reason: '木头看起来很轻' } },
    { action: 'next' },
    { action: 'submit', content: DESIGN },
    { action: 'next' },
    {
      action: 'recordExperiment',
      materialId: 'wood-block',
      liquidId: 'water',
      source: 'sim',
      studentPrediction: 'float',
      note: '木块浮起来了',
    },
    { action: 'next' },
    { action: 'submit', content: { text: '我发现木块在水里浮起来了。' } },
    { action: 'next' },
    { action: 'submit', content: REFLECTION },
    { action: 'next' },
  ];
  let revision = 1;
  for (const [index, action] of actions.entries()) {
    const outcome = await applyInquiryStudyAction(harness.db, {
      studyId: study.id,
      ownerId,
      commandId: `step-${ownerId}-${index}`,
      expectedRevision: revision,
      action,
    });
    revision = outcome.study.revision;
  }
  const loaded = await loadInquiryStudy(harness.db, study.id, ownerId);
  expect(loaded?.state.status).toBe('completed');
  return loaded!;
}

const semantic: SemanticEvaluator = async (input) => {
  const question = input.evidence.find((item) => item.phaseId === 'question');
  return {
    dimensions: question
      ? [
          {
            dimension: 'question',
            status: 'evaluated',
            level: 4,
            basis: ['问题适合动手探究'],
            suggestions: [],
            evidenceRefs: [{ id: question.id, kind: question.kind, phaseId: question.phaseId, quote: question.quote }],
          },
        ]
      : [],
  };
};

describe('P5-A-4 evaluation-run archives', () => {
  it('records versions, rubric snapshot and rule definitions on every run', async () => {
    const study = await completedStudy();
    const outcome = await runEvaluation(harness.db, {
      studyId: study.id,
      ownerId: OWNER,
      mode: 'hybrid',
      purpose: 'production',
      createSemantic: () => semantic,
    });
    expect(outcome.run.rubricVersion).toBe(RUBRIC_VERSION);
    expect(outcome.run.ruleVersion).toBe(RULES_VERSION);
    expect(outcome.run.engineVersion).toBe(EVALUATION_ENGINE_VERSION);
    expect(outcome.run.mergeStrategyVersion).toBe(MERGE_STRATEGY_VERSION);
    expect(outcome.run.status).toBe('completed');
    const rubric = outcome.run.rubricSnapshot as { contentHash: string; version: string };
    expect(rubric.version).toBe(RUBRIC_VERSION);
    expect(rubric.contentHash).toBe(contentHash((rubricSnapshot() as { dimensions: unknown }).dimensions));
    const rules = outcome.run.ruleDefinitions as { ruleId: string }[];
    expect(rules.map((rule) => rule.ruleId)).toContain('rule.question.form');
  });

  it('keeps input snapshot hash stable and allows many runs on one snapshot', async () => {
    const study = await completedStudy();
    const first = await runEvaluation(harness.db, {
      studyId: study.id, ownerId: OWNER, mode: 'rule_only', purpose: 'research',
    });
    const second = await runEvaluation(harness.db, {
      studyId: study.id, ownerId: OWNER, mode: 'rule_only', purpose: 'research',
    });
    expect(first.run.id).not.toBe(second.run.id);
    // Same study revision + evidence => identical snapshot content hash.
    expect(first.run.inputSnapshotHash).toBe(second.run.inputSnapshotHash);
    expect(evidenceSnapshotHash(first.snapshot)).toBe(first.run.inputSnapshotHash);
    // Each run has its own row; neither overwrote the other.
    const runs = await listEvaluationRuns(harness.db, { studyId: study.id });
    expect(runs).toHaveLength(2);
  });

  it('marks hybrid degradation as partial, never as failed, and records fallback', async () => {
    const study = await completedStudy();
    const outcome = await runEvaluation(harness.db, {
      studyId: study.id, ownerId: OWNER, mode: 'hybrid', purpose: 'research',
      createSemantic: () => null, // no model: rule-only fallback
    });
    expect(outcome.run.evaluationMode).toBe('rule_only');
    expect(outcome.run.status).toBe('partial');
    expect(outcome.run.fallbackReason).toBe('semantic_evaluator_unavailable');
    expect(outcome.bundle.dimensions.length).toBeGreaterThan(0);
  });

  it('separates rule_cap from independently merged final levels', async () => {
    const study = await completedStudy();
    const outcome = await runEvaluation(harness.db, {
      studyId: study.id, ownerId: OWNER, mode: 'hybrid', purpose: 'research',
      createSemantic: () => semantic,
    });
    const merged = outcome.run.mergedResults as { dimension: string; ruleCap: number | null; finalLevel: number | null; semanticLevel: number | null }[];
    const question = merged.find((row) => row.dimension === 'question')!;
    expect(question.semanticLevel).toBe(4);
    expect(question.ruleCap).not.toBeNull();
    expect(question.finalLevel).toBe(Math.min(question.semanticLevel!, question.ruleCap!));
    // Rule-only run: final equals cap but semanticLevel stays null.
    const ruleOnly = await runEvaluation(harness.db, {
      studyId: study.id, ownerId: OWNER, mode: 'rule_only', purpose: 'research',
    });
    const ruleMerged = ruleOnly.run.mergedResults as { semanticLevel: number | null; finalLevel: number | null; ruleCap: number | null }[];
    expect(ruleMerged.every((row) => row.semanticLevel === null)).toBe(true);
    expect(ruleMerged[0]!.finalLevel).toBe(ruleMerged[0]!.ruleCap);
  });

  it('research run never touches report or review, and links production run to report', async () => {
    const study = await completedStudy();
    const research = await runEvaluation(harness.db, {
      studyId: study.id, ownerId: OWNER, mode: 'hybrid', purpose: 'research',
      createSemantic: () => semantic,
    });
    expect(research.run.reportRevision).toBeNull();

    const produced = await generateReportWithRun(harness.db, {
      studyId: study.id, ownerId: OWNER, mode: 'hybrid', purpose: 'production',
      createSemantic: () => semantic,
    });
    const linked = await getEvaluationRun(harness.db, produced.outcome.run.id);
    expect(linked?.reportRevision).toBe(produced.report.revision);
    // The research run stays unlinked and immutable.
    const reread = await getEvaluationRun(harness.db, research.run.id);
    expect(reread?.reportRevision).toBeNull();
    expect(reread?.status).toBe('completed');
  });

  it('isolates runs by owner', async () => {
    const study = await completedStudy();
    await runEvaluation(harness.db, {
      studyId: study.id, ownerId: OWNER, mode: 'rule_only', purpose: 'research',
    });
    const leaked = await getEvaluationRun(
      harness.db,
      (await listEvaluationRuns(harness.db, { studyId: study.id }))[0]!.id,
      OTHER,
    );
    expect(leaked).toBeNull();
  });

  it('exports long-format anonymised rows consistent with the database', async () => {
    const study = await completedStudy();
    await runEvaluation(harness.db, {
      studyId: study.id, ownerId: OWNER, mode: 'hybrid', purpose: 'research',
      createSemantic: () => semantic,
    });
    const rows = await buildEvaluationExport(harness.db, { studyId: study.id });
    expect(rows.length).toBeGreaterThanOrEqual(6);
    expect(rows[0]!.anonymousStudentId).toBe(OWNER);
    expect(rows.every((row) => row.dimensionId !== '')).toBe(true);
    const csv = exportRowsToCsv(rows);
    expect(csv.split('\n')[0]).toContain('evaluationRunId');
    expect(csv).not.toContain('apiKey');
    expect(csv).not.toContain('rawResponse');
  });

  it('does not invent model config when semantic evaluation is absent', async () => {
    const study = await completedStudy();
    const outcome = await runEvaluation(harness.db, {
      studyId: study.id, ownerId: OWNER, mode: 'rule_only', purpose: 'research',
    });
    const trace = outcome.run.semanticTrace as SemanticTrace | null;
    expect(trace?.modelProvider).toBeNull();
    expect(trace?.modelName).toBeNull();
    expect(trace?.modelConfiguration.temperature).toBeNull();
    expect(trace?.modelConfiguration.topP).toBeNull();
  });
});
