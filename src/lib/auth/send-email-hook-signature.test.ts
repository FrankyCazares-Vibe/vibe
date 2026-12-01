/**
 * The check that Supabase's Auth server really sent a request
 * (send-email-hook-signature.ts): which secrets count, and which signatures
 * pass. The first test is an outside check: the example that the Standard
 * Webhooks documents publish, with its answer. (The real Auth server's own
 * requests were checked end to end too: see the handoff in
 * handoffs/2026-11-30-code-email-look.md.)
 *
 * Run with:
 *   node --test src/lib/auth/send-email-hook-signature.test.ts
 *
 * Every secret here is made up while the test runs, except the published one.
 */

import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

// A variable, so TypeScript doesn't mind the ".ts" that Node needs.
const specifier = "./send-email-hook-signature.ts";
const { CLOCK_TOLERANCE_SECONDS, hookSignature, isHookSignatureValid, readHookSecrets } = (await import(
  specifier
)) as typeof import("./send-email-hook-signature");

/** The example secret the Standard Webhooks documents publish. Written without its "whsec_", so no scanner takes it for a real one. */
const PUBLISHED = "MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";
const NOW = 1_764_547_200;
const ID = randomUUID();
const BODY = '{"user":{"email":"name@example.com"},"email_data":{"token":"00000101"}}';
const KEY = randomBytes(32);
const OTHER_KEY = randomBytes(60);
const asSecret = (key: Buffer) => `v1,whsec_${key.toString("base64")}`;

/** What the Auth server does (generateSignatures, then strings.Join(list, ", ")), written out on its own. */
const sign = (key: Buffer, id: string = ID, time: string | number = NOW, body = BODY) =>
  `v1,${createHmac("sha256", key).update(`${id}.${time}.${body}`).digest("base64")}`;

type Input = Parameters<typeof isHookSignatureValid>[0];
/** A body that's text is checked as its UTF-8 bytes, which is how the server sends one. */
const check = ({ body = BODY, ...over }: Partial<Omit<Input, "body">> & { body?: string | Uint8Array } = {}) =>
  isHookSignatureValid({
    keys: [KEY],
    id: ID,
    timestamp: String(NOW),
    signature: sign(KEY),
    body: typeof body === "string" ? Buffer.from(body, "utf8") : body,
    nowMs: NOW * 1000,
    ...over,
  });

// ---------------------------------------------------------------------------
// Signatures
// ---------------------------------------------------------------------------

test("it makes the published Standard Webhooks signature", () => {
  const key = Buffer.from(PUBLISHED, "base64");
  const made = hookSignature(key, "msg_p5jXN8AQM9LWM0D4loKWxJek", "1614265330", Buffer.from('{"test": 2432232314}'));
  assert.equal(made.toString("base64"), "g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=");
});

test("a right signature passes, also with letters that aren't English in the body", () => {
  assert.equal(check(), true);
  const body = '{"name":"Zoë Nguyễn 🎓"}';
  assert.equal(check({ body, signature: sign(KEY, ID, NOW, body) }), true);
});

test("it's the exact bytes that count, even ones that aren't good text", () => {
  const signBytes = (bytes: Uint8Array) => `v1,${createHmac("sha256", KEY).update(`${ID}.${NOW}.`).update(bytes).digest("base64")}`;
  const bytes = (...parts: (string | number[])[]) => Buffer.concat(parts.map((part) => Buffer.from(part as string)));
  const bom = [0xef, 0xbb, 0xbf];
  // In each pair, reading both as text gives the same words, but they're different bytes.
  for (const [one, other] of [
    [bytes(BODY), bytes(bom, BODY)],
    [bytes('{"a":"\ufffd"}'), bytes('{"a":"', [0xff], '"}')],
  ]) {
    assert.equal(new TextDecoder().decode(one), new TextDecoder().decode(other));
    for (const [signedBytes, sentBytes] of [[one, other], [other, one]]) {
      assert.equal(check({ body: signedBytes, signature: signBytes(signedBytes) }), true);
      assert.equal(check({ body: sentBytes, signature: signBytes(signedBytes) }), false);
    }
  }
});

test("the wrong secret, body, id or time is refused", () => {
  assert.equal(check({ keys: [OTHER_KEY] }), false);
  assert.equal(check({ keys: [] }), false);
  assert.equal(check({ body: BODY.replace("00000101", "00000102") }), false);
  assert.equal(check({ body: `${BODY} ` }), false, "even one space");
  assert.equal(check({ body: "" }), false);
  assert.equal(check({ id: randomUUID() }), false);
  assert.equal(check({ timestamp: String(NOW + 1) }), false);
  // Moving a piece across a full stop would sign the same text, so an id can't have one.
  const [head, ...rest] = ID.split("-");
  const shifted = `${head}.${rest.join("-")}`;
  assert.equal(check({ id: shifted, signature: sign(KEY, shifted) }), false);
});

test("five minutes either way is fine, and a second more isn't", () => {
  assert.equal(CLOCK_TOLERANCE_SECONDS, 300);
  for (const [seconds, ok] of [[0, true], [299, true], [300, true], [301, false], [3600, false], [86_400 * 365, false]] as const) {
    for (const way of [1, -1]) {
      assert.equal(check({ nowMs: (NOW + way * seconds) * 1000 }), ok, `${way * seconds} seconds`);
    }
  }
  // Part of a second doesn't count.
  assert.equal(check({ nowMs: (NOW + 300) * 1000 + 999 }), true);
  assert.equal(check({ nowMs: Number.NaN }), false, "no clock, no pass");
});

test("any of our secrets and any signature in the header will do, in both separator styles", () => {
  const right = sign(KEY);
  const wrong = sign(OTHER_KEY);
  for (const signature of [
    `${wrong}, ${right}`, // how the Auth server joins them
    `${right}, ${wrong}`,
    `${wrong} ${right}`, // how the standard does
    `${right} ${wrong}`,
    `${wrong}, ${wrong} ${right}`,
    `v1a,c2lnbmF0dXJl ${right}`, // another kind of signature next to ours
    `not-a-signature, ${right}`,
    ` ${right} `,
  ]) {
    assert.equal(check({ signature }), true, signature);
  }
  assert.equal(check({ signature: `${wrong}, ${wrong}` }), false);
  // A secret being replaced: whichever one the server signs with, we hold both.
  for (const keys of [[OTHER_KEY, KEY], [KEY, OTHER_KEY]]) {
    assert.equal(check({ keys }), true);
    assert.equal(check({ keys, signature: wrong }), true);
  }
  // Two signatures stuck together with no space between them aren't a header the server makes.
  assert.equal(check({ signature: `${wrong},${right}` }), false);
});

test("a missing, empty, repeated or badly written header is refused", () => {
  for (const name of ["id", "timestamp", "signature"] as const) {
    for (const value of [null, "", " "]) assert.equal(check({ [name]: value }), false, `${name}: ${JSON.stringify(value)}`);
  }
  // A header sent twice arrives as one, joined with ", ".
  const ids = `${ID}, ${ID}`;
  assert.equal(check({ id: ids, signature: sign(KEY, ids) }), false);
  const times = `${NOW}, ${NOW}`;
  assert.equal(check({ timestamp: times, signature: sign(KEY, ID, times) }), false);
  assert.equal(check({ signature: `${sign(KEY)}, ${sign(KEY)}` }), true, "a second signature is only another signature");

  // Each of these is signed correctly as written, so only its spelling can fail it.
  for (const id of ["a b", "a.b", "a,b", "a\nb", "é", "x".repeat(65), "x".repeat(100_000)]) {
    assert.equal(check({ id, signature: sign(KEY, id) }), false, `id: ${id.slice(0, 20)}`);
  }
  for (const time of [
    `+${NOW}`, `-${NOW}`, ` ${NOW}`, `${NOW} `, `${NOW}\n`, `0${NOW}`, `${NOW}.0`, `${NOW}e0`, `${NOW * 1000}`,
    `0x${NOW.toString(16)}`, "1764547200n", "NaN", "Infinity", "now", "9".repeat(100_000),
  ]) {
    assert.equal(check({ timestamp: time, signature: sign(KEY, ID, time) }), false, `time: ${JSON.stringify(time.slice(0, 20))}`);
  }
});

test("a huge signature header is refused without being read, even with the right one in it", () => {
  const filler = (n: number) => `${"x".repeat(n - sign(KEY).length - 1)} ${sign(KEY)}`;
  assert.equal(filler(2048).length, 2048);
  assert.equal(check({ signature: filler(2048) }), true);
  assert.equal(check({ signature: filler(2049) }), false);
  const started = performance.now();
  for (const signature of [filler(5_000_000), " ".repeat(5_000_000), ", ".repeat(2_000_000)]) {
    assert.equal(check({ signature }), false);
  }
  // At the limit, the worst spacing still takes no time.
  for (let i = 0; i < 200; i += 1) check({ signature: `${" ".repeat(2000)},` });
  assert.ok(performance.now() - started < 1000, "refused quickly");
});

test("a signature must be 32 bytes of base64, written the one normal way", () => {
  const base64 = sign(KEY).slice("v1,".length);
  assert.match(base64, /^[A-Za-z0-9+/]{43}=$/);

  // The last letter holds only 4 of the signature's bits, so three other letters give the same bytes to a lenient reader.
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const last = alphabet.indexOf(base64[42]);
  const twins = [1, 2, 3].map((n) => `${base64.slice(0, 42)}${alphabet[last + n]}=`);
  for (const twin of twins) {
    assert.deepEqual(Buffer.from(twin, "base64"), Buffer.from(base64, "base64"), "the same bytes");
    assert.equal(check({ signature: `v1,${twin}` }), false, "but not the normal spelling");
  }

  const spelled = [
    base64.slice(0, 43), // no "="
    `${base64}=`,
    base64.slice(0, 42) + "=", // cut short
    base64.slice(0, 20),
    `${base64.slice(0, 20)} ${base64.slice(20)}`,
    `${base64.slice(0, 20)}\n${base64.slice(20)}`,
    `${base64}\n`,
    `"${base64}"`,
    Buffer.from(base64, "base64").toString("hex"),
    Buffer.alloc(0).toString("base64"),
    Buffer.alloc(32).toString("base64"), // right length, wrong bytes
    Buffer.concat([Buffer.from(base64, "base64"), Buffer.alloc(1)]).toString("base64"), // one byte too many
    Buffer.from(base64, "base64").subarray(0, 31).toString("base64"), // one too few
  ];
  for (const s of spelled) assert.equal(check({ signature: `v1,${s}` }), false, JSON.stringify(s));
  // URL-safe base64 is another spelling. Only some signatures have a letter that differs, so find one.
  for (let i = 0, found = 0; found < 5; i += 1) {
    const normal = sign(KEY, `id-${i}`);
    if (!/[+/]/.test(normal.slice(3))) continue;
    found += 1;
    assert.equal(check({ id: `id-${i}`, signature: normal }), true);
    const safe = `v1,${normal.slice(3).replace(/\+/g, "-").replace(/\//g, "_")}`;
    assert.equal(check({ id: `id-${i}`, signature: safe }), false);
  }
  for (const start of ["", "v1", "v1:", "V1,", "v2,", "v1a,", "v11,", "v1,v1,", ","]) {
    assert.equal(check({ signature: start + base64 }), false, `starts with ${JSON.stringify(start)}`);
  }
});

// ---------------------------------------------------------------------------
// Secrets
// ---------------------------------------------------------------------------

test("real secrets are read, from 32 bytes to the longest the server allows", () => {
  for (const bytes of [32, 33, 48, 60, 64]) {
    const key = randomBytes(bytes);
    assert.deepEqual(readHookSecrets(asSecret(key)), { keys: [key], unusable: 0 }, `${bytes} bytes`);
  }
});

test("the checks for placeholders don't refuse real secrets", () => {
  // Made from a fixed list, not at random, so this test gives the same answer every time.
  for (const bytes of [32, 33, 48, 60, 64]) {
    for (let i = 0; i < 4000; i += 1) {
      const key = createHash("sha512").update(`${bytes} ${i}`).digest().subarray(0, bytes);
      assert.equal(readHookSecrets(asSecret(key)).keys.length, 1, `${bytes} bytes, number ${i}`);
    }
  }
});

test('several secrets are joined with "|", and a bad one is only left out', () => {
  assert.deepEqual(readHookSecrets(`${asSecret(KEY)}|${asSecret(OTHER_KEY)}`), { keys: [KEY, OTHER_KEY], unusable: 0 });
  assert.deepEqual(readHookSecrets(`\n ${asSecret(KEY)} | ${asSecret(OTHER_KEY)} \n`).keys, [KEY, OTHER_KEY]);
  assert.deepEqual(readHookSecrets(`${asSecret(KEY)}|`), { keys: [KEY], unusable: 1 });
  assert.deepEqual(readHookSecrets(`nonsense|${asSecret(KEY)}`), { keys: [KEY], unusable: 1 });
  assert.deepEqual(readHookSecrets(`${asSecret(KEY)},${asSecret(OTHER_KEY)}`).keys, [], 'only "|" joins them');
});

test("a missing, empty or placeholder secret leaves nothing to check with", () => {
  const example = /^SEND_EMAIL_HOOK_SECRET=(.*)$/m.exec(
    readFileSync(new URL("../../../.env.example", import.meta.url), "utf8"),
  )?.[1];
  assert.ok(example, ".env.example has SEND_EMAIL_HOOK_SECRET with a placeholder");
  for (const value of [
    undefined, null, "", " ", "|", "||", example, "YOUR_SEND_EMAIL_HOOK_SECRET", "changeme",
    ...["", "YOUR_SECRET", "<base64_secret>", "replace_me_with_your_real_hook_secret", "REPLACE+ME+WITH+YOUR+REAL+SECRET"].map((s) => `v1,whsec_${s}`),
  ]) {
    assert.deepEqual(readHookSecrets(value).keys, [], JSON.stringify(value));
  }
});

test("a placeholder that happens to be good base64 is refused too", () => {
  for (const typed of [
    "REPLACE+ME+WITH+YOUR+REAL+SECRET+BEFORE+USE0",
    "ReplaceThisWithYourRealHookValueBeforeLaunch",
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/", // the base64 alphabet
    "AbCdEfGhIjKlMnOpQrStUvWxYz012345678901234567",
    "PUT+YOUR+REAL+HOOK+KEY+INTO+HERE+BEFORE+USE0", // no listed word, only capitals
    "put+your+real+hook+key+into+here+before+use0", // only small letters
    "12345678901234567890123456789012345678901234", // no letters at all
  ]) {
    // In every other way each one is fine, so only its wording can be what's refused.
    const key = Buffer.from(typed, "base64");
    assert.equal(key.toString("base64"), typed, `${typed} is good base64`);
    assert.ok(key.length >= 32 && new Set(key).size >= 8 && key.some((byte) => byte > 0x7e), typed);
    assert.deepEqual(readHookSecrets(`v1,whsec_${typed}`).keys, [], typed);
  }
});

test("each placeholder word is refused anywhere in a key, in any case, and nothing else about that key is", () => {
  // Good base64 that isn't random, so this test gives the same answer every time.
  const good = createHash("sha512").update("a good key").digest().subarray(0, 48).toString("base64");
  assert.equal(readHookSecrets(`v1,whsec_${good}`).keys.length, 1);
  for (const word of ["secret", "replace", "change", "example", "placeholder", "password", "webhook", "supabase", "abcdef"]) {
    const capital = word[0].toUpperCase() + word.slice(1);
    for (const at of [0, 20, good.length - word.length]) {
      const put = (text: string) => good.slice(0, at) + text + good.slice(at + text.length);
      for (const text of [word, word.toUpperCase(), capital]) {
        assert.deepEqual(readHookSecrets(`v1,whsec_${put(text)}`).keys, [], `${text} at ${at}`);
      }
      // With one letter changed it's a good key again.
      assert.equal(readHookSecrets(`v1,whsec_${put(`${word.slice(0, 2)}7${word.slice(3)}`)}`).keys.length, 1, `${word} at ${at}`);
    }
  }
});

test("a short typed phrase is refused for its length, whatever it says", () => {
  // 32 characters of base64 are only 24 bytes. None of these has a listed word.
  for (const typed of ["YourKeyGoesHereYourKeyGoesHere00", "ThisIsNotARealKeyThisIsNotAReal0", "MyVibeSendEmailHookKeyForVibeApp"]) {
    assert.equal(Buffer.from(typed, "base64").toString("base64"), typed);
    assert.deepEqual(readHookSecrets(`v1,whsec_${typed}`).keys, [], typed);
  }
});

test("a weak or well-known secret is refused, even when it's written correctly", () => {
  const weak: Record<string, Buffer> = {
    "16 bytes": randomBytes(16),
    "24 bytes": randomBytes(24),
    "31 bytes": randomBytes(31),
    "all zeros": Buffer.alloc(32),
    "one byte over and over": Buffer.alloc(32, 0xfe),
    "three bytes over and over": Buffer.from("fe01c3".repeat(11), "hex"),
    "counting up from 0": Buffer.from(Array.from({ length: 32 }, (_, i) => i)),
    "counting down from 255": Buffer.from(Array.from({ length: 48 }, (_, i) => 255 - i)),
    "counting up in sevens, past 255": Buffer.from(Array.from({ length: 60 }, (_, i) => (200 + 7 * i) % 256)),
    "a phrase someone typed": Buffer.from("please-replace-me-with-a-real-secret"),
    "a phrase with a line break": Buffer.from("please replace me with a real secret\n"),
    "a hex string someone encoded": Buffer.from(randomBytes(16).toString("hex")),
  };
  for (const [what, key] of Object.entries(weak)) assert.deepEqual(readHookSecrets(asSecret(key)).keys, [], what);
  assert.deepEqual(readHookSecrets(`v1,whsec_${PUBLISHED}`).keys, [], "the one in the documents");
});

test("a badly written secret is refused", () => {
  const base64 = KEY.toString("base64"); // 32 bytes: 43 letters and "="
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const twin = `${base64.slice(0, 42)}${alphabet[alphabet.indexOf(base64[42]) + 1]}=`;
  assert.deepEqual(Buffer.from(twin, "base64"), KEY);
  for (const value of [
    base64,
    `whsec_${base64}`,
    `v1,${base64}`,
    `v1a,whsec_${base64}`,
    `V1,whsec_${base64}`,
    `v1,whsec_${twin}`, // the same bytes, not the normal spelling
    `v1,whsec_${base64.slice(0, 43)}`, // no "="
    `v1,whsec_${base64}=`,
    `v1,whsec_${base64.slice(0, 10)} ${base64.slice(10)}`,
    `v1,whsec_${"-_".repeat(20)}`, // URL-safe letters
    `"v1,whsec_${base64}"`,
    `v1,whsec_${randomBytes(67).toString("base64")}`, // longer than the server takes
    `v1,whsec_${"A".repeat(1_000_000)}`,
  ]) {
    assert.deepEqual(readHookSecrets(value).keys, [], value.slice(0, 40));
  }
});

test("it has no packages to trust: only node:crypto", () => {
  const source = readFileSync(new URL("send-email-hook-signature.ts", import.meta.url), "utf8");
  assert.deepEqual(source.match(/^import .*$/gm), ['import { createHmac, timingSafeEqual } from "node:crypto";']);
  assert.doesNotMatch(source, /console\.|import\(|require\(/);
});
