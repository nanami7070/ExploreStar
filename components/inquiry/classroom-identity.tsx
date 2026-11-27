'use client';

/**
 * 课堂身份（P5-A-1）：学生端读取/展示当前课堂身份、退出课堂。
 *
 * 身份完全由服务端 Cookie（HttpOnly）决定，前端只拿到展示信息；
 * 会话失效（401）时提示重新加入，退出会撤销服务端会话并清空本机
 * 「我的探究」索引，保证共享设备上切换学生不残留上一位同学的数据。
 */
import { useRouter } from 'next/navigation';
import { DoorOpen } from 'lucide-react';
import { useEffect, useState } from 'react';

import { ExpPill } from './exp-ui';
import { clearRecentStudies } from './recent-studies';

export interface ClassroomIdentityInfo {
  learnerId: string;
  studentNumber: number;
  classroomId: string;
  classroomCode: string;
  classroomName: string;
}

/** 两位编号：03、12。 */
export function formatClassroomStudentNumber(number: number): string {
  return String(number).padStart(2, '0');
}

export type ClassroomIdentityState =
  | { status: 'loading' }
  | { status: 'anonymous' }
  | { status: 'signed-in'; identity: ClassroomIdentityInfo }
  | { status: 'invalid' };

/**
 * 学生端 API 的 401 兜底：课堂会话失效（被重置/停用/过期）时，owner 解析
 * 拒绝请求并返回 401；匿名模式永远不会 401，因此可安全跳回加入页。
 * ACCESS_CODE 门的 401 是 {success:false, errorCode:'INVALID_REQUEST'}，
 * 与课堂会话失效的 {error:{code:'INVALID_CREDENTIAL'}} 不同，不跳转。
 */
export function isClassroomSessionInvalid(status: number, body: unknown): boolean {
  if (status !== 401) return false;
  const parsed = body as { errorCode?: string; error?: { code?: string } } | null;
  if (parsed && typeof parsed === 'object' && parsed.errorCode === 'INVALID_REQUEST') return false;
  return true;
}

/** 会话失效时跳回加入页；返回是否发生了跳转。 */
export function redirectToJoinIfUnauthorized(status: number, body: unknown): boolean {
  if (!isClassroomSessionInvalid(status, body)) return false;
  window.location.assign('/inquiry/join');
  return true;
}

export function useClassroomIdentity(): ClassroomIdentityState {
  const [state, setState] = useState<ClassroomIdentityState>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch('/api/classroom/me', { cache: 'no-store' });
        if (cancelled) return;
        if (response.status === 401) {
          setState({ status: 'invalid' });
          return;
        }
        if (!response.ok) {
          setState({ status: 'anonymous' });
          return;
        }
        const body = (await response.json()) as { identity: ClassroomIdentityInfo | null };
        if (cancelled) return;
        setState(
          body.identity ? { status: 'signed-in', identity: body.identity } : { status: 'anonymous' },
        );
      } catch {
        if (!cancelled) setState({ status: 'anonymous' });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return state;
}

export interface ClassroomBadgeProps {
  identity: ClassroomIdentityInfo;
  onLoggedOut?: () => void;
}

/** 顶栏身份徽标 + 退出按钮。 */
export function ClassroomBadge({ identity, onLoggedOut }: ClassroomBadgeProps) {
  const router = useRouter();
  const [leaving, setLeaving] = useState(false);

  const logout = async () => {
    if (leaving) return;
    setLeaving(true);
    try {
      await fetch('/api/classroom/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
    } catch {
      // 服务端撤销失败也继续本地清理：Cookie 失效后数据自然不可达。
    }
    clearRecentStudies();
    router.replace('/inquiry/join');
    router.refresh();
    onLoggedOut?.();
  };

  return (
    <span className="flex items-center gap-2" data-testid="classroom-badge">
      <ExpPill tone="info">
        {identity.classroomName} · {formatClassroomStudentNumber(identity.studentNumber)}号
      </ExpPill>
      <button
        type="button"
        onClick={() => void logout()}
        disabled={leaving}
        className="exp-pill exp-pill-neutral inline-flex items-center gap-1.5 hover:bg-muted"
        data-testid="classroom-logout"
      >
        <DoorOpen className="h-3.5 w-3.5" aria-hidden />
        {leaving ? '正在退出…' : '退出课堂'}
      </button>
    </span>
  );
}
