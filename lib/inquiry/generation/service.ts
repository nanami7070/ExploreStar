/**
 * Orchestrates one task-definition generation: prompt → model → zod → compile.
 *
 * The caller receives a domain `InquiryTask` or `null`. Nothing from the
 * model reaches the state machine without passing the schema and the
 * compiler — phase structure, checks, experiment capability and provenance
 * are all assigned server-side.
 */
import { callLLM } from '@/lib/ai/llm';
import type { InquiryTask } from '@/lib/inquiry/domain/types';
import { LIQUID_CATALOG, MATERIAL_CATALOG } from '@/lib/inquiry/experiments/catalog';
import type { ResolvedModel } from '@/lib/server/resolve-model';

import { laws, matchLaw } from '../experiments/dynamic';
import { generateFreeLab } from './open-widget';
import { createSimulation } from './simulation';
import { compileTask } from './compile-task';
import { parseTaskDefinitionDraft } from './task-schema';

const STAGE = 'inquiry-tutor' as const;
const DISABLED_THINKING = { mode: 'disabled' } as const;

export interface GenerateTaskInput {
  /** The student's own words. */
  originalQuestion: string;
  /** The refined question agreed during understanding. */
  refinedQuestion: string;
  /** Optional feedback used to regenerate a version. */
  feedback?: string;
}

function systemPrompt(): string {
  const catalog = MATERIAL_CATALOG.map(
    (material) => `${material.name}(${material.id}, ${material.density})`,
  ).join('、');
  const liquids = LIQUID_CATALOG.map(
    (liquid) => `${liquid.name}(${liquid.id}, ${liquid.density})`,
  ).join('、');
  return [
    '你是一名小学科学教研员,要为一个三~四年级学生设计完整的六阶段科学探究任务。',
    '只输出一个 JSON 对象,不要 markdown 代码块,不要解释。',
    '',
    'JSON 结构:',
    '{',
    '  "name": "探究任务名称,不超过20字",',
    '  "refinedQuestion": "规范化后的探究问题,不超过80字",',
    '  "context": {"title": "情境标题,不超过15字", "text": "贴近生活的情境描述,不超过150字"},',
    '  "objectives": ["本次探究目标,3条左右,每条不超过50字"],',
    '  "concepts": ["涉及的简单科学概念,2-3条"],',
    '  "materials": [{"id": "英文小写短横线id", "name": "材料中文名"}],',
    '  "liquids": [{"id": "water", "name": "清水"}],',
    '  "safety": ["安全提醒,2-4条"],',
    '  "suggestedTrials": 3,',
    '  "experimentCapability": "simulation 或 observation 或 density-compare",',
    '  "phases": [',
    '    {"id":"question","title":"提出问题","goal":"本阶段学习目标","studentTasks":["学生要完成的操作"],"tutorGuidance":"导师在这个阶段的引导问题"},',
    '    {"id":"hypothesis","title":"猜想与假设","goal":"...","studentTasks":["..."],"tutorGuidance":"..."},',
    '    {"id":"experiment-design","title":"设计实验","goal":"...","studentTasks":["..."],"tutorGuidance":"..."},',
    '    {"id":"evidence","title":"收集证据","goal":"...","studentTasks":["..."],"tutorGuidance":"..."},',
    '    {"id":"analysis","title":"分析结果","goal":"...","studentTasks":["..."],"tutorGuidance":"..."},',
    '    {"id":"reflection","title":"反思与修正","goal":"...","studentTasks":["..."],"tutorGuidance":"..."}',
    '  ]',
    '}',
    '',
    '规则:',
    '1. phases 必须恰好 6 个,id 与顺序固定为 question,hypothesis,experiment-design,evidence,analysis,reflection,不能增删、改名或调换顺序。',
    '2. materials 至少 1 种。即使是观察类任务,也要列出观察所需的材料或对象(例如绿豆、花盆、水)。',
    '3. 对任意学科判断能否通过改变条件、根据明确科学原理观察对应现象。只要适合通过动画、示意或对比呈现（包括抽象过程、看不见的变化和用图形表示的变化），优先填 "simulation"，不限题材，不需要已有实验装置。需要采集真实数据、个体自然变化、开放调查、难以可靠模拟或危险操作填 "observation"。只有问题明确关于物体在水中浮沉、',
    '   并且 materials/liquids 全部使用下面目录里的 id 时,才可以填 "density-compare":',
    `   固体目录: ${catalog}; 液体目录: ${liquids}。`,
    '   比较清水与盐水时选 water 和 salt-water，优先保留学生点名的物体。鸡蛋用 egg，马铃薯块用 potato。若未指定物体，可用鸡蛋和石块作比较。盐度由系统提供，不要预告结果。',
    '   填 simulation 时给出合理的对比条件，不承诺模拟必定成功，保留观察替代方案。填 observation 时,不要在任务里声称有模拟实验;evidence 阶段应写成"做真实的观察并记录"。',
    '4. 绝不能建议危险操作:不用火、不碰电、不品尝实验材料、不用化学药品、不用尖锐物对着人。',
    '   需要成人陪同的真实实验,必须在 safety 里写明。',
    '5. 语言面向 9-10 岁学生:句子短、具体、可操作;不用公式、不用专业术语。',
    '6. 整份 JSON 不超过 1800 字,每个字段简洁;不要输出超出结构之外的字段。',
  ].join('\n');
}

function userPrompt(input: GenerateTaskInput): string {
  const lines = [
    `学生的原始问题:「${input.originalQuestion}」`,
    `商定的探究问题:「${input.refinedQuestion}」`,
  ];
  if (input.feedback?.trim()) {
    lines.push(`学生对上一版方案的修改意见:「${input.feedback.trim()}」请按这个意见调整。`);
  }
  return lines.join('\n');
}

/** One model completion; injected so tests never call a provider. */
export interface Completion {
  (system: string, prompt: string): Promise<string>;
}

export function modelCompletion(resolved: ResolvedModel): Completion {
  return async (system, prompt) => {
    const result = await callLLM(
      {
        model: resolved.model,
        system,
        prompt,
        temperature: 0.5,
        maxOutputTokens: 3000,
        maxRetries: 0,
        timeout: 50_000,
      },
      STAGE,
      undefined,
      DISABLED_THINKING,
      { serverManaged: resolved.serverManaged },
    );
    return result.text;
  };
}

export async function generateTaskDefinition(
  complete: Completion,
  input: GenerateTaskInput,
): Promise<InquiryTask | null> {
  try {
    const started = Date.now();
    const raw = await complete(systemPrompt(), userPrompt(input));
    const draft = parseTaskDefinitionDraft(raw);
    if (!draft) {
      // Server-side diagnostics only; the student sees a friendly retry.
      console.warn('[inquiry-generation] unparseable task draft:', raw.slice(0, 1500));
      return null;
    }
    const law = matchLaw(input.refinedQuestion);
    if (law || !/沉浮|浮沉|沉|浮|漂/.test(input.refinedQuestion)) {
      if (draft.experimentCapability === 'density-compare')
        draft.experimentCapability = 'simulation';
    }
    const task = compileTask(draft);
    if (
      task.phases.some((p) => p.experiment) ||
      (!law && draft.experimentCapability === 'observation')
    )
      return task;
    // Keep the original observation plan intact when an optional widget fails review.
    try {
      const sim = law ? await createSimulation(law, complete, task.name) : null;
      const open = !sim
        ? await generateFreeLab(
            (system, user) => {
              if (Date.now() - started > 113000) throw new Error('widget generation time budget');
              return complete(system, user);
            },
            input.refinedQuestion,
            task.name + '。' + task.goals.join('。'),
          )
        : null;
      if (sim || open) {
        if (sim) task.simulation = sim;
        if (open) task.generatedLab = open;
        task.version = open ? 'gen-open-1' : 'gen-simulation-1';
        const variables = (
          open ? open.controls.map((c) => c.name) : laws[sim!.law].controls.map(([label]) => label)
        ).join('、');
        task.safety = [
          ...new Set([...(law === 'shadow' ? ['不要直视太阳。'] : []), ...task.safety]),
        ];
        task.phases = task.phases.map((p) =>
          p.id === 'experiment-design'
            ? {
                ...p,
                goal: '先计划要改变什么，哪些条件保持不变。',
                studentTasks: [
                  '模拟时不用准备实物。可以调节：' + variables + '。',
                  '如果做真实观察，请大人陪同并按安全提醒准备材料。',
                ],
                hintTemplates: {
                  default: [
                    '选一个可以改变的条件。',
                    '这次只改一个条件，别的怎么办？',
                    '可选的模拟条件有：' + variables,
                  ],
                },
              }
            : p.id === 'evidence'
              ? {
                  ...p,
                  goal: '一次只改一个条件，比较两次结果。',
                  hintTemplates: {
                    default: [
                      '先猜，再试。',
                      '试两次，只改变一个条件。',
                      '比较记录中的条件和结果，区分模拟与真实观察。',
                    ],
                  },
                  studentTasks: [
                    '先预测，再做模拟或真实观察。',
                    '记录条件和结果，比较有什么不同。',
                  ],
                }
              : p,
        );
      }
    } catch {
      console.warn('[inquiry-generation] widget unavailable, retaining observation task');
    }
    if (!task.simulation && !task.generatedLab) {
      task.phases = task.phases.map((p) =>
        p.id === 'evidence'
          ? {
              ...p,
              goal: '在大人陪同下观察并记录。',
              studentTasks: [
                '这个问题暂时没有可用的模拟。请和老师商量安全的观察办法。',
                '写下猜想和真实看到的现象。',
              ],
            }
          : p,
      );
    }
    return task;
  } catch (error) {
    console.warn('[inquiry-generation] generation failed:', error);
    return null;
  }
}
