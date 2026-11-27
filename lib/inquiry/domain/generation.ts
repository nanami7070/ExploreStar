/**
 * Task-generation lifecycle (P5-A-2).
 *
 * Generation happens BEFORE a study exists, so these events are deliberately
 * separate from the study-scoped `InquiryEvent`s: they hang off a draft, never
 * enter the six-phase state machine, and can never mark a task as reviewed.
 *
 * The generator is one in-request LLM completion. A `generating` status is a
 * live lease held by one request, NOT a background job that survives a restart
 * — a stale lease is reclaimable and is reported as failed on the next read.
 */
export const GENERATION_STEPS = [
  'created',
  'validating',
  'generating',
  'checking',
  'ready',
] as const;

export type GenerationStatus =
  | 'created'
  | 'validating'
  | 'generating'
  | 'checking'
  | 'ready'
  | 'failed'
  | 'cancelled';

export const TERMINAL_GENERATION_STATUSES: readonly GenerationStatus[] = [
  'ready',
  'failed',
  'cancelled',
];

export const GENERATION_ERROR_CODES = {
  MODEL_TIMEOUT: 'MODEL_TIMEOUT',
  MODEL_UNAVAILABLE: 'MODEL_UNAVAILABLE',
  INVALID_GENERATION_OUTPUT: 'INVALID_GENERATION_OUTPUT',
  INVALID_INQUIRY_STRUCTURE: 'INVALID_INQUIRY_STRUCTURE',
  QUESTION_NEEDS_CLARIFICATION: 'QUESTION_NEEDS_CLARIFICATION',
  UNSAFE_EXPERIMENT_PLAN: 'UNSAFE_EXPERIMENT_PLAN',
  EXPERIMENT_UNSUPPORTED: 'EXPERIMENT_UNSUPPORTED',
  PERSISTENCE_FAILED: 'PERSISTENCE_FAILED',
  GENERATION_CONFLICT: 'GENERATION_CONFLICT',
  LEASE_EXPIRED: 'LEASE_EXPIRED',
} as const;

export type GenerationErrorCode =
  (typeof GENERATION_ERROR_CODES)[keyof typeof GENERATION_ERROR_CODES];

/** Errors where calling the model again can succeed without changing input. */
export const RETRYABLE_ERROR_CODES: readonly GenerationErrorCode[] = [
  GENERATION_ERROR_CODES.MODEL_TIMEOUT,
  GENERATION_ERROR_CODES.MODEL_UNAVAILABLE,
  GENERATION_ERROR_CODES.INVALID_GENERATION_OUTPUT,
  GENERATION_ERROR_CODES.INVALID_INQUIRY_STRUCTURE,
  GENERATION_ERROR_CODES.LEASE_EXPIRED,
];

/** Friendly, age-appropriate messages. Technical errors are never shown raw. */
export const GENERATION_ERROR_MESSAGES: Record<GenerationErrorCode, string> = {
  MODEL_TIMEOUT: '这次准备探究计划花的时间太长了。你的问题已经保存，可以再试一次。',
  MODEL_UNAVAILABLE: '导师这次没有连上，你的问题已经保存，稍后再试一次吧。',
  INVALID_GENERATION_OUTPUT: '探究计划还没有整理完整，我们可以重新生成一次。',
  INVALID_INQUIRY_STRUCTURE: '探究计划的六个步骤还没有排好，我们可以重新生成一次。',
  QUESTION_NEEDS_CLARIFICATION: '这个问题有点大，我们先把想研究的内容说得更具体一些吧。',
  UNSAFE_EXPERIMENT_PLAN: '这个实验可能存在危险，我们可以一起换一种更安全的探索方法。',
  EXPERIMENT_UNSUPPORTED: '这个实验我们暂时做不了，换一个问题或让老师帮你想想办法吧。',
  PERSISTENCE_FAILED: '刚才没能保存好，请稍后再试一次。',
  GENERATION_CONFLICT: '这个方案已经在处理中或已经开始探究了。',
  LEASE_EXPIRED: '刚才的准备中断了，你的问题已经保存，可以再试一次。',
};

export const GENERATION_STEP_LABELS: Record<GenerationStatus, string> = {
  created: '你的科学问题已经收到啦！',
  validating: '正在理解你想研究的科学问题……',
  generating: '正在为你的问题设计六个探究步骤……',
  checking: '正在检查实验是否安全、适合你完成……',
  ready: '你的科学探究计划准备好了！',
  failed: '这次没有准备好，我们再试一次。',
  cancelled: '这次准备已经停止。',
};

export const GENERATION_EVENT_TYPES = {
  created: 'generation.created',
  validation_started: 'generation.validation_started',
  validation_completed: 'generation.validation_completed',
  model_started: 'generation.model_started',
  model_completed: 'generation.model_completed',
  check_started: 'generation.check_started',
  check_completed: 'generation.check_completed',
  ready: 'generation.ready',
  failed: 'generation.failed',
  cancelled: 'generation.cancelled',
} as const;

export type GenerationEventType =
  (typeof GENERATION_EVENT_TYPES)[keyof typeof GENERATION_EVENT_TYPES];

/** Live runs older than this are reclaimable after a restart or crash. */
export const GENERATION_LEASE_TTL_MS = 3 * 60_000;
/** Maximum automatic retries; the rest require an explicit student action. */
export const GENERATION_MAX_AUTO_ATTEMPTS = 2;

export function isTerminalGenerationStatus(status: GenerationStatus): boolean {
  return TERMINAL_GENERATION_STATUSES.includes(status);
}

/** Forward-only transitions, plus a bounded retry from failed/cancelled. */
export function canTransitionGeneration(from: GenerationStatus, to: GenerationStatus): boolean {
  if (from === to) return false;
  if (isTerminalGenerationStatus(from)) {
    return (from === 'failed' || from === 'cancelled') && to === 'validating';
  }
  if (to === 'failed' || to === 'cancelled') return true;
  const order: GenerationStatus[] = ['created', 'validating', 'generating', 'checking', 'ready'];
  return order.indexOf(to) === order.indexOf(from) + 1;
}
