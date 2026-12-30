import { describe, it, expect } from 'vitest';
import { generatedTrial } from '@/lib/inquiry/experiments/generated';
import { readGeneratedLab, generateFreeLab } from '@/lib/inquiry/generation/open-widget';
import { parseTaskDefinitionDraft } from '@/lib/inquiry/generation/task-schema';
import { observationDraft } from './_generation-fixtures';
import { compileTask } from '@/lib/inquiry/generation/compile-task';
import {
  startSession,
  submitSubmission,
  completePhase,
  recordObservation,
} from '@/lib/inquiry/domain/transition';

const data = {
  title: '纸桥',
  limit: '仅示意',
  question: '怎样变化？',
  controls: [
    { name: '形状', options: ['平铺', '折叠'] },
    { name: '层数', options: ['一层', '两层'] },
  ],
  predictions: ['多', '少'],
  results: ['甲', '乙', '丙', '丁'],
};
const widget =
  '<!DOCTYPE html><html><body><script type="application/json" id="widget-config">' +
  JSON.stringify(data) +
  '</script><script id="scene">function draw(ctx,i,j,t,result){ctx.fillRect(0,0,i+1,j+1)}</script></body></html>';
describe('generated topic-independent experiments', () => {
  it('matches both independent variables to the frozen results', () => {
    const lab = readGeneratedLab(widget)!;
    expect(generatedTrial(lab, [1, 0])?.result).toBe('丙');
    expect(generatedTrial(lab, [0, 1])?.result).toBe('乙');
    for (const s of [[-1, 0], [0, 2], [1], [0.1, 0]]) expect(generatedTrial(lab, s)).toBeNull();
  });
  it('rejects incomplete and external widgets', () => {
    expect(readGeneratedLab(widget.replace(',"丁"', ''))).toBeNull();
    expect(readGeneratedLab(widget.replace('ctx.fillRect', 'fetch'))).toBeNull();
    expect(readGeneratedLab('<html></html>')).toBeNull();
  });
  it('only publishes a reviewed widget, retrying after feedback', async () => {
    const replies = [widget, '{"pass":false,"reason":"再检查"}', widget, '{"pass":true}'];
    expect((await generateFreeLab(async () => replies.shift()!, '纸桥', '对比'))?.title).toBe(
      '纸桥',
    );
    expect(replies).toHaveLength(0);
  });
  it('falls back on rejected generations', async () => {
    const replies = [widget, '{"pass":false}', widget, '{"pass":false}'];
    expect(await generateFreeLab(async () => replies.shift()!, '纸桥', '对比')).toBeNull();
  });
  it('recognizes valid model output nested under context', () => {
    const { name, refinedQuestion, context, ...rest } = observationDraft();
    expect(
      parseTaskDefinitionDraft(
        JSON.stringify({
          name,
          refinedQuestion,
          context: { ...context, ...rest, experimentCapability: 'simulation' },
        }),
      )?.experimentCapability,
    ).toBe('simulation');
  });
  it('rebuilds AI evidence from the stored task; keeps real observations separate', () => {
    const task = compileTask(observationDraft());
    task.generatedLab = readGeneratedLab(widget)!;
    let s = startSession(task).state;
    for (const [i, content] of [
      { text: '问题？' },
      { text: '猜想' },
      { materialIds: [task.materials[0].id], changedCondition: '条件', safetyConfirmed: true },
    ].entries()) {
      s = submitSubmission(task, s, { submissionId: 'step' + i, content }).state;
      s = completePhase(task, s).state;
    }
    const a = { observationId: 'trial', guess: '多', observation: '自行填写' };
    const row = recordObservation(task, s, { ...a, settings: [1, 0] }).state.collected.evidence
      .observations[0];
    expect(row.simulation?.law).toBe('generated');
    expect(row.observation).toContain('丙');
    expect(row.observation).not.toContain('自行填写');
    expect(
      recordObservation(task, s, a).state.collected.evidence.observations[0].simulation,
    ).toBeUndefined();
    expect(() => recordObservation(task, s, { ...a, settings: [9, 9] })).toThrow();
  });
});
