/**
 * P5-A-4 research export: one row per (evaluation run x dimension).
 *
 * Anonymised by construction: only ownerId (anon:<uuid> or classroom:<id>),
 * study/snapshot/run ids and numeric/structured evaluation fields. No real
 * name, student number, raw chat transcript, API key or secret is included.
 */
import type { InquiryQueryable } from './db';
import { listEvaluationRuns, type EvaluationRunRow } from './evaluation-runs';

export interface ExportRow {
  anonymousStudentId: string;
  classroomId: string | null;
  studyId: string;
  evidenceSnapshotId: string;
  evaluationRunId: string;
  evaluationMode: string;
  purpose: string;
  dimensionId: string;
  ruleCap: number | null;
  semanticLevel: number | null;
  finalLevel: number | null;
  evidenceStatus: string | null;
  rubricVersion: string | null;
  ruleVersion: string | null;
  modelProvider: string | null;
  modelName: string | null;
  modelConfigurationId: string | null;
  evaluationStatus: string;
  fallbackReason: string | null;
  evaluatedAt: string;
  metadataCompleteness: string;
}

function classroomOf(ownerId: string): string | null {
  // Classroom identity is classroom:<learnerId>; the learner id is already
  // anonymous. Export it only as a grouping key, never a real student number.
  return ownerId.startsWith('classroom:') ? ownerId.slice('classroom:'.length) : null;
}

function rowsFromRun(run: EvaluationRunRow, dimensions: unknown): ExportRow[] {
  const list = Array.isArray(dimensions) ? (dimensions as Record<string, unknown>[]) : [];
  if (!list.length) {
    return [
      {
        anonymousStudentId: run.ownerId,
        classroomId: classroomOf(run.ownerId),
        studyId: run.studyId,
        evidenceSnapshotId: run.snapshotId,
        evaluationRunId: run.id,
        evaluationMode: run.evaluationMode,
        purpose: run.purpose,
        dimensionId: '',
        ruleCap: null,
        semanticLevel: null,
        finalLevel: null,
        evidenceStatus: null,
        rubricVersion: run.rubricVersion,
        ruleVersion: run.ruleVersion,
        modelProvider: run.modelProvider,
        modelName: run.modelName,
        modelConfigurationId: run.modelString,
        evaluationStatus: run.status,
        fallbackReason: run.fallbackReason,
        evaluatedAt: run.finishedAt ?? run.startedAt,
        metadataCompleteness: run.metadataCompleteness,
      },
    ];
  }
  return list.map((dimension) => ({
    anonymousStudentId: run.ownerId,
    classroomId: classroomOf(run.ownerId),
    studyId: run.studyId,
    evidenceSnapshotId: run.snapshotId,
    evaluationRunId: run.id,
    evaluationMode: run.evaluationMode,
    purpose: run.purpose,
    dimensionId: String(dimension.dimension ?? ''),
    ruleCap: (dimension.ruleCap as number) ?? null,
    semanticLevel: (dimension.semanticLevel as number) ?? null,
    finalLevel: (dimension.finalLevel as number) ?? null,
    evidenceStatus: (dimension.evidenceStatus as string) ?? null,
    rubricVersion: run.rubricVersion,
    ruleVersion: run.ruleVersion,
    modelProvider: run.modelProvider,
    modelName: run.modelName,
    modelConfigurationId: run.modelString,
    evaluationStatus: run.status,
    fallbackReason: run.fallbackReason,
    evaluatedAt: run.finishedAt ?? run.startedAt,
    metadataCompleteness: run.metadataCompleteness,
  }));
}

export async function buildEvaluationExport(
  db: InquiryQueryable,
  options: { studyId?: string; purpose?: string } = {},
): Promise<ExportRow[]> {
  const runs = await listEvaluationRuns(db, {
    ...(options.studyId ? { studyId: options.studyId } : {}),
    limit: 200,
  });
  const filtered = options.purpose ? runs.filter((run) => run.purpose === options.purpose) : runs;
  return filtered.flatMap((run) => rowsFromRun(run, run.mergedResults));
}

const CSV_COLUMNS: (keyof ExportRow)[] = [
  'anonymousStudentId', 'classroomId', 'studyId', 'evidenceSnapshotId', 'evaluationRunId',
  'evaluationMode', 'purpose', 'dimensionId', 'ruleCap', 'semanticLevel', 'finalLevel',
  'evidenceStatus', 'rubricVersion', 'ruleVersion', 'modelProvider', 'modelName',
  'modelConfigurationId', 'evaluationStatus', 'fallbackReason', 'evaluatedAt',
  'metadataCompleteness',
];

/** CSV with a leading apostrophe on cells that spreadsheet apps would evaluate. */
export function exportRowsToCsv(rows: ExportRow[]): string {
  const escape = (value: string | number | null): string => {
    if (value === null || value === undefined) return '';
    let text = String(value);
    if (/^[=+@\-\t\r]/.test(text)) text = `'${text}`;
    if (/[",\n\r]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
    return text;
  };
  const header = CSV_COLUMNS.join(',');
  const body = rows.map((row) => CSV_COLUMNS.map((column) => escape(row[column])).join(','));
  return [header, ...body].join('\n');
}
