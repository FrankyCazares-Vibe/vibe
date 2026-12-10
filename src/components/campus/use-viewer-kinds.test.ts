/**
 * useViewerKinds' shared read (Dec 10, 2026): a save that lands while the
 * first profile-bootstrap read is still in flight must win. The old read's
 * answer, or its 6 s abort, may not put the pre-save kinds back into the
 * value a hook mounting later starts from (peekViewerKinds).
 *
 * Run with:
 *   node --test src/components/campus/use-viewer-kinds.test.ts
 *
 * "react" is a stand-in (the hook itself isn't rendered here); "@/" paths
 * resolve to the real files under src/.
 */

import assert from "node:assert/strict";
import * as nodeModule from "node:module";
import { test } from "node:test";

type NextResolve = (specifier: string, context?: unknown) => unknown;
const { registerHooks } = nodeModule as unknown as {
  registerHooks?: (hooks: { resolve: (specifier: string, context: unknown, nextResolve: NextResolve) => unknown }) => void;
};
if (typeof registerHooks !== "function") throw new Error("use-viewer-kinds.test.ts needs Node >= 22.15 (module.registerHooks)");
const SRC_ROOT = new URL("../../", import.meta.url);
const REACT_STUB = `data:text/javascript,${encodeURIComponent("export function useState() {} export function useEffect() {}")}`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "react") return { url: REACT_STUB, format: "module", shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`${specifier.slice(2)}.ts`, SRC_ROOT).href, context);
    return nextResolve(specifier, context);
  },
});

// A deferred fetch: each call waits until the test settles it.
type Pending = { resolve: (res: Response) => void; reject: (err: unknown) => void };
const pending: Pending[] = [];
globalThis.fetch = (() =>
  new Promise<Response>((resolve, reject) => {
    pending.push({ resolve, reject });
  })) as typeof fetch;

const bootstrap = (kinds: string[]) =>
  new Response(JSON.stringify({ ok: true, interestKinds: kinds }), { status: 200 });
const flush = () => new Promise((r) => setTimeout(r, 0));

// A specifier in a variable, so the type checker leaves the `.ts` path alone.
const modSpecifier = "./use-viewer-kinds.ts";
const mod = (await import(modSpecifier)) as {
  setViewerKinds: (raw: unknown) => void;
  forgetViewerKinds: () => void;
  peekViewerKinds: () => readonly string[] | null;
};

test("a read with no save in between sets the kinds it read", async () => {
  mod.forgetViewerKinds();
  assert.equal(mod.peekViewerKinds(), null);
  pending.shift()!.resolve(bootstrap(["faith"]));
  await flush();
  assert.deepEqual(mod.peekViewerKinds(), ["faith"]);
});

test("a save mid-read wins over the older answer", async () => {
  mod.forgetViewerKinds();
  mod.setViewerKinds(["sports-fitness"]);
  pending.shift()!.resolve(bootstrap([]));
  await flush();
  assert.deepEqual(mod.peekViewerKinds(), ["sports-fitness"]);
});

test("a save mid-read wins over the read failing (the abort path)", async () => {
  mod.forgetViewerKinds();
  mod.setViewerKinds(["arts-music", "faith"]);
  pending.shift()!.reject(new DOMException("aborted", "AbortError"));
  await flush();
  assert.deepEqual(mod.peekViewerKinds(), ["faith", "arts-music"]);
});

test("a newer read wins over an older one still in flight", async () => {
  mod.forgetViewerKinds();
  mod.forgetViewerKinds();
  const [older, newer] = [pending.shift()!, pending.shift()!];
  newer.resolve(bootstrap(["gaming-tech"]));
  await flush();
  older.resolve(bootstrap(["greek-life"]));
  await flush();
  assert.deepEqual(mod.peekViewerKinds(), ["gaming-tech"]);
});
