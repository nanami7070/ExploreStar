/**
 * P5-A-4: immutable version identities for everything an evaluation run
 * depends on. Nothing here changes the P4 scoring logic — these are labels
 * and snapshots so a recorded run can be reproduced later.
 *
 * IMPORTANT — threshold provenance:
 * The current rule engine derives caps from design heuristics only. The
 * repository contains NO curriculum-standard citation, literature reference
 * or expert-review record for those thresholds. They are therefore recorded
 * honestly as `design_assumption` (pending validation). Do not invent a
 * standard clause or an expert opinion here.
 */
import { createHash } from 'node:crypto';

import { INQUIRY_RUBRIC } from './rubric';
import type { EvaluationDimension } from './types';

export const EVALUATION_ENGINE_VERSION = 'p5-a4-v1';
export const RUBRIC_VERSION = 'rubric-p4-v1';
export const RULES_VERSION = 'rules-p4-v1';
export const SEMANTIC_PROMPT_VERSION = 'semantic-p4-v1';
export const SEMANTIC_OUTPUT_SCHEMA_VERSION = 'semantic-output-p4-v1';
export const EVIDENCE_SCHEMA_VERSION = 'evidence-p4-v1';
export const MERGE_STRATEGY_VERSION = 'min-p4-v1';

/** Stable canonical JSON: keys sorted, so hashes are reproducible. */
export function canonicalJson(value: unknown): string {
  const normalize = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(normalize);
    if (input && typeof input === 'object') {
      const source = input as Record<string, unknown>;
      const sorted: Record<string, unknown> = {};
      for (const key of Object.keys(source).sort()) {
        if (source[key] !== undefined) sorted[key] = normalize(source[key]);
      }
      return sorted;
    }
    return input;
  };
  return JSON.stringify(normalize(value));
}

export function contentHash(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

export type ThresholdBasisType = 'design_assumption' | 'curriculum_standard' | 'expert_review';

export interface RuleDefinition {
  /** Stable identifier for the structural rule family of one dimension. */
  ruleId: string;
  dimension: EvaluationDimension;
  version: typeof RULES_VERSION;
  /** What the rule actually keys off, in the current implementation. */
  trigger: string;
  /** How the cap moves when the trigger fires. */
  capEffect: string;
  /**
   * Provenance. All current P4 thresholds are prototype design assumptions;
   * none has an external validation record in this repository.
   */
  thresholdBasisType: ThresholdBasisType;
  thresholdBasis: string;
}

export const RULE_DEFINITIONS: readonly RuleDefinition[] = [
  {
    ruleId: 'rule.question.form',
    dimension: 'question',
    version: RULES_VERSION,
    trigger: 'Current-revision question passes the question.form soft check.',
    capEffect: 'baseline cap 2 -> 3',
    thresholdBasisType: 'design_assumption',
    thresholdBasis: '原型设计假设：可动手探究的问句形式支持更高上限；尚未经课程标准或文献验证。',
  },
  {
    ruleId: 'rule.question.revision',
    dimension: 'question',
    version: RULES_VERSION,
    trigger: 'The student revised the question (revision > 0 or >1 submission).',
    capEffect: 'cap -> 4',
    thresholdBasisType: 'design_assumption',
    thresholdBasis: '原型设计假设：主动修改问题体现反思；尚未经外部验证。',
  },
  {
    ruleId: 'rule.hypothesis.reason',
    dimension: 'hypothesis',
    version: RULES_VERSION,
    trigger: 'Current hypothesis carries a reason.',
    capEffect: 'baseline cap 2 -> 3',
    thresholdBasisType: 'design_assumption',
    thresholdBasis: '原型设计假设：有理由的猜想优于无理由猜想；尚未经外部验证。',
  },
  {
    ruleId: 'rule.hypothesis.revision',
    dimension: 'hypothesis',
    version: RULES_VERSION,
    trigger: 'The hypothesis was revised during the inquiry.',
    capEffect: 'cap -> 4',
    thresholdBasisType: 'design_assumption',
    thresholdBasis: '原型设计假设：依据证据修改猜想体现高水平理解；尚未经外部验证。',
  },
  {
    ruleId: 'rule.design.conditions',
    dimension: 'design',
    version: RULES_VERSION,
    trigger: 'Current design records changed condition, kept conditions and observation target; safety confirmed.',
    capEffect: 'baseline cap 2 -> 3 / 4',
    thresholdBasisType: 'design_assumption',
    thresholdBasis: '原型设计假设：明确条件的公平比较支持更高上限；尚未经外部验证。',
  },
  {
    ruleId: 'rule.evidence.predict-observe-repeat',
    dimension: 'evidence',
    version: RULES_VERSION,
    trigger: 'Active experiments/observations have prediction + result, cover varied materials and retry prediction mismatches.',
    capEffect: 'baseline cap 2 -> 3 / 4',
    thresholdBasisType: 'design_assumption',
    thresholdBasis: '原型设计假设：先预测再记录、重复验证体现可靠证据；尚未经外部验证。',
  },
  {
    ruleId: 'rule.analysis.evidence-link',
    dimension: 'analysis',
    version: RULES_VERSION,
    trigger: 'Current conclusion links to a specific experiment/observation and matches it.',
    capEffect: 'baseline cap 2 -> 3 / 4',
    thresholdBasisType: 'design_assumption',
    thresholdBasis: '原型设计假设：结论有具体证据支撑支持更高上限；尚未经外部验证。',
  },
  {
    ruleId: 'rule.reflection.depth',
    dimension: 'reflection',
    version: RULES_VERSION,
    trigger: 'Reflection names an improvement or a next step after a prediction mismatch.',
    capEffect: 'baseline cap 2 -> 3 / 4',
    thresholdBasisType: 'design_assumption',
    thresholdBasis: '原型设计假设：具体改进建议体现反思深度；尚未经外部验证。',
  },
] as const;

export function ruleDefinitionsFor(dimension: EvaluationDimension): RuleDefinition[] {
  return RULE_DEFINITIONS.filter((rule) => rule.dimension === dimension);
}

/**
 * Frozen snapshot of the six-dimension rubric actually in force. Stored on
 * every run so a version string alone never loses the descriptors it pointed
 * at.
 */
export interface RubricSnapshot {
  version: typeof RUBRIC_VERSION;
  contentHash: string;
  dimensions: typeof INQUIRY_RUBRIC;
}

export function rubricSnapshot(): RubricSnapshot {
  return { version: RUBRIC_VERSION, contentHash: contentHash(INQUIRY_RUBRIC), dimensions: INQUIRY_RUBRIC };
}
