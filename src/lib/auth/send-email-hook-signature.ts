/**
 * Did Supabase's Auth server really send this? The check for its Send Email
 * Hook (send-email-hook.ts), done here with node:crypto.
 *
 * The rules are the server's own (supabase/auth v2.196.0, generateSignatures
 * in internal/hooks/hookshttp), which are Standard Webhooks:
 * - A secret is "v1,whsec_<base64>". Several are joined with "|", and the
 *   server sends one signature per secret, so a secret can be replaced
 *   without a gap: both sides hold old and new for a while.
 * - A signature is HMAC-SHA256 of `<webhook-id>.<webhook-timestamp>.<body>`,
 *   written "v1,<base64>". The server joins several with ", " and the
 *   standard uses a space, so both are read.
 * - Each try of one event gets a NEW id and time. They prove who sent it and
 *   when, never whether it's a repeat (resendIdempotencyKey does that).
 *
 * Nothing here logs, and nothing it's given is ever in an error.
 *
 * Pure: only node:crypto, so the node test runner loads it.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

/** How far the server's clock and ours may differ, either way. */
export const CLOCK_TOLERANCE_SECONDS = 5 * 60;

/**
 * The server takes 32 to 88 base64 characters, so a key can be as short as 22
 * bytes. We ask for 32, which is what the handoff's command makes. A typed
 * phrase is often shorter, and so is the example secret in the Standard
 * Webhooks documents (24 bytes), which anyone can sign with.
 */
const SECRET_RE = /^v1,whsec_([A-Za-z0-9+/=]{32,88})$/;
const MIN_KEY_BYTES = 32;
/** A random 32-byte key has about 30 different bytes. Fewer than this is a filler. */
const MIN_DIFFERENT_BYTES = 8;
/**
 * What people write in a placeholder, and the start of the alphabet. Typed
 * words can be perfectly good base64, so a placeholder can look like a key.
 * Every word has six letters or more: even in the longest random secret, the
 * odds of one are about 1 in 4 million.
 */
const PLACEHOLDER_WORDS = /secret|replace|change|example|placeholder|password|webhook|supabase|abcdef/i;

/** The server sends a UUID. No full stop, since full stops separate the signed parts. */
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** Whole seconds, written the one way the server writes them (10 digits until the year 2286). */
const TIMESTAMP_RE = /^[1-9]\d{9}$/;
/** One signature is 47 characters, so this is about 40 of them. The server sends one per secret. */
const MAX_SIGNATURE_HEADER = 2048;
/** 32 bytes is always 43 characters and one "=". */
const SIGNATURE_RE = /^v1,([A-Za-z0-9+/]{43}=)$/;

/** The bytes, or null when `value` isn't base64 written the one normal way. */
function strictBase64(value: string): Buffer | null {
  const bytes = Buffer.from(value, "base64");
  return bytes.toString("base64") === value ? bytes : null;
}

/** One secret's key, or null when it's a placeholder, badly written or guessable. */
function readSecret(value: string): Buffer | null {
  const base64 = SECRET_RE.exec(value)?.[1];
  if (!base64 || PLACEHOLDER_WORDS.test(base64)) return null;
  // Random base64 has both small and capital letters (even the shortest, all
  // but about 1 time in 3 billion). One without both was typed by someone.
  if (!/[a-z]/.test(base64) || !/[A-Z]/.test(base64)) return null;
  const key = strictBase64(base64);
  if (!key || key.length < MIN_KEY_BYTES || new Set(key).size < MIN_DIFFERENT_BYTES) return null;
  // Counting up or down by the same amount each time (0, 1, 2, 3 and so on).
  const step = (i: number) => (key[i] - key[i - 1]) & 0xff;
  if (key.every((_, i) => i === 0 || step(i) === step(1))) return null;
  // Random bytes are never all typeable characters. A key that is all
  // typeable is a phrase someone typed ("replace-me-with-a-real-secret") and
  // then encoded, so it can be guessed.
  if (key.every((byte) => (byte >= 0x20 && byte <= 0x7e) || byte === 0x09 || byte === 0x0a || byte === 0x0d)) {
    return null;
  }
  return key;
}

/**
 * SEND_EMAIL_HOOK_SECRET as keys. `unusable` counts the parts that were
 * refused. They are only left out, so one bad part can't stop every sign-up;
 * with no good part left, `keys` is empty and the hook must stay off.
 */
export function readHookSecrets(value: string | null | undefined): { keys: Buffer[]; unusable: number } {
  const parts = (value ?? "").split("|").map((part) => part.trim());
  const keys = parts.map(readSecret).filter((key) => key !== null);
  return { keys, unusable: parts.length - keys.length };
}

/** The signature the Auth server makes for this id, time and body: 32 bytes. */
export function hookSignature(key: Buffer, id: string, timestamp: string, body: Uint8Array): Buffer {
  return createHmac("sha256", key).update(`${id}.${timestamp}.`, "utf8").update(body).digest();
}

/**
 * True when one of the signatures was made with one of our keys, for exactly
 * this id, time and body, within the last (or next) five minutes. A header
 * sent twice arrives joined with ", ", so a second id or time is refused, and
 * a second signature header is just more signatures. Total: any input, never
 * throws.
 */
export function isHookSignatureValid(input: {
  keys: readonly Buffer[];
  id: string | null;
  timestamp: string | null;
  signature: string | null;
  /** The raw bytes, exactly as they arrived. Reading them as text first can change them. */
  body: Uint8Array;
  nowMs: number;
}): boolean {
  const { keys, id, timestamp, signature, body, nowMs } = input;
  if (!id || !ID_RE.test(id)) return false;
  if (!timestamp || !TIMESTAMP_RE.test(timestamp)) return false;
  const apart = Math.abs(Math.floor(nowMs / 1000) - Number(timestamp));
  if (!(apart <= CLOCK_TOLERANCE_SECONDS)) return false;
  if (!signature || signature.length > MAX_SIGNATURE_HEADER) return false;

  const given: Buffer[] = [];
  for (const part of signature.split(/,? +/)) {
    const base64 = SIGNATURE_RE.exec(part)?.[1];
    const bytes = base64 ? strictBase64(base64) : null;
    if (bytes) given.push(bytes);
  }
  let valid = false;
  for (const key of keys) {
    const wanted = hookSignature(key, id, timestamp, body);
    // Both are always 32 bytes, so the comparison never throws.
    for (const bytes of given) if (timingSafeEqual(bytes, wanted)) valid = true;
  }
  return valid;
}
