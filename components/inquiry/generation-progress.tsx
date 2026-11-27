'use client';

/**
 * Real generation progress (P5-A-2). Each step reflects a server-owned event,
 * never a timer-made-up percentage. Steps are shown as done / active / pending.
 */
import { AlertTriangle, Check, LoaderCircle, Sparkles } from 'lucide-react';

import {
  GENERATION_ERROR_MESSAGES,
  type GenerationErrorCode,
  type GenerationStatus,
} from '@/lib/inquiry/domain/generation';
import { ExpButton } from './exp-ui';

const STEPS: { key: GenerationStatus; label: string; hint: string }[] = [
  { key: 'validating', label: '理解你的科学问题', hint: '正在理解你想研究的科学问题……' },
  { key: 'generating', label: '设计探究方案', hint: '正在为你的问题设计六个探究步骤……' },
  { key: 'checking', label: '检查方案', hint: '正在检查实验是否安全、适合你完成……' },
  { key: 'ready', label: '完成', hint: '你的科学探究计划准备好了！' },
];

function stepIndex(status: GenerationStatus): number {
  const order: GenerationStatus[] = ['created', 'validating', 'generating', 'checking', 'ready'];
  return order.indexOf(status);
}

export function GenerationProgress({
  status,
  question,
  errorCode,
  reconnecting,
  onRetry,
  onEditQuestion,
  onCancel,
}: {
  status: GenerationStatus;
  question: string;
  errorCode: GenerationErrorCode | null;
  reconnecting: boolean;
  onRetry: () => void;
  onEditQuestion: () => void;
  onCancel: () => void;
}) {
  const failed = status === 'failed';
  const current = stepIndex(status);

  return (
    <section className="exp-card mt-6 px-6 py-10 sm:px-8">
      <div className="flex flex-col items-center text-center">
        <span className="grid h-16 w-16 place-items-center rounded-full bg-[var(--exp-teal-soft)] text-[var(--exp-teal)]">
          {failed ? (
            <AlertTriangle className="h-8 w-8" aria-hidden />
          ) : (
            <Sparkles className="h-8 w-8" aria-hidden />
          )}
        </span>
        <h2 className="mt-4 text-xl font-bold">
          {failed ? '这次没有准备好' : '正在为你准备科学探究计划……'}
        </h2>
        <p className="mt-1 text-[0.875rem] text-muted-foreground">
          你的科学问题已经收到啦！我们正在把它变成一场有趣的科学探索。
        </p>
        <p className="mt-3 max-w-xl rounded-2xl bg-[var(--exp-sky-soft)] px-4 py-2 text-[0.9375rem]">
          「{question}」
        </p>
      </div>

      {reconnecting ? (
        <p className="mt-5 text-center text-[0.8125rem] text-muted-foreground" role="status">
          连接暂时中断，正在重新连接…你的问题已经保存。
        </p>
      ) : null}

      {!failed ? (
        <ol className="mx-auto mt-8 max-w-md space-y-3" aria-label="生成进度">
          {STEPS.map((step, index) => {
            const done = current > index;
            const active = current === index;
            return (
              <li
                key={step.key}
                className={`flex items-center gap-3 rounded-2xl border px-4 py-3 ${
                  active ? 'border-primary/40 bg-card' : 'border-transparent'
                }`}
                data-testid={`generation-step-${step.key}`}
                data-state={done ? 'done' : active ? 'active' : 'pending'}
              >
                <span
                  className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-[0.875rem] ${
                    done
                      ? 'bg-primary text-primary-foreground'
                      : active
                        ? 'bg-[var(--exp-teal-soft)] text-[var(--exp-teal)]'
                        : 'bg-muted text-muted-foreground'
                  }`}
                >
                  {done ? (
                    <Check className="h-4 w-4" aria-hidden />
                  ) : active ? (
                    <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />
                  ) : (
                    index + 1
                  )}
                </span>
                <span className="min-w-0">
                  <span className={`block text-[0.9375rem] ${active || done ? 'font-bold' : ''}`}>
                    {step.label}
                  </span>
                  {active ? (
                    <span className="block text-[0.8125rem] text-muted-foreground">{step.hint}</span>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ol>
      ) : (
        <div className="mx-auto mt-6 max-w-md" role="alert">
          <p className="text-center text-[0.9375rem] leading-7">
            {errorCode ? GENERATION_ERROR_MESSAGES[errorCode] : '这次没能准备好，请再试一次。'}
          </p>
          <p className="mt-2 text-center text-[0.8125rem] text-muted-foreground">
            你的问题已经保存，不用重新输入。
          </p>
        </div>
      )}

      <div className="mt-8 flex flex-wrap justify-center gap-2">
        {failed ? (
          <>
            <ExpButton onClick={onRetry} data-testid="generation-retry">
              重新生成
            </ExpButton>
            <ExpButton variant="outline" onClick={onEditQuestion}>
              修改我的问题
            </ExpButton>
          </>
        ) : (
          <>
            <ExpButton variant="ghost" onClick={onCancel} data-testid="generation-cancel">
              停止生成
            </ExpButton>
            <ExpButton variant="ghost" onClick={onEditQuestion}>
              返回修改问题
            </ExpButton>
          </>
        )}
      </div>
      {!failed ? (
        <p className="mt-4 text-center text-[0.75rem] text-muted-foreground">
          设计科学探究需要一点时间，如果离开这个页面，回来后仍能在首页找到这次计划。
        </p>
      ) : null}
    </section>
  );
}
