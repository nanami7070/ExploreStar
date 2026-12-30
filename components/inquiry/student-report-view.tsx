'use client';

/**
 * 学生报告视图（P5-A-3）：证据优先、等级默认隐藏。
 *
 * The document is already filtered by the server (report-dto.ts). This
 * component never receives ruleCap/semanticLevel/internal scoring. Levels are
 * rendered ONLY when `document.levelsVisible` is true (teacher approved AND
 * explicitly published). Teacher feedback is a distinct section from AI
 * formative feedback.
 */
import { ArrowRight, BookOpen, Compass, Lightbulb, Sparkles, UserCheck } from 'lucide-react';

import type { StudentReportDocument } from '@/lib/inquiry/server/report-dto';
import type { PhaseId } from '@/lib/inquiry/domain/types';

import { ExpPill, LEVEL_NAMES, PhaseIconBadge } from './exp-ui';
import { cn } from '@/lib/utils';

const PHASE_ORDER: readonly PhaseId[] = [
  'question',
  'hypothesis',
  'experiment-design',
  'evidence',
  'analysis',
  'reflection',
];

function phaseTitle(phase: PhaseId): string {
  return (
    (
      {
        question: '提出问题',
        hypothesis: '猜想与假设',
        'experiment-design': '设计实验',
        evidence: '收集证据',
        analysis: '分析并得出结论',
        reflection: '交流反思与评价',
      } as Record<PhaseId, string>
    )[phase] ?? phase
  );
}

function Heading({ icon: Icon, title }: { icon: typeof Compass; title: string }) {
  return (
    <h3 className="flex items-center gap-2 text-[1.0625rem] font-bold">
      <Icon className="h-5 w-5 text-primary" aria-hidden />
      {title}
    </h3>
  );
}

export function StudentReportView({
  document,
  stale,
}: {
  document: StudentReportDocument;
  stale?: boolean;
}) {
  const review = document.review;
  const statusLabel =
    document.status === 'teacher_reviewed'
      ? '老师已审核'
      : document.status === 'needs_revision'
        ? '老师建议进一步完善'
        : '等待老师审核';
  const statusTone =
    document.status === 'teacher_reviewed'
      ? 'success'
      : document.status === 'needs_revision'
        ? 'warn'
        : 'info';

  return (
    <article data-testid="report-view" className="space-y-5">
      {/* 头部：任务 + 状态 */}
      <header className="exp-card p-5">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="text-lg font-bold">{document.task.name} · 学习报告</h2>
          <ExpPill tone={statusTone}>{statusLabel}</ExpPill>
          {stale ? <ExpPill tone="warn">探究有新变化，报告可以重新生成</ExpPill> : null}
        </div>
        <p className="mt-2 text-sm text-muted-foreground">
          生成时间：
          {new Date(document.generatedAt).toLocaleString('zh-CN')}
        </p>
        {document.status === 'ai_generated' ? (
          <p className="mt-3 rounded-xl bg-[var(--exp-sky-soft)] px-3.5 py-2.5 text-[0.9375rem]">
            先看看自己的发现，再想想下次还想试什么。
          </p>
        ) : null}
      </header>

      {/* 3.2 我发现了什么 —— 真实证据 */}
      <section className="exp-card p-5">
        <Heading icon={Lightbulb} title="我发现了什么" />
        <div className="mt-3 space-y-3">
          {document.question.current ? (
            <div className="rounded-2xl bg-[var(--exp-sky-soft)] px-4 py-3">
              <p className="text-sm font-semibold text-muted-foreground">我提出的问题</p>
              <p className="mt-1 text-[0.9375rem] leading-7">{document.question.current}</p>
            </div>
          ) : null}
          {document.hypotheses.submissions.length ? (
            <div>
              <p className="text-sm font-semibold text-muted-foreground">我的猜想</p>
              <ul className="mt-1 space-y-1.5">
                {document.hypotheses.submissions.map((item) => (
                  <li
                    key={item.id}
                    className="rounded-xl border border-border px-3 py-2 text-[0.9375rem] leading-6"
                  >
                    {item.text}
                    {item.reason ? (
                      <span className="text-muted-foreground"> · 因为 {item.reason}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {document.experiments.active.map((row) => (
            <div key={row.id} className="rounded-xl border border-border px-3 py-2.5">
              <p className="text-[0.9375rem] font-semibold">
                第 {row.trialNo} 次：{row.material} 放进{row.liquid}
              </p>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                我猜：{row.predicted ?? row.prediction ?? '—'} · 我看到：{row.observed}
                {row.mismatch ? <span className="ml-1 text-amber-800">（和猜想不同）</span> : null}
              </p>
            </div>
          ))}
          {document.observations?.active.map((row) => (
            <div key={row.id} className="rounded-xl border border-border px-3 py-2.5">
              <p className="text-[0.9375rem] font-semibold">第 {row.trialNo} 次观察</p>
              <p className="mt-1 text-sm leading-6 text-muted-foreground">
                我猜：{row.guess} · 我看到：{row.observation}
              </p>
            </div>
          ))}
          {document.findings.length ? (
            <div>
              <p className="text-sm font-semibold text-muted-foreground">我的实验发现</p>
              <ul className="mt-1 list-inside list-disc space-y-1 text-[0.9375rem] leading-6">
                {document.findings.map((finding) => (
                  <li key={finding}>{finding}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </section>

      {/* 3.3 从记录中看我的表现 —— 有证据支持的形成性反馈 */}
      <section className="exp-card p-5">
        <Heading icon={Sparkles} title="从记录中看我的表现" />
        <ul className="mt-3 space-y-2">
          {!document.dimensions.some((d) => d.basis.length) && <li>暂时没有可展示的评价依据。</li>}
          {document.dimensions.flatMap((dimension) =>
            dimension.basis.map((basis, index) => (
              <li
                key={`${dimension.dimension}-${index}`}
                className="flex items-start gap-2 text-[0.9375rem] leading-6"
              >
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--exp-teal)]" />
                {basis}
              </li>
            )),
          )}
        </ul>
        <p className="mt-3 text-[0.75rem] text-muted-foreground">
          AI 参考建议，老师可以进一步补充。
        </p>
      </section>

      {/* 3.4 下一次可以怎么做 */}
      {document.nextSteps.length || document.dimensions.some((d) => d.suggestions.length) ? (
        <section className="rounded-2xl border border-[color-mix(in_srgb,var(--primary)_35%,transparent)] bg-[var(--primary-soft)] p-5">
          <Heading icon={Compass} title="下一次可以怎么做" />
          <ul className="mt-3 space-y-2">
            {document.nextSteps.map((step) => (
              <li key={step} className="flex items-start gap-2 text-[0.9375rem] leading-6">
                <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-primary" aria-hidden />
                {step}
              </li>
            ))}
            {document.dimensions.flatMap((dimension) =>
              dimension.suggestions.map((suggestion, index) => (
                <li
                  key={`${dimension.dimension}-s${index}`}
                  className="flex items-start gap-2 text-[0.9375rem] leading-6"
                >
                  <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-primary" aria-hidden />
                  {suggestion}
                </li>
              )),
            )}
          </ul>
          <p className="mt-3 text-[0.75rem] text-muted-foreground">
            AI 参考建议，老师可以进一步补充。
          </p>
        </section>
      ) : null}

      {/* 3.1 我的探究旅程 */}
      <details className="exp-journey">
        <summary className="cursor-pointer py-3 font-bold text-primary">回顾六步探究记录</summary>
        <ol className="mt-3 space-y-2.5">
          {PHASE_ORDER.map((phaseId) => {
            const events = document.timeline.filter((item) => item.phaseId === phaseId);
            return (
              <li key={phaseId} className="flex items-start gap-3">
                <span className="mt-0.5 shrink-0">
                  <PhaseIconBadge phaseId={phaseId} size={34} />
                </span>
                <div className="min-w-0 flex-1 rounded-2xl border border-border bg-card px-3.5 py-2.5">
                  <p className="text-[0.9375rem] font-bold">{phaseTitle(phaseId)}</p>
                  {events.length ? (
                    <ul className="mt-1 space-y-0.5 text-sm leading-6 text-muted-foreground">
                      {events.map((item, index) => (
                        <li key={`${item.kind}-${index}`} className="break-words">
                          <span className="font-medium">{item.summary}</span>
                          {item.active ? null : (
                            <span className="ml-1 text-[0.75rem]">（曾有修改）</span>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1 text-sm text-muted-foreground">这一步没有留下记录</p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </details>

      {/* 3.5 老师的反馈 —— 与 AI 建议明确区分 */}
      <section className="exp-card p-5" data-testid="teacher-feedback-section">
        <Heading icon={UserCheck} title="老师的反馈" />
        {review.status === 'pending' ? (
          <p className="mt-3 text-[0.9375rem] leading-6 text-muted-foreground">
            老师审核后，你可以在这里看到反馈。
          </p>
        ) : (
          <div
            className={cn(
              'mt-3 rounded-2xl px-4 py-3 text-[0.9375rem] leading-7',
              review.status === 'approved'
                ? 'bg-[var(--exp-teal-soft)]'
                : 'bg-[var(--exp-sun-soft)]',
            )}
          >
            <p className="font-semibold">
              {review.status === 'approved' ? '老师已审核通过' : '老师建议进一步完善'}
              {review.reviewer ? (
                <span className="font-normal text-muted-foreground"> · {review.reviewer}</span>
              ) : null}
              {review.reviewedAt ? (
                <span className="font-normal text-muted-foreground">
                  {' '}
                  · {new Date(review.reviewedAt).toLocaleString('zh-CN')}
                </span>
              ) : null}
            </p>
            {review.comment ? <p className="mt-1">{review.comment}</p> : null}
          </div>
        )}
      </section>

      {/* 3.6 六维评价等级 —— 默认隐藏，仅教师明确公开后显示 */}
      {document.levelsVisible ? (
        <section className="exp-card p-5" data-testid="published-levels">
          <Heading icon={BookOpen} title="老师公开的成长等级" />
          <p className="mt-1 text-sm text-muted-foreground">
            这是老师确认并同意公开的成长记录，用来看看自己哪些方面进步了。
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {document.dimensions.map((dimension) => {
              const level = dimension.level;
              const name = level ? LEVEL_NAMES[level] : null;
              return (
                <div
                  key={dimension.dimension}
                  className="rounded-2xl border border-border px-3.5 py-2.5"
                >
                  <p className="text-[0.9375rem] font-bold">{dimension.title}</p>
                  {name ? (
                    <p className="mt-1 text-sm" style={{ color: 'var(--exp-teal)' }}>
                      {name.name} · {name.hint}
                    </p>
                  ) : (
                    <p className="mt-1 text-sm text-muted-foreground">证据不足，暂时不评价</p>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}
    </article>
  );
}
