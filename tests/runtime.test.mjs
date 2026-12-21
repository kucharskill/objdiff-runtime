import assert from "node:assert/strict";
import { after, test } from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { rm, mkdir, mkdtemp, readFile, unlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ensureRuntime, settings } from "../modules/runtime.js";
import { asset, fixture } from "./provider.mjs";

const tmp = resolve(".tmp");
await mkdir(tmp, { recursive: true });
const suite = await mkdtemp(join(tmp, "suite-"));
after(() => rm(suite, { recursive: true, force: true }));
const env = { ...process.env, TMP: tmp, TEMP: tmp, TMPDIR: tmp };
Object.assign(process.env, { TMP: tmp, TEMP: tmp, TMPDIR: tmp });
const fresh = async () => fixture(await mkdtemp(join(suite, "cache-")));
const day = 86400000;

test("Windows x64 only, stable absolute paths and strict options", () => {
  const options = { LOCALAPPDATA: tmp };
  assert.throws(() => settings(options, "linux", "x64"), /Windows x64/);
  assert.throws(() => settings(options, "win32", "arm64"), /arm64/);
  const win = (changes) => settings({ ...options, ...changes }, "win32", "x64");
  assert.equal(win().root, join(tmp, "objdiff-runtime", "Cache", "win32-x64"));
  assert.throws(() => win({ OBJDIFF_CACHE_DIR: "." }), /absolute/);
  assert.throws(() => win({ OBJDIFF_TAG: "../bad" }), /TAG/);
  assert.throws(() => win({ OBJDIFF_OFFLINE: "typo" }), /OFFLINE/);
});

test("separate processes and working directories share one check and one set", async () => {
  const { root } = await fresh();
  const url = (file) => JSON.stringify(pathToFileURL(resolve(file)).href);
  const code = [
    "import { ensureRuntime } from " + url("modules/runtime.js"),
    "import { fixture } from " + url("tests/provider.mjs"),
    "const set = await ensureRuntime(fixture(process.argv[1]))",
    "console.log(set.exe)",
  ].join(";\n");
  const results = await Promise.all([0, 1, 2].map((i) =>
    promisify(execFile)(process.execPath, ["--input-type=module", "-e", code, root],
      { env, cwd: i ? tmp : root, windowsHide: true })));
  const requests = (await readFile(join(root, "requests"), "utf8")).trim().split("\n");
  assert.equal(requests.length, 2);
  assert.match(requests[0], /releases\/latest$/);
  assert.equal(requests[1], "https://github.com/encounter/objdiff/releases/download/v1.0.0/" + asset);
  assert.equal(new Set(results.map((r) => r.stdout)).size, 1);
  assert.ok(results[0].stdout.trim().endsWith(asset));
});

test("24 h from attempt, unchanged release, outages and corrupt update", async () => {
  const mock = await fresh();
  const first = await ensureRuntime(mock);
  assert.deepEqual(mock.downloads, [asset]);
  mock.time += day - 1;
  assert.deepEqual(await ensureRuntime(mock), first);
  assert.equal(mock.lookups, 1);
  mock.time++;
  assert.deepEqual(await ensureRuntime(mock), first);
  assert.equal(mock.lookups, 2);
  assert.deepEqual(mock.downloads, [asset]);
  mock.time += day;
  mock.down = true;
  assert.match((await ensureRuntime(mock)).warning, /offline/);
  mock.time += day - 1;
  assert.deepEqual(await ensureRuntime(mock), first);
  assert.equal(mock.lookups, 3);
  mock.time++;
  mock.down = false;
  mock.tagName = "v1.1.0";
  mock.bad = true;
  const fallback = await ensureRuntime(mock);
  assert.match(fallback.warning, /SHA-256/);
  assert.equal(fallback.exe, first.exe);
  assert.deepEqual(await ensureRuntime(mock), first);
  assert.equal(mock.lookups, 4);
  mock.bad = null;
  mock.time += day;
  const updated = await ensureRuntime(mock);
  assert.notEqual(updated.exe, first.exe);
  assert.equal(mock.lookups, 5);
  assert.deepEqual(await ensureRuntime({ ...mock, tag: "v1.0.0", offline: true }), first);
  assert.deepEqual(await ensureRuntime({ ...mock, tag: "v1.0.0" }), first);
  assert.equal(mock.lookups, 5);
});

test("offline miss, exact tag, repair one broken file, recover missing pointer", async () => {
  const mock = await fresh();
  await assert.rejects(ensureRuntime({ ...mock, offline: true }), /offline/);
  assert.equal(mock.lookups, 0);
  const first = await ensureRuntime(mock);
  await writeFile(first.exe, "bad");
  await assert.rejects(ensureRuntime({ ...mock, offline: true }), /offline/);
  const fixed = await ensureRuntime(mock);
  assert.deepEqual(mock.downloads, [asset, asset]);
  assert.equal(mock.lookups, 1);
  await unlink(join(mock.root, "latest.json"));
  assert.deepEqual(await ensureRuntime({ ...mock, offline: true }), fixed);
  await assert.rejects(ensureRuntime({ ...mock, tag: "v2.0.0" }), /Unexpected/);
  assert.match(await readFile(join(mock.root, "requests"), "utf8"), /releases\/tags\/v2.0.0/);
});

test("no installation after missing digest, bad download or wrong PE architecture", async () => {
  for (const [change, pattern] of [
    [{ draft: true }, /Unexpected/], [{ prerelease: true }, /Unexpected/],
    [{ duplicate: true }, /SHA-256/], [{ missing: true }, /SHA-256/], [{ bad: true }, /SHA-256/],
    [{ machine: 0xaa64 }, /Windows x64/], [{ down: true }, /offline/],
  ]) {
    const mock = Object.assign(await fresh(), change);
    await assert.rejects(ensureRuntime(mock), pattern);
    await assert.rejects(ensureRuntime({ ...mock, offline: true }), /offline/);
    if (mock.down) await assert.rejects(ensureRuntime(mock), /24-hour/);
    assert.equal(mock.lookups, 1);
  }
});

test("abort a blocked waiter and a download, then resume without a new lookup", async () => {
  const mock = await fresh();
  let unblock;
  const gate = new Promise((resolve) => { unblock = resolve; });
  let entered;
  const started = new Promise((resolve) => { entered = resolve; });
  const cancel = new AbortController();
  const first = ensureRuntime({
    ...mock, signal: cancel.signal,
    fetcher: async (url) => {
      entered();
      await gate;
      return mock.fetcher(url);
    },
  });
  await started;
  try {
    await assert.rejects(ensureRuntime({ ...mock, signal: AbortSignal.timeout(50) }), /abort/i);
  } finally {
    mock.cancel = cancel;
    unblock();
  }
  await assert.rejects(first, /abort/i);
  assert.ok((await ensureRuntime(mock)).exe);
  assert.equal(mock.lookups, 1);
});
