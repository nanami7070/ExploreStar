import { describe, expect, it } from 'vitest';

import {
  ACCESS_CODE_LENGTH,
  CLASSROOM_CODE_LENGTH,
  CODE_ALPHABET,
  formatAccessCode,
  formatClassroomCode,
  formatStudentNumber,
  generateAccessCode,
  generateClassroomCode,
  normalizeAccessCode,
  normalizeClassCode,
  normalizeStudentNumber,
} from '@/lib/inquiry/server/classroom/codes';

/** A deterministic draw: cycle through the alphabet. */
function cyclingRandom(offset = 0): (upperExclusive: number) => number {
  let index = offset;
  return (upperExclusive: number) => {
    const value = index % upperExclusive;
    index += 1;
    return value;
  };
}

describe('classroom code generation', () => {
  it('draws only from the unambiguous alphabet', () => {
    const random = cyclingRandom(3);
    const code = generateClassroomCode(random);
    expect(code).toHaveLength(CLASSROOM_CODE_LENGTH);
    for (const char of code) expect(CODE_ALPHABET).toContain(char);
  });

  it('excludes the confusable characters', () => {
    for (const confusing of ['I', 'L', 'O', '0', '1']) {
      expect(CODE_ALPHABET).not.toContain(confusing);
    }
  });

  it('generates distinct codes for different draws', () => {
    const a = generateClassroomCode(cyclingRandom(0));
    const b = generateClassroomCode(cyclingRandom(5));
    expect(a).not.toBe(b);
    const x = generateAccessCode(cyclingRandom(1));
    const y = generateAccessCode(cyclingRandom(7));
    expect(x).toHaveLength(ACCESS_CODE_LENGTH);
    expect(x).not.toBe(y);
  });

  it('formats codes in printable groups', () => {
    expect(formatClassroomCode('ABC234')).toBe('ABC-234');
    expect(formatAccessCode('K7M2PQ5X')).toBe('K7M2-PQ5X');
  });
});

describe('join input normalization', () => {
  it('accepts the classroom code with and without the dash', () => {
    expect(normalizeClassCode('ABC-234')).toBe('ABC234');
    expect(normalizeClassCode('abc234')).toBe('ABC234');
    expect(normalizeClassCode(' ABC 234 ')).toBe('ABC234');
  });

  it('rejects classroom codes that cannot be one', () => {
    expect(normalizeClassCode('AB123')).toBeNull(); // too short
    expect(normalizeClassCode('ABC1234')).toBeNull(); // too long
    expect(normalizeClassCode('ABC-O12')).toBeNull(); // O is not in the alphabet
    expect(normalizeClassCode('ABC23I')).toBeNull();
    expect(normalizeClassCode(123 as unknown)).toBeNull();
    expect(normalizeClassCode(null)).toBeNull();
  });

  it('accepts access codes with and without the dash', () => {
    expect(normalizeAccessCode('K7M2-PQ5X')).toBe('K7M2PQ5X');
    expect(normalizeAccessCode('k7m2pq5x')).toBe('K7M2PQ5X');
  });

  it('rejects access codes with confusable or wrong lengths', () => {
    expect(normalizeAccessCode('K7M2PQ5')).toBeNull();
    expect(normalizeAccessCode('K7M2PQ5X1')).toBeNull();
    expect(normalizeAccessCode('K7M2PQ5O')).toBeNull();
  });

  it('accepts the student number with leading zeros', () => {
    expect(normalizeStudentNumber('01')).toBe(1);
    expect(normalizeStudentNumber('1')).toBe(1);
    expect(normalizeStudentNumber(' 7 ')).toBe(7);
    expect(normalizeStudentNumber('30')).toBe(30);
    expect(normalizeStudentNumber('007')).toBe(7);
  });

  it('rejects numbers that do not exist in a classroom', () => {
    expect(normalizeStudentNumber('0')).toBeNull();
    expect(normalizeStudentNumber('-3')).toBeNull();
    expect(normalizeStudentNumber('1.5')).toBeNull();
    expect(normalizeStudentNumber('abc')).toBeNull();
    expect(normalizeStudentNumber('1000')).toBeNull();
    expect(normalizeStudentNumber('')).toBeNull();
  });

  it('renders the stored number as a two-digit label', () => {
    expect(formatStudentNumber(1)).toBe('01');
    expect(formatStudentNumber(30)).toBe('30');
  });
});
