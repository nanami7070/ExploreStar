/**
 * Classroom join codes and student access codes (P5-A-1).
 *
 * Both are drawn from one unambiguous alphabet: no `I`, `L`, `O`, `0` or `1`,
 * so a printed card never makes a child guess between a letter and a digit.
 * The classroom code is 6 characters (displayed `XXX-XXX`), a student access
 * code 8 (displayed `XXXX-XXXX`). Display formatting adds dashes; every input
 * helper strips them, so a child may type the code with or without the dash.
 *
 * Pure and side-effect free: generation takes an injectable `randomInt` so the
 * unit suite can pin the draw without touching `crypto`.
 */

/** 32 characters: digits 2-9 plus uppercase letters minus I/L/O. */
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

export const CLASSROOM_CODE_LENGTH = 6;
export const ACCESS_CODE_LENGTH = 8;

/** `(0, 1)`-free draw from `crypto.randomInt`, injectable for tests. */
export type RandomInt = (upperExclusive: number) => number;

export function generateCode(length: number, randomInt: RandomInt): string {
  let code = '';
  for (let i = 0; i < length; i += 1) {
    code += CODE_ALPHABET.charAt(randomInt(CODE_ALPHABET.length));
  }
  return code;
}

export const generateClassroomCode = (randomInt: RandomInt): string =>
  generateCode(CLASSROOM_CODE_LENGTH, randomInt);

export const generateAccessCode = (randomInt: RandomInt): string =>
  generateCode(ACCESS_CODE_LENGTH, randomInt);

/** `ABCDEF` → `ABC-DEF` for display and printing. */
export function formatClassroomCode(code: string): string {
  return `${code.slice(0, 3)}-${code.slice(3)}`;
}

/** `A1B2C3D4` → `A1B2-C3D4` for display and printing. */
export function formatAccessCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

function stripSeparators(value: string): string {
  return value.replace(/[\s-]+/g, '').toUpperCase();
}

/** The typed classroom code, or `null` when it cannot be one. */
export function normalizeClassCode(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const code = stripSeparators(input);
  if (code.length !== CLASSROOM_CODE_LENGTH) return null;
  for (const char of code) if (!CODE_ALPHABET.includes(char)) return null;
  return code;
}

/** The typed access code, or `null` when it cannot be one. */
export function normalizeAccessCode(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const code = stripSeparators(input);
  if (code.length !== ACCESS_CODE_LENGTH) return null;
  for (const char of code) if (!CODE_ALPHABET.includes(char)) return null;
  return code;
}

/** The in-class number (`01`, `1`, ` 7 ` → 1…999), or `null` when not one. */
export function normalizeStudentNumber(input: unknown): number | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!/^\d{1,3}$/.test(trimmed)) return null;
  const number = Number.parseInt(trimmed, 10);
  // A number of 0 does not exist in a classroom; leading zeros are fine (`01`).
  return number >= 1 && number <= 999 ? number : null;
}

/** The stored integer rendered the way a class list shows it: `01`…`30`. */
export function formatStudentNumber(number: number): string {
  return String(number).padStart(2, '0');
}
