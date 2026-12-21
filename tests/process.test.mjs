import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { rmSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { passthrough } from "../modules/process.js";

test("preserves argv, working directory, environment, streams and status", (t) => {
  const tmp = resolve(".tmp");
  mkdirSync(tmp, { recursive: true });
  const cwd = mkdtempSync(join(tmp, "Łódź ą "));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const url = pathToFileURL(resolve("modules/process.js")).href;
  const args = ["", " spaced ", 'a"b', "測試", "Łódź", "a & b", "--", "--version", "-?", "-h", "--help", "a b\\"];
  writeFileSync(join(cwd, "child.mjs"), `
    import { readFileSync } from "node:fs";
    console.log(JSON.stringify([process.argv.slice(2), process.cwd(), process.env.TEST_ARG]));
    process.stderr.write(readFileSync(0));
    process.exitCode = 37;
  `);
  const wrapper = `
    import { passthrough } from ${JSON.stringify(url)};
    process.exitCode = await passthrough(process.execPath, ["child.mjs", ...process.argv.slice(1)],
      new AbortController().signal);
  `;
  const input = Buffer.from([255, 0, 10, 13, 1]);
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", wrapper, "--", ...args],
    { input, cwd, windowsHide: true, env: { ...process.env, TEST_ARG: "ą" } });
  assert.equal(result.status, 37, result.stderr.toString());
  assert.deepEqual(JSON.parse(result.stdout), [args, cwd, "ą"]);
  assert.deepEqual(result.stderr, input);
});

test("cancel the child and wait for its exit", async () => {
  const controller = new AbortController();
  const result = passthrough(process.execPath, ["-e", "setInterval(() => {}, 1000)"], controller.signal);
  controller.abort("SIGINT");
  assert.notEqual(await result, 0);
});
