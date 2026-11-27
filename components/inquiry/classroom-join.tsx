'use client';

/**
 * 加入课堂页（P5-A-1）：「加入我的科学课堂」。
 *
 * 三个输入：班级码、班内编号、学生访问码。语言面向小学三至四年级：
 * 每格都有说明，编号支持前导零，班级码/访问码大小写与分隔符都接受。
 * 成功即自动进入探究首页；失败只显示统一提示，不透露编号是否存在。
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, KeyRound, ListOrdered, LogIn, School } from 'lucide-react';
import { useState } from 'react';

import { ExploreShell } from './exp-shell';
import { TankScene } from './exp-icons';
import { ExpButton, Loading } from './exp-ui';

export function ClassroomJoin() {
  const router = useRouter();
  const [classCode, setClassCode] = useState('');
  const [studentNumber, setStudentNumber] = useState('');
  const [accessCode, setAccessCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);

  const canSubmit = classCode.trim() !== '' && studentNumber.trim() !== '' && accessCode.trim() !== '';

  const join = async () => {
    if (!canSubmit || joining) return;
    setJoining(true);
    setError(null);
    try {
      const response = await fetch('/api/classroom/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          classCode: classCode.trim(),
          studentNumber: studentNumber.trim(),
          accessCode: accessCode.trim(),
        }),
      });
      const body = (await response.json().catch(() => null)) as
        | { error?: string; identity?: { classroomName: string } }
        | null;
      if (response.ok && body?.identity) {
        router.replace('/inquiry');
        router.refresh();
        return;
      }
      setError(body?.error ?? '没有加入成功，请检查后再试一次。');
    } catch {
      setError('网络好像开小差了，请稍后再试。');
    } finally {
      setJoining(false);
    }
  };

  return (
    <ExploreShell>
      <main className="mx-auto max-w-xl px-4 pb-4 pt-10">
        <section className="exp-fade-up rounded-3xl border border-border bg-card p-6 shadow-[var(--exp-shadow-sm)] sm:p-8">
          <div className="flex items-center gap-3">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-[var(--exp-sky-soft)]">
              <School className="h-6 w-6 text-primary" aria-hidden />
            </span>
            <div>
              <h1 className="text-2xl font-bold leading-tight">加入我的科学课堂</h1>
              <p className="text-[0.875rem] text-muted-foreground">
                拿出老师发给你的小卡片，把上面的三个信息填进来
              </p>
            </div>
          </div>

          <form
            className="mt-6 space-y-5"
            onSubmit={(event) => {
              event.preventDefault();
              void join();
            }}
          >
            <div>
              <label htmlFor="classroom-code" className="flex items-center gap-1.5 font-bold">
                <School className="h-4 w-4 text-primary" aria-hidden />
                班级码
              </label>
              <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
                卡片上 6 个字母或数字的组合，例如 <span className="font-semibold">ABC-123</span>
              </p>
              <input
                id="classroom-code"
                className="exp-input mt-2 text-center font-mono text-lg tracking-[0.35em] uppercase"
                value={classCode}
                onChange={(event) => setClassCode(event.target.value)}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={8}
                placeholder="ABC-123"
                data-testid="join-classcode"
              />
            </div>

            <div>
              <label htmlFor="student-number" className="flex items-center gap-1.5 font-bold">
                <ListOrdered className="h-4 w-4 text-primary" aria-hidden />
                我的编号
              </label>
              <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
                老师给你安排的第几号，比如 <span className="font-semibold">03</span>，写 3 也可以
              </p>
              <input
                id="student-number"
                className="exp-input mt-2 text-center font-mono text-lg"
                value={studentNumber}
                onChange={(event) => setStudentNumber(event.target.value)}
                inputMode="numeric"
                autoComplete="off"
                maxLength={3}
                placeholder="03"
                data-testid="join-studentnumber"
              />
            </div>

            <div>
              <label htmlFor="access-code" className="flex items-center gap-1.5 font-bold">
                <KeyRound className="h-4 w-4 text-primary" aria-hidden />
                学生访问码
              </label>
              <p className="mt-0.5 text-[0.8125rem] text-muted-foreground">
                你自己的 8 位访问码，例如 <span className="font-semibold">K7M2-PQ5X</span>
                。要保管好，别人不知道你的访问码
              </p>
              <input
                id="access-code"
                className="exp-input mt-2 text-center font-mono text-lg tracking-[0.25em] uppercase"
                value={accessCode}
                onChange={(event) => setAccessCode(event.target.value)}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={9}
                placeholder="K7M2-PQ5X"
                data-testid="join-accesscode"
              />
            </div>

            {error ? (
              <p
                className="rounded-2xl bg-destructive/10 px-4 py-3 text-[0.875rem] font-medium text-destructive"
                role="alert"
                data-testid="join-error"
              >
                {error}
              </p>
            ) : null}

            <ExpButton
              size="lg"
              className="w-full justify-center"
              disabled={!canSubmit || joining}
              type="submit"
              data-testid="join-submit"
            >
              {joining ? (
                <Loading text="正在进入…" />
              ) : (
                <>
                  <LogIn className="h-5 w-5" aria-hidden />
                  进入科学课堂
                  <ArrowRight className="h-4 w-4" aria-hidden />
                </>
              )}
            </ExpButton>
          </form>

          <p className="mt-5 text-center text-[0.8125rem] text-muted-foreground">
            不用填真名，也不用注册账号。忘记了怎么办？
            <Link href="/teacher" className="ml-1 font-medium text-primary hover:underline">
              请老师帮忙
            </Link>
          </p>
        </section>

        <div className="mt-6 flex justify-center opacity-90">
          <TankScene size={96} />
        </div>
      </main>
    </ExploreShell>
  );
}
