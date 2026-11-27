/**
 * P5-A-4: an immutable evidence snapshot bound to one study revision.
 *
 * One snapshot may feed many EvaluationRuns (repeat research evaluations).
 * The snapshot is derived from the SAME evidence the evaluator consumed, so a
 * later revert/append to the study can never silently change what an old run
 * scored. Only `active` records may be reused; superseded ones are retained
 * with active=false purely to document the revision history.
 */
import { phaseRevisionSummary } from './rules';
import type { EvaluationBundle } from './types';
import { canonicalJson, contentHash, EVIDENCE_SCHEMA_VERSION } from './versions';
import type { InquirySessionState, InquiryTask } from '@/lib/inquiry/domain/types';

export interface EvidenceSnapshot {
  snapshotId: string;
  studyId: string;
  ownerId: string;
  studyRevision: number;
  schemaVersion: typeof EVIDENCE_SCHEMA_VERSION;
  task: { id: string; key: string; name: string; grade: string; version: string };
  phaseRevisions: Record<string, number>;
  activeEvidence: EvaluationBundle['activeEvidence'];
  supersededEvidence: EvaluationBundle['supersededEvidence'];
  createdAt: string;
}

/** The canonical, hashable core of a snapshot (excludes generated ids/time). */
export function snapshotCore(
  input: Pick<
    EvidenceSnapshot,
    'studyId' | 'studyRevision' | 'task' | 'phaseRevisions' | 'activeEvidence' | 'supersededEvidence'
  >,
) {
  return {
    schemaVersion: EVIDENCE_SCHEMA_VERSION,
    studyId: input.studyId,
    studyRevision: input.studyRevision,
    task: input.task,
    phaseRevisions: input.phaseRevisions,
    activeEvidence: input.activeEvidence,
    supersededEvidence: input.supersededEvidence,
  };
}

export function evidenceSnapshotHash(snapshot: EvidenceSnapshot): string {
  return contentHash(snapshotCore(snapshot));
}

export interface BuildSnapshotInput {
  snapshotId: string;
  studyId: string;
  ownerId: string;
  task: InquiryTask;
  state: InquirySessionState;
  studyRevision: number;
  bundle: EvaluationBundle;
  createdAt: string;
}

export function buildEvidenceSnapshot(input: BuildSnapshotInput): EvidenceSnapshot {
  return {
    snapshotId: input.snapshotId,
    studyId: input.studyId,
    ownerId: input.ownerId,
    studyRevision: input.studyRevision,
    schemaVersion: EVIDENCE_SCHEMA_VERSION,
    task: {
      id: input.task.id,
      key: input.task.key,
      name: input.task.name,
      grade: input.task.grade,
      version: input.task.version,
    },
    phaseRevisions: phaseRevisionSummary(input.state),
    activeEvidence: input.bundle.activeEvidence,
    supersededEvidence: input.bundle.supersededEvidence,
    createdAt: input.createdAt,
  };
}

export function snapshotCanonicalJson(snapshot: EvidenceSnapshot): string {
  return canonicalJson(snapshotCore(snapshot));
}
