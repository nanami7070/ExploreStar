import { describe, expect, it } from 'vitest';
import { calculate, matchLaw } from '@/lib/inquiry/experiments/dynamic';
import { compileWidget } from '@/lib/inquiry/generation/simulation';
import { compileTask } from '@/lib/inquiry/generation/compile-task';
import { observationDraft } from './_generation-fixtures';
import {
  startSession,
  recordObservation,
  submitSubmission,
  completePhase,
} from '@/lib/inquiry/domain/transition';
const html =
  '<input type="range" id="v0" value="40">' +
  ['bob', 'hook']
    .map((id) => '<svg id="' + id + '"><circle r="22" onload="ignored()" fill="url(other)"/></svg>')
    .join('');
describe('OpenMAIC inquiry simulations', () => {
  it('balances equal moments and resolves both directions', () => {
    expect(calculate('lever', [2, 2, 1, 4]).result).toBe('保持平衡');
    expect(calculate('lever', [3, 2, 1, 4]).result).toBe('左边下沉');
    expect(calculate('lever', [1, 2, 1, 4]).result).toBe('右边下沉');
  });
  it('uses solar elevation and vertical stick height', () => {
    expect(calculate('shadow', [45, 10]).value).toBeCloseTo(10);
    expect(calculate('shadow', [30, 10]).value).toBeCloseTo(17.3205);
    expect(calculate('shadow', [60, 10]).value).toBeCloseTo(5.7735);
  });
  it('quadrupling length doubles the period', () => {
    expect(calculate('pendulum', [100]).value).toBeCloseTo(2 * calculate('pendulum', [25]).value);
  });
  it('rejects unsupported settings', () => {
    for (const input of [[0], [101], [NaN], [10.5], [20, 20]])
      expect(() => calculate('pendulum', input)).toThrow();
  });
  it('limits simulation scope', () => {
    expect(matchLaw('单摆摆长怎样影响往返时间？')).toBe('pendulum');
    expect(matchLaw('跷跷板怎么平衡？')).toBe('lever');
    expect(matchLaw('太阳高度和影子长度的关系')).toBe('shadow');
    for (const q of [
      '绿豆生长',
      '手电筒和太阳照出的影子长短',
      '摆球质量和摆长如何影响周期',
      '太阳下影子长短与季节的关系',
    ])
      expect(matchLaw(q)).toBeUndefined();
  });
  it('never renders generated scripts, links or event handlers', () => {
    const sim = compileWidget('pendulum', html + '<script>ignored()</script>');
    expect(sim?.parts[0]).toEqual([{ tag: 'circle', attrs: { r: '22' } }]);
    expect(compileWidget('shadow', html)).toBeNull();
    expect(compileWidget('pendulum', html.replace('40', '999'))).toBeNull();
  });
  it('recomputes simulated evidence and separates physical observations', () => {
    const task = compileTask(observationDraft());
    task.simulation = compileWidget('pendulum', html)!;
    let state = startSession(task).state;
    for (const [i, content] of [
      { text: '摆长的影响？' },
      { text: '更慢' },
      { materialIds: [task.materials[0].id], changedCondition: '摆长', safetyConfirmed: true },
    ].entries()) {
      state = submitSubmission(task, state, { submissionId: 's' + i, content }).state;
      state = completePhase(task, state).state;
    }
    const payload = { observationId: 'obs', guess: '我猜不到1秒', observation: '自己看到的结果' };
    const row = recordObservation(task, state, { ...payload, settings: [100] }).state.collected
      .evidence.observations[0];
    expect(row.observation).toContain('2.01');
    expect(row.simulation?.law).toBe('pendulum');
    expect(
      recordObservation(task, state, payload).state.collected.evidence.observations[0].simulation,
    ).toBeUndefined();
    expect(() => recordObservation(task, state, { ...payload, settings: [999] })).toThrow();
  });
});
