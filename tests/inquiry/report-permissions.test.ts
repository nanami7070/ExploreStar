import { describe, expect, it } from 'vitest';

import { REPORT_DOCUMENT_VERSION, type InquiryReportDocument } from '@/lib/inquiry/evaluation/report';
import {
  levelsVisibleToStudent,
  toStudentReportDocument,
} from '@/lib/inquiry/server/report-dto';
import type { CurrentReport, ReportVersionSummary } from '@/lib/inquiry/server/reports';
import { toStudentReportPayload } from '@/lib/inquiry/server/report-dto';

const FULL_DOCUMENT: InquiryReportDocument = {
  documentVersion: REPORT_DOCUMENT_VERSION,
  evaluationVersion: 'p4-v1',
  generatedAt: '2026-01-01T00:00:00.000Z',
  studyRevision: 3,
  task: { id: 't1', key: 'k1', name: '探究任务', grade: '3-4', version: '1' },
  learnerKey: 'owner-a',
  status: 'ai_generated',
  review: { status: 'pending' },
  timeline: [],
  question: { original: '为什么？', current: '为什么？' },
  hypotheses: { submissions: [], currentId: null },
  design: { history: [] },
  experiments: { active: [], superseded: [] },
  findings: ['木块浮起来了'],
  dimensions: [
    {
      dimension: 'question',
      title: '科学问题提出',
      status: 'evaluated',
      level: 4,
      ruleCap: 3,
      semanticLevel: 4,
      source: 'rules+semantic',
      basis: ['提出了可探究的问题'],
      evidenceRefs: [{ id: 'sub-1', kind: 'submission', quote: '为什么木块会浮？' }],
      suggestions: ['下次只改变一个条件'],
    },
  ],
  scaffolding: { hints: [], safetyFlags: [] },
  revisions: {
    questionRevised: false,
    hypothesisRevised: false,
    designRevised: false,
    evidenceRepeated: false,
    conclusionRevised: false,
    reflectionRevised: false,
    mismatchCount: 0,
    mismatchRetried: false,
  },
  nextSteps: ['下次只改变一个条件再比较'],
  meta: {
    activeEvidenceCount: 1,
    supersededEvidenceCount: 0,
    semanticStatus: 'merged',
    notes: ['内部评价日志'],
  },
};

function currentReport(document: InquiryReportDocument): CurrentReport {
  return {
    studyId: 'study-1',
    revision: 1,
    status: document.status,
    document,
    studyRevision: document.studyRevision,
    evaluationVersion: document.evaluationVersion,
    stale: false,
    currentStudyRevision: document.studyRevision,
  };
}

const VERSIONS: ReportVersionSummary[] = [
  { revision: 1, status: 'ai_generated', studyRevision: 3, evaluationVersion: 'p4-v1' },
];

function serialized(document: InquiryReportDocument): string {
  return JSON.stringify(toStudentReportDocument(document));
}

describe('student report DTO — field-level permission', () => {
  it('never exposes level/ruleCap/semanticLevel before teacher review', () => {
    const dto = toStudentReportDocument(FULL_DOCUMENT);
    const raw = serialized(FULL_DOCUMENT);
    expect(dto.levelsVisible).toBe(false);
    expect(dto.dimensions[0]!.level).toBeUndefined();
    expect(levelsVisibleToStudent(FULL_DOCUMENT)).toBe(false);
    for (const field of ['ruleCap', 'semanticLevel', '"source"', '"level"']) {
      expect(raw).not.toContain(field);
    }
    expect(raw).not.toContain('内部评价日志');
    expect(raw).not.toContain('merged');
  });

  it('still shows evidence, formative feedback, suggestions and pending state', () => {
    const dto = toStudentReportDocument(FULL_DOCUMENT);
    expect(dto.findings).toEqual(['木块浮起来了']);
    expect(dto.nextSteps).toEqual(['下次只改变一个条件再比较']);
    expect(dto.dimensions[0]!.basis).toEqual(['提出了可探究的问题']);
    expect(dto.dimensions[0]!.evidenceRefs).toEqual([
      { id: 'sub-1', kind: 'submission', quote: '为什么木块会浮？' },
    ]);
    expect(dto.review.status).toBe('pending');
    expect(dto.review.publishLevelToStudent).toBe(false);
  });

  it('approved review WITHOUT publish flag keeps levels hidden', () => {
    const document: InquiryReportDocument = {
      ...FULL_DOCUMENT,
      status: 'teacher_reviewed',
      review: {
        status: 'approved',
        reviewer: '王老师',
        reviewedAt: '2026-01-02T00:00:00.000Z',
        comment: '观察记录很详细',
      },
    };
    const dto = toStudentReportDocument(document);
    expect(dto.levelsVisible).toBe(false);
    expect(dto.dimensions[0]!.level).toBeUndefined();
    expect(dto.review.comment).toBe('观察记录很详细');
  });

  it('approved review WITH publish flag exposes only the confirmed level', () => {
    const document: InquiryReportDocument = {
      ...FULL_DOCUMENT,
      status: 'teacher_reviewed',
      review: {
        status: 'approved',
        reviewer: '王老师',
        publishLevelToStudent: true,
      },
    };
    const dto = toStudentReportDocument(document);
    expect(dto.levelsVisible).toBe(true);
    expect(dto.dimensions[0]!.level).toBe(4);
    const raw = serialized(document);
    expect(raw).not.toContain('ruleCap');
    expect(raw).not.toContain('semanticLevel');
  });

  it('needs_revision never exposes levels even if a prior flag was set', () => {
    const document: InquiryReportDocument = {
      ...FULL_DOCUMENT,
      status: 'needs_revision',
      review: {
        status: 'needs_revision',
        reviewer: '王老师',
        comment: '可以进一步完善',
        publishLevelToStudent: true,
      },
    };
    const dto = toStudentReportDocument(document);
    expect(dto.levelsVisible).toBe(false);
    expect(dto.dimensions[0]!.level).toBeUndefined();
  });

  it('payload carries no hidden fields anywhere in the response', () => {
    const payload = toStudentReportPayload(currentReport(FULL_DOCUMENT), VERSIONS);
    const raw = JSON.stringify(payload);
    for (const field of ['ruleCap', 'semanticLevel', '"level":', 'semanticStatus', 'notes', 'source']) {
      expect(raw).not.toContain(field);
    }
    expect(payload.report?.document.dimensions[0]!.evidenceRefs).toHaveLength(1);
  });
});
