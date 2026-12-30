'use client';

/**
 * 课堂管理（P5-A-1，教师端最小改造）：
 * 创建班级（生成班级码）→ 批量生成学生编号与访问码（仅创建/重置响应返回一次，
 * 供打印分发）→ 查看匿名学生列表与学习记录数量 → 重置访问码 / 停用学生。
 * 教师口令由 TeacherConsole 传入（sessionStorage + Bearer），所有请求走 teacherHeaders。
 */
import {
  ChevronDown,
  ChevronRight,
  KeyRound,
  Plus,
  Printer,
  RefreshCcw,
  School,
  UserRoundX,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

import { EmptyState, ExpButton, ExpPill, Loading } from './exp-ui';
import { teacherHeaders } from './teacher-token';

interface ClassroomSummary {
  id: string;
  code: string;
  displayName: string;
  status: 'active' | 'disabled';
  learnerCount: number;
  createdAt: string;
}

interface LearnerSummary {
  id: string;
  studentNumber: string;
  status: 'active' | 'disabled';
  studyCount: number;
  latestStudyAt: string | null;
  latestStudyStatus: string | null;
}

interface IssuedCode {
  studentNumber: string;
  accessCode: string;
}

const STATUS_LABEL: Record<string, string> = {
  created: '刚创建',
  running: '进行中',
  waiting_for_student: '等待学生',
  completed: '已完成',
  failed: '异常',
};

export function TeacherClassrooms({
  token,
  selectedClassroomId,
  onSelectClassroom,
}: {
  token: string;
  selectedClassroomId: string | null;
  onSelectClassroom: (classroomId: string | null) => void;
}) {
  const [classrooms, setClassrooms] = useState<ClassroomSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [learners, setLearners] = useState<LearnerSummary[] | null>(null);
  const [issued, setIssued] = useState<IssuedCode[] | null>(null);
  const [newName, setNewName] = useState('');
  const [count, setCount] = useState('30');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadClassrooms = useCallback(async () => {
    setError(null);
    try {
      const response = await fetch('/api/inquiry/teacher/classrooms', {
        headers: teacherHeaders(token),
        cache: 'no-store',
      });
      const body = (await response.json().catch(() => ({}))) as {
        classrooms?: ClassroomSummary[];
        error?: string;
      };
      if (!response.ok) {
        setError(body.error ?? '暂时无法读取班级列表。');
        return;
      }
      setClassrooms(body.classrooms ?? []);
    } catch {
      setError('暂时无法读取班级列表。');
    }
  }, [token]);

  useEffect(() => {
    if (token) void loadClassrooms();
  }, [loadClassrooms, token]);

  const loadLearners = useCallback(
    async (classroomId: string) => {
      setLearners(null);
      setIssued(null);
      setNotice(null);
      try {
        const response = await fetch(
          `/api/inquiry/teacher/classrooms/${encodeURIComponent(classroomId)}`,
          { headers: teacherHeaders(token), cache: 'no-store' },
        );
        const body = (await response.json().catch(() => ({}))) as {
          learners?: LearnerSummary[];
          error?: string;
        };
        if (!response.ok) {
          setError(body.error ?? '暂时无法读取学生列表。');
          return;
        }
        setLearners(body.learners ?? []);
      } catch {
        setError('暂时无法读取学生列表。');
      }
    },
    [token],
  );

  const toggle = (classroom: ClassroomSummary) => {
    const next = expandedId === classroom.id ? null : classroom.id;
    setExpandedId(next);
    if (next) void loadLearners(classroom.id);
  };

  const create = async () => {
    const name = newName.trim();
    if (!name || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch('/api/inquiry/teacher/classrooms', {
        method: 'POST',
        headers: { ...teacherHeaders(token), 'Content-Type': 'application/json' },
        body: JSON.stringify({ displayName: name }),
      });
      const body = (await response.json().catch(() => ({}))) as {
        classroom?: ClassroomSummary;
        error?: string;
      };
      if (!response.ok) {
        setError(body.error ?? '创建班级没有成功。');
        return;
      }
      setNewName('');
      await loadClassrooms();
      if (body.classroom) {
        setExpandedId(body.classroom.id);
        void loadLearners(body.classroom.id);
      }
    } catch {
      setError('网络中断，创建班级没有成功。');
    } finally {
      setBusy(false);
    }
  };

  const issueLearners = async (classroomId: string) => {
    const n = Number.parseInt(count, 10);
    if (!Number.isInteger(n) || n < 1 || n > 99 || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(
        `/api/inquiry/teacher/classrooms/${encodeURIComponent(classroomId)}/learners`,
        {
          method: 'POST',
          headers: { ...teacherHeaders(token), 'Content-Type': 'application/json' },
          body: JSON.stringify({ count: n }),
        },
      );
      const body = (await response.json().catch(() => ({}))) as {
        issued?: IssuedCode[];
        error?: string;
      };
      if (!response.ok) {
        setError(body.error ?? '生成学生编号没有成功。');
        return;
      }
      setIssued(body.issued ?? []);
      setNotice(
        body.issued && body.issued.length > 0
          ? '访问码只显示这一次，请现在记录或打印。'
          : '这些编号已经存在，原访问码继续有效（如需更换请逐个重置）。',
      );
      void loadLearners(classroomId);
      void loadClassrooms();
    } catch {
      setError('网络中断，生成学生编号没有成功。');
    } finally {
      setBusy(false);
    }
  };

  const resetCredential = async (learner: LearnerSummary) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/inquiry/teacher/classrooms/${encodeURIComponent(
          expandedId ?? '',
        )}/learners/${encodeURIComponent(learner.id)}/credential`,
        { method: 'POST', headers: teacherHeaders(token) },
      );
      const body = (await response.json().catch(() => ({}))) as {
        accessCode?: string;
        error?: string;
      };
      if (!response.ok) {
        setError(body.error ?? '重置访问码没有成功。');
        return;
      }
      setIssued([{ studentNumber: learner.studentNumber, accessCode: body.accessCode ?? '' }]);
      setNotice('新访问码只显示这一次；旧访问码已作废，该学生的登录也会同时退出。');
      void loadLearners(expandedId ?? '');
    } catch {
      setError('网络中断，重置访问码没有成功。');
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (learner: LearnerSummary, status: 'active' | 'disabled') => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/inquiry/teacher/classrooms/${encodeURIComponent(
          expandedId ?? '',
        )}/learners/${encodeURIComponent(learner.id)}/status`,
        {
          method: 'POST',
          headers: { ...teacherHeaders(token), 'Content-Type': 'application/json' },
          body: JSON.stringify({ status }),
        },
      );
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(body.error ?? '更新学生状态没有成功。');
        return;
      }
      void loadLearners(expandedId ?? '');
    } catch {
      setError('网络中断，更新学生状态没有成功。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mt-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold">课堂管理</h2>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          <input
            className="h-11 min-w-0 max-w-full flex-1 rounded-xl border-[1.5px] border-input bg-card px-3 text-[0.8125rem]"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            placeholder="班级名称，例如：三年级 2 班"
            aria-label="班级名称"
            maxLength={60}
            data-testid="classroom-name"
          />
          <ExpButton size="sm" onClick={() => void create()} disabled={!newName.trim() || busy}>
            <Plus className="h-4 w-4" aria-hidden />
            创建班级
          </ExpButton>
        </div>
      </div>

      {error ? (
        <div role="alert" className="exp-note exp-note-danger mt-3 text-[0.8125rem]">
          {error}
        </div>
      ) : null}
      {notice ? (
        <div role="status" className="exp-note exp-note-success mt-3 text-[0.8125rem]">
          {notice}
        </div>
      ) : null}

      {classrooms === null ? (
        <div className="mt-3">
          <Loading text="正在读取班级…" />
        </div>
      ) : null}

      {classrooms && classrooms.length === 0 ? (
        <div className="exp-card mt-3">
          <EmptyState
            icon={School}
            title="还没有班级"
            hint="输入班级名称创建第一个班级，创建后可添加学生并领取访问码。"
          />
        </div>
      ) : null}

      {classrooms && classrooms.length > 0 ? (
        <ul className="mt-3 space-y-2">
          {classrooms.map((classroom) => (
            <li key={classroom.id} className="exp-card overflow-hidden">
              <div className="flex flex-wrap items-center gap-2 p-3">
                <button
                  type="button"
                  className="flex min-h-11 min-w-0 flex-1 basis-44 cursor-pointer items-center gap-2 rounded-xl p-1 text-left hover:bg-muted"
                  onClick={() => toggle(classroom)}
                  aria-expanded={expandedId === classroom.id}
                  data-testid={`classroom-row-${classroom.id}`}
                >
                  {expandedId === classroom.id ? (
                    <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                  ) : (
                    <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-[0.9375rem] font-bold">{classroom.displayName}</span>
                      <span className="font-mono text-[0.8125rem] font-semibold text-primary">
                        {classroom.code}
                      </span>
                    </span>
                    <span className="text-[0.75rem] text-muted-foreground">
                      学生 {classroom.learnerCount} 人
                    </span>
                  </span>
                </button>
                {selectedClassroomId === classroom.id ? (
                  <ExpPill tone="info">记录已筛选</ExpPill>
                ) : null}
                <ExpButton
                  size="sm"
                  variant="outline"
                  onClick={(event) => {
                    event.stopPropagation();
                    onSelectClassroom(selectedClassroomId === classroom.id ? null : classroom.id);
                  }}
                  data-testid={`classroom-filter-${classroom.id}`}
                >
                  {selectedClassroomId === classroom.id ? '显示全部记录' : '只看这个班'}
                </ExpButton>
              </div>

              {expandedId === classroom.id ? (
                <div className="border-t border-border px-4 py-3">
                  {issued && issued.length > 0 ? (
                    <div
                      className="mb-4 rounded-2xl border-2 border-dashed border-primary/40 bg-[var(--exp-sky-soft)] p-4"
                      data-testid="issued-codes"
                    >
                      <p className="flex items-center gap-1.5 text-[0.8125rem] font-bold">
                        <Printer className="h-4 w-4" aria-hidden />
                        访问码（只显示这一次）
                      </p>
                      <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
                        {issued.map((entry) => (
                          <li key={entry.studentNumber} className="font-mono text-[0.875rem]">
                            <span className="mr-2 inline-block min-w-[2.5rem] font-sans font-bold">
                              {entry.studentNumber}号
                            </span>
                            {entry.accessCode}
                          </li>
                        ))}
                      </ul>
                      <ExpButton
                        size="sm"
                        variant="soft"
                        className="mt-3"
                        onClick={() => window.print()}
                      >
                        <Printer className="h-4 w-4" aria-hidden />
                        打印访问码
                      </ExpButton>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[0.8125rem] font-medium text-muted-foreground">
                      批量生成学生编号与访问码（1-99 人）：
                    </span>
                    <input
                      className="h-9 w-20 rounded-xl border-[1.5px] border-input bg-card px-3 text-center font-mono text-[0.8125rem]"
                      value={count}
                      onChange={(event) => setCount(event.target.value)}
                      inputMode="numeric"
                      aria-label="学生人数"
                      maxLength={2}
                    />
                    <ExpButton
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => void issueLearners(classroom.id)}
                      data-testid="issue-learners"
                    >
                      <Users className="h-4 w-4" aria-hidden />
                      生成
                    </ExpButton>
                  </div>

                  {learners === null ? (
                    <div className="mt-3">
                      <Loading text="正在读取学生列表…" />
                    </div>
                  ) : learners.length === 0 ? (
                    <p className="mt-3 text-[0.8125rem] text-muted-foreground">
                      还没有学生编号，输入人数生成后，把访问码打印发给学生。
                    </p>
                  ) : (
                    <ul className="mt-3 divide-y divide-border rounded-2xl border border-border">
                      {learners.map((learner) => (
                        <li
                          key={learner.id}
                          className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2"
                          data-testid={`learner-row-${learner.studentNumber}`}
                        >
                          <span className="font-mono text-[0.875rem] font-bold">
                            {learner.studentNumber}号
                          </span>
                          <span className="min-w-0 flex-1 text-[0.75rem] text-muted-foreground">
                            探究记录 {learner.studyCount} 条
                            {learner.latestStudyAt
                              ? ` · 最近 ${new Date(learner.latestStudyAt).toLocaleString('zh-CN')}（${STATUS_LABEL[learner.latestStudyStatus ?? ''] ?? '进行中'}）`
                              : ' · 尚未开始'}
                          </span>
                          {learner.status === 'disabled' ? (
                            <ExpPill tone="danger">已停用</ExpPill>
                          ) : (
                            <ExpPill tone="success">正常</ExpPill>
                          )}
                          <ExpButton
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => void resetCredential(learner)}
                            data-testid={`reset-credential-${learner.studentNumber}`}
                          >
                            <RefreshCcw className="h-3.5 w-3.5" aria-hidden />
                            重置访问码
                          </ExpButton>
                          <ExpButton
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={() =>
                              void setStatus(
                                learner,
                                learner.status === 'active' ? 'disabled' : 'active',
                              )
                            }
                            data-testid={`toggle-learner-${learner.studentNumber}`}
                          >
                            {learner.status === 'active' ? (
                              <>
                                <UserRoundX className="h-3.5 w-3.5" aria-hidden />
                                停用
                              </>
                            ) : (
                              '恢复访问'
                            )}
                          </ExpButton>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      <p className="mt-3 flex items-start gap-1.5 text-[0.75rem] text-muted-foreground">
        <KeyRound className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        试用版使用共享教师口令。请妥善保管，使用后退出教师端。
      </p>
    </section>
  );
}
