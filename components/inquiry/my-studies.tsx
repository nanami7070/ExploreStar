'use client';

import Link from 'next/link';
import { ArchiveRestore, Sparkles, Trash2 } from 'lucide-react';
import { useState, useRef, useEffect } from 'react';
import { ExpButton } from './exp-ui';
import { redirectToJoinIfUnauthorized } from './classroom-identity';

interface Card {
  studyId: string;
  taskName: string;
  updatedAt: string;
  phaseIndex: number;
  phaseTitle: string;
  status: string;
  removed?: boolean;
}

function progress(c: Card) {
  return c.status === 'completed' ? '已完成' : `第 ${c.phaseIndex + 1} 步 · ${c.phaseTitle}`;
}
function time(c: Card) {
  if (!c.updatedAt) return '';
  return new Date(c.updatedAt).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function MyStudies({
  items,
  onChange,
}: {
  items: Card[];
  onChange: (id: string, removed: boolean) => void;
}) {
  const [target, setTarget] = useState<Card | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const removed = items.filter((c) => c.removed);
  const visible = items.filter((c) => !c.removed);
  useEffect(() => {
    if (target) dialog.current?.showModal();
  }, [target]);
  async function change(card: Card, remove: boolean) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/inquiry/studies', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studyId: card.studyId, removed: remove }),
      });
      if (
        res.status === 401 &&
        redirectToJoinIfUnauthorized(401, await res.json().catch(() => null))
      )
        return;
      if (!res.ok || (await res.json()).removed !== remove) throw new Error();
      dialog.current?.close();
      setTarget(null);
      onChange(card.studyId, remove);
      setNotice(remove ? '已从首页移除。可以在“已移除”中找回。' : '已恢复到“我的探究”。');
      heading.current?.focus({ preventScroll: true });
    } catch {
      setError('暂时没有保存成功，请重试。');
    } finally {
      setBusy(false);
    }
  }
  if (!items.length) return null;
  return (
    <section className="mt-8">
      <h2 ref={heading} tabIndex={-1} className="flex items-center gap-2 text-lg font-bold">
        <Sparkles className="h-5 w-5 text-[var(--exp-sun)]" aria-hidden />
        我的探究
      </h2>
      <p className="text-sm text-primary mt-1" role="status">
        {notice}
      </p>
      {error && !target && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <ul className="mt-3 grid gap-3 md:grid-cols-2">
        {visible.map((c) => (
          <li key={c.studyId} className="exp-card flex items-center pr-2">
            <Link
              href={`/inquiry/study/${c.studyId}`}
              className="flex min-w-0 flex-1 items-center gap-3 rounded-3xl p-3 hover:bg-muted sm:p-4"
            >
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-primary font-bold text-white">
                {c.status === 'completed' ? '✓' : c.phaseIndex + 1 + '/6'}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block break-words font-semibold">{c.taskName}</span>
                <span className="block text-sm text-muted-foreground">
                  {c.status === 'completed' ? '已完成' : c.phaseTitle}
                </span>
                {c.updatedAt && (
                  <span className="block text-xs text-muted-foreground">{time(c)}</span>
                )}
              </span>
              <span className="shrink-0 text-sm font-semibold text-primary">
                {c.status === 'completed' ? '查看报告' : '继续探究'}
              </span>
            </Link>
            <button
              type="button"
              aria-label={`移除《${c.taskName}》${progress(c)} ${time(c)}`}
              title="从首页移除"
              disabled={busy}
              className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-xl text-muted-foreground hover:bg-red-50 hover:text-destructive"
              onClick={() => {
                setError('');
                setTarget(c);
              }}
            >
              <Trash2 size={19} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {!!removed.length && (
        <details className="mt-3 rounded-2xl border border-border bg-card px-4">
          <summary className="cursor-pointer py-3 font-semibold text-primary">
            已移除（{removed.length}）
          </summary>
          {removed.map((c) => (
            <div
              key={c.studyId}
              className="flex items-center justify-between gap-2 border-t border-border py-3"
            >
              <div className="min-w-0 break-words">
                <b>{c.taskName}</b>
                <p className="text-sm text-muted-foreground">
                  {progress(c)} · {time(c)}
                </p>
              </div>
              <ExpButton
                size="sm"
                variant="outline"
                className="shrink-0"
                disabled={busy}
                onClick={() => change(c, false)}
              >
                <ArchiveRestore size={17} aria-hidden />
                恢复
              </ExpButton>
            </div>
          ))}
        </details>
      )}
      <dialog
        ref={dialog}
        aria-labelledby="remove-title"
        aria-describedby="remove-body"
        className="m-auto w-[min(25rem,92vw)] rounded-3xl bg-card p-6 text-foreground shadow-xl backdrop:bg-black/35"
        onCancel={(e) => {
          if (busy) e.preventDefault();
          else setTarget(null);
        }}
      >
        <h3 id="remove-title" className="text-xl font-bold">
          从首页移除这次探究？
        </h3>
        {target && (
          <div id="remove-body">
            <div className="my-4 break-words rounded-xl bg-muted p-3">
              <strong>{target.taskName}</strong>
              <p>{progress(target)}</p>
              <p className="text-sm text-muted-foreground">{time(target)}</p>
            </div>
            <p>进度和报告都会保留，老师仍可查看。你可以在“已移除”里恢复。</p>
            {error && (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            )}
            <div className="mt-5 flex justify-end gap-3">
              <ExpButton
                variant="outline"
                disabled={busy}
                onClick={() => {
                  dialog.current?.close();
                  setTarget(null);
                  setError('');
                }}
              >
                取消
              </ExpButton>
              <ExpButton disabled={busy} onClick={() => change(target, true)}>
                {busy ? '正在移除…' : '确认移除'}
              </ExpButton>
            </div>
          </div>
        )}
      </dialog>
    </section>
  );
}
