/**
 * Safe error classification for task generation (P5-A-2).
 *
 * Model exceptions, JSON failures and store errors are translated to a small
 * set of codes with child-friendly messages. Raw exceptions stay in server
 * logs; nothing from them reaches the browser.
 */
import {
  GENERATION_ERROR_CODES,
  type GenerationErrorCode,
} from '@/lib/inquiry/domain/generation';

export interface ClassifiedGenerationError {
  code: GenerationErrorCode;
  /** Server-only diagnostic; never sent to the client. */
  detail: string;
  retryable: boolean;
}

export function classifyGenerationError(error: unknown): ClassifiedGenerationError {
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : String(error);
  const detail = message.slice(0, 500);

  if (name === 'AbortError' || /timeout|timed out|超时/i.test(message)) {
    return { code: GENERATION_ERROR_CODES.MODEL_TIMEOUT, detail, retryable: true };
  }
  if (/unavailable|network|fetch failed|econn|socket|service|overload|429|503/i.test(message)) {
    return { code: GENERATION_ERROR_CODES.MODEL_UNAVAILABLE, detail, retryable: true };
  }
  if (/json|parse|repair/i.test(message)) {
    return { code: GENERATION_ERROR_CODES.INVALID_GENERATION_OUTPUT, detail, retryable: true };
  }
  if (/phase|schema|structure|invalid task|compile/i.test(message)) {
    return { code: GENERATION_ERROR_CODES.INVALID_INQUIRY_STRUCTURE, detail, retryable: true };
  }
  return { code: GENERATION_ERROR_CODES.MODEL_UNAVAILABLE, detail, retryable: true };
}
