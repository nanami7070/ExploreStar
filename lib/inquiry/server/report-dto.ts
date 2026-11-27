/**
 * Student-facing report DTO (P5-A-3).
 *
 * SECURITY BOUNDARY: the student report API must never return internal scoring
 * fields. Hiding them in React is not enough — a student can read the raw
 * network response. This module builds a reduced document containing only
 * evidence, formative feedback, suggestions and (only when explicitly
 * published) the teacher-confirmed levels. The full document stays in the
 * database for teacher review and later reliability research.
 */
import type { InquiryReportDocument } from '@/lib/inquiry/evaluation/report';
import type {
  DimensionEvaluation,
  EvaluationLevel,
  EvidenceRef,
  EvaluationStatus,
} from '@/lib/inquiry/evaluation/types';
import type { CurrentReport, ReportVersionSummary } from './reports';

/** One dimension as the student may see it. Internal scores are absent. */
export interface StudentDimensionFeedback {
  dimension: DimensionEvaluation['dimension'];
  title: string;
  status: EvaluationStatus;
  basis: string[];
  suggestions: string[];
  evidenceRefs: EvidenceRef[];
  /** Present ONLY when the teacher explicitly published levels to students. */
  level?: EvaluationLevel | null;
}

export interface StudentReportDocument {
  documentVersion: number;
  evaluationVersion: string;
  generatedAt: string;
  studyRevision: number;
  task: InquiryReportDocument['task'];
  status: InquiryReportDocument['status'];
  review: {
    status: InquiryReportDocument['review']['status'];
    reviewer?: string;
    reviewedAt?: string;
    comment?: string;
    publishLevelToStudent: boolean;
  };
  timeline: InquiryReportDocument['timeline'];
  question: InquiryReportDocument['question'];
  hypotheses: InquiryReportDocument['hypotheses'];
  design: InquiryReportDocument['design'];
  experiments: InquiryReportDocument['experiments'];
  observations?: InquiryReportDocument['observations'];
  findings: string[];
  dimensions: StudentDimensionFeedback[];
  revisions: InquiryReportDocument['revisions'];
  nextSteps: string[];
  meta: {
    activeEvidenceCount: number;
    supersededEvidenceCount: number;
  };
  /** True when `dimensions[].level` is present (teacher published it). */
  levelsVisible: boolean;
}

export interface StudentReportPayload {
  report: CurrentReport<StudentReportDocument> | null;
  versions: ReportVersionSummary[];
}

export function toStudentReportPayload(
  report: CurrentReport | null,
  versions: ReportVersionSummary[],
): StudentReportPayload {
  if (!report) return { report: null, versions };
  return {
    report: {
      studyId: report.studyId,
      revision: report.revision,
      status: report.status,
      document: toStudentReportDocument(report.document),
      studyRevision: report.studyRevision,
      evaluationVersion: report.evaluationVersion,
      ...(report.updatedAt ? { updatedAt: report.updatedAt } : {}),
      stale: report.stale,
      currentStudyRevision: report.currentStudyRevision,
    },
    versions,
  };
}

/**
 * Whether this student may see the confirmed levels. Requires an approved
 * review AND the teacher's explicit publish flag; `needs_revision` and an
 * unreviewed AI report never expose levels.
 */
export function levelsVisibleToStudent(document: InquiryReportDocument): boolean {
  return (
    document.status === 'teacher_reviewed' &&
    document.review.status === 'approved' &&
    document.review.publishLevelToStudent === true
  );
}

export function toStudentReportDocument(document: InquiryReportDocument): StudentReportDocument {
  const visible = levelsVisibleToStudent(document);
  const review = document.review;
  return {
    documentVersion: document.documentVersion,
    evaluationVersion: document.evaluationVersion,
    generatedAt: document.generatedAt,
    studyRevision: document.studyRevision,
    task: document.task,
    status: document.status,
    review: {
      status: review.status,
      publishLevelToStudent: review.publishLevelToStudent === true,
      ...(review.status === 'pending' ? {} : {
        ...(review.reviewer ? { reviewer: review.reviewer } : {}),
        ...(review.reviewedAt ? { reviewedAt: review.reviewedAt } : {}),
        ...(review.comment ? { comment: review.comment } : {}),
      }),
    },
    timeline: document.timeline,
    question: document.question,
    hypotheses: document.hypotheses,
    design: document.design,
    experiments: document.experiments,
    ...(document.observations ? { observations: document.observations } : {}),
    findings: document.findings,
    dimensions: document.dimensions.map((dimension) => ({
      dimension: dimension.dimension,
      title: dimension.title,
      status: dimension.status,
      basis: dimension.basis,
      suggestions: dimension.suggestions,
      evidenceRefs: dimension.evidenceRefs,
      ...(visible ? { level: dimension.level } : {}),
    })),
    revisions: document.revisions,
    nextSteps: document.nextSteps,
    meta: {
      activeEvidenceCount: document.meta.activeEvidenceCount,
      supersededEvidenceCount: document.meta.supersededEvidenceCount,
    },
    levelsVisible: visible,
  };
}
