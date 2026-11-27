/**
 * Hashing and verification of student access credentials (P5-A-1).
 *
 * A student's access code is never stored in plain text: the row keeps a
 * random 16-byte salt and the scrypt-derived key (`crypto.scrypt`, no
 * dependency). Verification recomputes the key and compares in constant time,
 * and always runs one scrypt derivation — for a learner that does not exist it
 * derives against a fixed dummy salt — so the response time does not reveal
 * whether a student number exists.
 */

import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

export const SCRYPT_COST_N = 16384;
export const SCRYPT_COST_R = 8;
export const SCRYPT_COST_P = 1;
export const SCRYPT_KEY_LENGTH = 32;

/** A salt that exists for no learner, keeping a failed lookup constant-time. */
const DUMMY_SALT = Buffer.from(
  'df5c14d839ca3e0f7d4b0c1a2b9e6f41',
  'hex',
);

export interface CredentialSeal {
  /** base64 of the random salt. */
  salt: string;
  /** base64 of the scrypt-derived key. */
  hash: string;
}

function derive(credential: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(
      credential,
      salt,
      SCRYPT_KEY_LENGTH,
      { N: SCRYPT_COST_N, r: SCRYPT_COST_R, p: SCRYPT_COST_P },
      (error, key) => (error ? reject(error) : resolve(key)),
    );
  });
}

/** Seal a fresh access code for storage. */
export async function hashCredential(
  credential: string,
  saltBytes: Buffer = randomBytes(16),
): Promise<CredentialSeal> {
  const hash = await derive(credential, saltBytes);
  return { salt: saltBytes.toString('base64'), hash: hash.toString('base64') };
}

/**
 * Whether `credential` matches the stored seal. Derives even when the seal is
 * unusable (see module docstring), so callers compare one code against one
 * row without leaking the row's existence through timing.
 */
export async function verifyCredential(
  credential: string,
  saltBase64: string | null | undefined,
  hashBase64: string | null | undefined,
): Promise<boolean> {
  let salt: Buffer;
  let expected: Buffer;
  if (saltBase64 && hashBase64) {
    try {
      salt = Buffer.from(saltBase64, 'base64');
      expected = Buffer.from(hashBase64, 'base64');
    } catch {
      salt = DUMMY_SALT;
      expected = Buffer.alloc(SCRYPT_KEY_LENGTH);
    }
  } else {
    salt = DUMMY_SALT;
    expected = Buffer.alloc(SCRYPT_KEY_LENGTH);
  }
  const actual = await derive(credential, salt);
  return expected.length === actual.length && timingSafeEqual(actual, expected);
}
