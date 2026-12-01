/**
 * The picture in the code emails (code-email-header.ts): the exact PNG from
 * scripts/email-source, the right size, the one the HTML asks for, sent by
 * the installed Resend SDK as an inline attachment, and only ever on the
 * server.
 *
 * Run with:
 *   node --test src/lib/email/code-email-header.test.ts
 *
 * WHY THE RESOLVE HOOK: the module imports "server-only", which resolves to
 * an empty module here. Nothing is sent: `fetch` is a stand-in.
 */

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { Resend } from "resend";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("code-email-header.test.ts needs Node >= 22.15 (module.registerHooks)");
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,", format: "module", shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

const headerSpecifier = "./code-email-header.ts";
const { CODE_HEADER_ATTACHMENT } = (await import(headerSpecifier)) as typeof import("./code-email-header");
const htmlSpecifier = "./code-email-html.ts";
const { codeEmailHtml } = (await import(htmlSpecifier)) as typeof import("./code-email-html");

const SRC = new URL("../../", import.meta.url);
const PNG = readFileSync(new URL("../scripts/email-source/code-header-v1.png", SRC));

test("the bytes in the code are the PNG, exactly", () => {
  assert.equal(CODE_HEADER_ATTACHMENT.content, PNG.toString("base64"));
  assert.ok(Buffer.from(CODE_HEADER_ATTACHMENT.content, "base64").equals(PNG));
});

test("it's a 960x320 PNG under 50 KB, with no text or other notes inside", () => {
  assert.equal(PNG.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", "a PNG");
  assert.equal(PNG.subarray(12, 16).toString("latin1"), "IHDR");
  assert.deepEqual([PNG.readUInt32BE(16), PNG.readUInt32BE(20)], [960, 320]);
  assert.ok(PNG.length < 50 * 1024, `${PNG.length} bytes`);
  // Every piece of the file: only what draws it. No date, author, software or location.
  const pieces: string[] = [];
  for (let at = 8; at < PNG.length; at += PNG.readUInt32BE(at) + 12) pieces.push(PNG.subarray(at + 4, at + 8).toString("latin1"));
  assert.deepEqual(pieces.filter((piece) => !["IHDR", "pHYs", "PLTE", "IDAT", "IEND"].includes(piece)), []);
  assert.equal(pieces.at(-1), "IEND", "nothing is tucked in after the end");
});

test("the HTML asks for this attachment, at half its size", () => {
  const html = codeEmailHtml({ code: "00000101", line: "Type it.", small: "Safe.", header: "image" });
  assert.deepEqual(html.match(/cid:[^"]*/g), [`cid:${CODE_HEADER_ATTACHMENT.contentId}`]);
  assert.ok(html.includes('width="480" height="160"'));
});

test("the installed SDK sends it by name, as an inline attachment", async () => {
  const realFetch = globalThis.fetch;
  const bodies: string[] = [];
  globalThis.fetch = async (_url, init) => {
    bodies.push(String(init?.body));
    return Response.json({ id: "made-up" });
  };
  try {
    const { error } = await new Resend("re_made_up").emails.send({
      from: "Vibe <hello@example.com>",
      to: ["name@example.com"],
      subject: "Test",
      text: "Test",
      attachments: [CODE_HEADER_ATTACHMENT],
    });
    assert.equal(error, null);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(bodies.length, 1);
  assert.deepEqual((JSON.parse(bodies[0]) as { attachments: unknown }).attachments, [
    {
      content: PNG.toString("base64"),
      filename: "vibe.png",
      content_type: "image/png",
      content_id: "vibe-code-header",
    },
  ]);
});

test("it stays on the server: it says so first, and only the two senders use it", () => {
  const own = readFileSync(new URL("lib/email/code-email-header.ts", SRC), "utf8");
  // Next refuses to build a page that puts a "server-only" file in browser code.
  assert.ok(own.startsWith('import "server-only";\n'));
  const dir = fileURLToPath(SRC);
  const users = (readdirSync(dir, { recursive: true }) as string[])
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
    .filter((f) => /from\s+"[^"]*code-email-header"|import\("[^"]*code-email-header"\)/.test(readFileSync(dir + f, "utf8")))
    .sort();
  assert.deepEqual(users, ["lib/auth/send-email-hook.ts", "lib/email/resend-transactional.ts"]);
});
