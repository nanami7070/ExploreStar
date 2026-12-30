'use client';

/**
 * 学生首页:核心入口是「今天,你想探究什么?」。
 * 学生写下一个科学问题 → 进入 AI 理解与方案生成流程。
 * 预设任务作为「示例探究任务」弱化保留;「我的探究」保留继续入口。
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Compass, FlaskConical, School, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { MyStudies } from './my-studies';
import { ExploreShell } from './exp-shell';
import { QuestionIdeas, questionHint } from './question-ideas';
import { TankScene, TelescopeMascot } from './exp-icons';
import { EmptyState, ExpButton, ExpPill, Loading } from './exp-ui';
import { forgetStudy, readRecentStudies, type RecentStudy } from './recent-studies';
import {
  ClassroomBadge,
  redirectToJoinIfUnauthorized,
  useClassroomIdentity,
} from './classroom-identity';

interface TaskCard {
  id: string;
  key: string;
  name: string;
  grade: string;
  goals: string[];
  intro: { title: string; text: string };
  published: boolean;
  draft: boolean;
}

interface ContinueInfo extends RecentStudy {
  ok: boolean;
  removed?: boolean;
  phaseIndex: number;
  phaseTitle: string;
  status: string;
}

interface PendingGeneration {
  draftId: string;
  status: string;
  originalQuestion: string;
  refinedQuestion: string | null;
  safeErrorCode: string | null;
  hasDefinition: boolean;
  updatedAt: string;
}

const QUESTION_LIMIT = 300;

export function InquiryHome() {
  const router = useRouter();
  const [question, setQuestion] = useState('');
  const [tasks, setTasks] = useState<TaskCard[] | null>(null);
  const [continues, setContinues] = useState<ContinueInfo[]>([]);
  const [pendingGenerations, setPendingGenerations] = useState<PendingGeneration[]>([]);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const identity = useClassroomIdentity();

  useEffect(() => {
    if (identity.status === 'invalid') {
      window.location.assign('/inquiry/join');
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch('/api/inquiry/tasks', { cache: 'no-store' });
        if (response.status === 401) {
          const body = (await response.json().catch(() => null)) as unknown;
          if (redirectToJoinIfUnauthorized(401, body)) return;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = (await response.json()) as { tasks: TaskCard[] };
        if (!cancelled) setTasks(body.tasks);
      } catch {
        if (!cancelled) setError('示例任务暂时没加载出来。');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [identity.status, reload]);

  // 未确认的生成方案：刷新/换设备后仍能从这里继续，不用重新提问。
  useEffect(() => {
    if (identity.status === 'invalid') return;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch('/api/inquiry/generate/list', { cache: 'no-store' });
        if (!response.ok) return;
        const body = (await response.json()) as { generations?: PendingGeneration[] };
        if (!cancelled) {
          setPendingGenerations(
            (body.generations ?? []).filter((item) =>
              item.status !== 'confirmed' && !item.hasDefinition ? true : item.status === 'ready',
            ),
          );
        }
      } catch {
        // A failure here never blocks starting a new inquiry.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [identity.status, reload]);

  // 「继续探究」以服务端「我的探究」为准：课堂学生换浏览器/设备也能恢复。
  // 本机 localStorage 索引只作为补充（旧条目逐个快照校验，404 即删除）。
  useEffect(() => {
    if (identity.status === 'invalid') return;
    let cancelled = false;
    (async () => {
      const byId = new Map<string, ContinueInfo>();
      try {
        const response = await fetch('/api/inquiry/studies?view=home', { cache: 'no-store' });
        if (response.status === 401) {
          const body = (await response.json().catch(() => null)) as unknown;
          redirectToJoinIfUnauthorized(401, body);
          return;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = (await response.json()) as { cards: ContinueInfo[] };
        if (Array.isArray(body.cards)) {
          if (!cancelled) setContinues(body.cards);
          return;
        }
      } catch {
        // 服务端列表不可用时退回本机索引。
      }
      const recent = readRecentStudies();
      const results = await Promise.allSettled(
        recent.map(async (item): Promise<ContinueInfo> => {
          if (byId.has(item.studyId)) {
            return byId.get(item.studyId)!;
          }
          const response = await fetch(`/api/inquiry/study/${encodeURIComponent(item.studyId)}`, {
            cache: 'no-store',
          });
          if (response.status === 404) {
            forgetStudy(item.studyId);
            return { ...item, ok: false, phaseIndex: 0, phaseTitle: '', status: 'missing' };
          }
          if (response.status === 401) {
            const body = (await response.json().catch(() => null)) as unknown;
            redirectToJoinIfUnauthorized(401, body);
            throw new Error('HTTP 401');
          }
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const body = (await response.json()) as {
            status: string;
            state: { position: { phaseIndex: number } };
            task: { phases: { title: string }[] };
          };
          return {
            ...item,
            ok: true,
            phaseIndex: body.state.position.phaseIndex,
            phaseTitle: body.task.phases[body.state.position.phaseIndex]?.title ?? '',
            status: body.status,
          };
        }),
      );
      if (cancelled) return;
      for (const result of results) {
        if (result.status === 'fulfilled' && result.value.ok && !byId.has(result.value.studyId)) {
          byId.set(result.value.studyId, result.value);
        }
      }
      setContinues([...byId.values()]);
    })();
    return () => {
      cancelled = true;
    };
  }, [identity.status, reload]);

  const trimmed = question.trim();
  const canStart = trimmed.length >= 4;

  const start = () => {
    if (!canStart) {
      inputRef.current?.focus();
      return;
    }
    router.push(`/inquiry/new?q=${encodeURIComponent(trimmed)}`);
  };

  const presets = tasks ?? [];

  return (
    <ExploreShell>
      <main className="mx-auto max-w-5xl px-4 pb-4 pt-8">
        {/* 欢迎 + 提问区 */}
        <section className="exp-welcome exp-fade-up overflow-hidden rounded-3xl border border-border bg-card shadow-[var(--exp-shadow)]">
          <div className="exp-horizon">
            <div className="relative z-10">
              <h1 className="text-2xl font-bold leading-tight sm:text-4xl">
                {identity.status === 'signed-in' ? '继续你的探究吧！' : '你好，小科学家！'}
              </h1>
              <p className="mt-2 text-base leading-7">
                从一个问题出发，和 AI 导师一起做实验、找答案。
              </p>
              {identity.status === 'signed-in' ? (
                <ClassroomBadge identity={identity.identity} />
              ) : identity.status === 'anonymous' ? (
                <Link href="/inquiry/join" className="exp-class-link">
                  <School size={19} aria-hidden />
                  加入我的科学课堂 <ArrowRight size={17} aria-hidden />
                </Link>
              ) : null}
            </div>
            <div className="exp-lookout" aria-hidden="true">
              <svg viewBox="0 0 400 200" fill="none">
                <circle cx="245" cy="109" r="83" fill="#fff2bc" />
                <path d="M50 200Q138 105 225 156T400 113V200" fill="#99d9ce" />
                <path d="M0 200Q125 150 199 184Q327 116 400 156V200" fill="#65b9a0" />
                <path
                  d="M92 94a15 15 0 0 1 15-15 24 24 0 0 1 47 1 16 16 0 0 1 16 14Z M310 60a14 14 0 0 1 14-14 19 19 0 0 1 37 0 14 14 0 0 1 14 14Z"
                  fill="white"
                />
                <path
                  d="M52 114Q136 27 253 35"
                  stroke="#529990"
                  strokeWidth="2"
                  strokeDasharray="4 8"
                  strokeLinecap="round"
                />
              </svg>
              <TelescopeMascot size={158} />
            </div>
          </div>
          <div className="p-4 sm:p-7">
            {pendingGenerations.length > 0 ? (
              <div className="mt-5 rounded-3xl border border-primary/30 bg-background p-4 sm:p-5">
                <p className="flex items-center gap-1.5 text-[0.9375rem] font-bold">
                  <Sparkles className="h-4 w-4 text-primary" aria-hidden />
                  还没完成的探究计划
                </p>
                <ul className="mt-2 space-y-2">
                  {pendingGenerations.slice(0, 5).map((item) => (
                    <li key={item.draftId}>
                      <Link
                        href={`/inquiry/new?draft=${encodeURIComponent(item.draftId)}`}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-2xl px-3 py-2 text-left transition-colors hover:bg-muted"
                        data-testid={`pending-generation-${item.draftId}`}
                      >
                        <span className="min-w-0 flex-1 truncate text-[0.875rem]">
                          {item.originalQuestion}
                        </span>
                        <ExpPill tone={item.status === 'ready' ? 'success' : 'info'}>
                          {item.status === 'ready'
                            ? '方案已准备好'
                            : item.status === 'failed'
                              ? '再试一次'
                              : '继续等待'}
                        </ExpPill>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="exp-ask">
              <label htmlFor="inquiry-question" className="text-xl font-bold">
                今天，你想探究什么？
              </label>
              <textarea
                id="inquiry-question"
                aria-describedby="question-hint"
                ref={inputRef}
                className="exp-textarea mt-3 text-[1.0625rem] leading-8"
                style={{ minHeight: 110 }}
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                maxLength={QUESTION_LIMIT}
                placeholder="例如：为什么有些东西能浮在水面上？"
                onKeyDown={(event) => {
                  if (
                    !event.nativeEvent.isComposing &&
                    event.key === 'Enter' &&
                    (event.metaKey || event.ctrlKey)
                  ) {
                    event.preventDefault();
                    start();
                  }
                }}
              />
              <div className="exp-question-actions mt-3">
                <span id="question-hint" className="text-sm text-muted-foreground" role="status">
                  {questionHint(question, QUESTION_LIMIT)}
                </span>
                <ExpButton size="lg" onClick={start} disabled={!canStart} className="px-8">
                  <Compass className="h-5 w-5" aria-hidden />
                  开始探索
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </ExpButton>
              </div>
            </div>

            <QuestionIdeas
              onPick={(idea) => {
                setQuestion(idea);
                inputRef.current?.focus();
              }}
            />
          </div>
        </section>

        {/* 我的探究 */}
        <MyStudies
          items={continues}
          onChange={(id, removed) => {
            if (removed) forgetStudy(id);
            setContinues((list) =>
              list.map((item) => (item.studyId === id ? { ...item, removed } : item)),
            );
          }}
        />

        {/* 示例探究任务（弱化） */}
        <section className="mt-8">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="flex items-center gap-2 text-lg font-bold">
              <FlaskConical className="h-5 w-5 text-primary" aria-hidden />
              示例探究任务
            </h2>
            <span className="text-[0.8125rem] text-muted-foreground">
              跟着示例，试一试完整的探究过程。
            </span>
          </div>
          {error ? (
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <p role="status">{error}</p>
              <ExpButton
                variant="outline"
                onClick={() => {
                  setError(null);
                  setReload((count) => count + 1);
                }}
              >
                重新加载
              </ExpButton>
            </div>
          ) : null}
          {tasks === null && !error ? (
            <div className="mt-3">
              <Loading text="正在读取示例任务…" />
            </div>
          ) : null}
          {tasks !== null && presets.length === 0 ? (
            <div className="exp-card mt-3">
              <EmptyState title="还没有可用的示例任务" hint="直接在上面提出问题就能开始探究。" />
            </div>
          ) : null}
          <ul className="mt-3 grid gap-3 sm:grid-cols-2">
            {presets.map((task) => (
              <li key={task.key}>
                <Link
                  href={`/inquiry/${task.key}`}
                  className="exp-card exp-card-hover group flex items-center gap-4 p-4"
                >
                  <span className="shrink-0 rounded-2xl bg-[var(--exp-sky-soft)] p-1.5">
                    <TankScene size={64} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[0.9375rem] font-bold">{task.name}</span>
                      {task.draft ? <ExpPill tone="warn">试测版</ExpPill> : null}
                    </span>
                    <span className="mt-0.5 block text-[0.8125rem] text-muted-foreground">
                      适合 {task.grade} 年级 · 体验完整的六步探究
                    </span>
                  </span>
                  <ArrowRight
                    className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                    aria-hidden
                  />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </main>
    </ExploreShell>
  );
}
