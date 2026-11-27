/**
 * Report generation: rules + optional semantic evaluation → report document →
 * a new immutable report version. P5-A-4 additionally archives one immutable
 * EvaluationRun per generation and links it to the new report revision.
 *
 * The report document itself is byte-for-byte compatible with P4/P5-A-3.
 */
import type { SemanticEvaluator, SemanticTrace } from '@/lib/inquiry/evaluation/semantic';
import { generateReportWithRun } from './evaluation-service';
import type { InquiryStudy } from './store';
import type { StoredReport } from './reports';
import type { InquiryDb } from './db';

export interface GenerateReportInput {
  studyId: string;
  /** Owner-scoped student request; omit for a teacher request. */
  ownerId?: string;
  semantic?: SemanticEvaluator | null;
  /** Injected in tests for deterministic timestamps. */
  generatedAt?: string;
}

export interface GenerateReportOutcome {
  report: StoredReport;
  study: InquiryStudy;
}

export async function generateInquiryReport(
  db: InquiryDb,
  input: GenerateReportInput,
): Promise<GenerateReportOutcome> {
  const { outcome, report } = await generateReportWithRun(db, {
    studyId: input.studyId,
    ...(input.ownerId ? { ownerId: input.ownerId } : {}),
    mode: input.semantic ? 'hybrid' : 'rule_only',
    purpose: 'production',
    generatedAt: input.generatedAt,
    createSemantic: input.semantic ? (_trace: SemanticTrace) => input.semantic ?? null : undefined,
  });
  return { report, study: outcome.study };
}
