import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ensureRuntime, settings } from "../modules/runtime.js";
import { cwd, env, npxRun } from "./consumer.mjs";

// Minimal i386 COFF object with one function returning a constant.
function object(name, value) {
  const bytes = Buffer.alloc(88);
  bytes.writeUInt16LE(0x14c, 0);
  bytes.writeUInt16LE(1, 2);
  bytes.writeUInt32LE(66, 8);
  bytes.writeUInt32LE(1, 12);
  bytes.write(".text", 20);
  bytes.writeUInt32LE(6, 36);
  bytes.writeUInt32LE(60, 40);
  bytes.writeUInt32LE(0x60000020, 56);
  bytes.set([0xb8, value, 0, 0, 0, 0xc3], 60);
  bytes.write("_answer", 66);
  bytes.writeUInt16LE(1, 78);
  bytes.writeUInt16LE(0x20, 80);
  bytes[82] = 2;
  bytes.writeUInt32LE(4, 84);
  writeFileSync(join(cwd, name), bytes);
}

const first = npxRun("--help");
assert.equal(first.status, 0, first.stderr.toString());
const { exe } = await ensureRuntime({ ...settings(env), offline: true });
function compare(args, failure = false, packed = npxRun(...args)) {
  const native = spawnSync(exe, args, { cwd, env, windowsHide: true });
  if (native.error) throw native.error;
  console.log(...args, "exit", native.status, packed.status);
  assert.equal(packed.status, native.status, packed.stderr.toString());
  assert.equal(native.status !== 0, failure, native.stderr.toString());
  assert.deepEqual(packed.stdout, native.stdout);
  assert.deepEqual(packed.stderr, native.stderr);
  return packed.stdout.toString();
}
assert.match(compare(["--help"], false, first), /diff[\s\S]*report/);
compare(["--version"]);
env.OBJDIFF_OFFLINE = "true";
compare(["diff", "--help"]);
compare(["--"], true);
compare(["--unknown"], true);
object("target.o", 42);
object("base.o", 43);
object("Łódź ą.o", 43);
for (const file of ["base.o", "Łódź ą.o"]) {
  const output = compare(["diff", "-1", "target.o", "-2", file, "-o", "-"]);
  assert.match(JSON.stringify(JSON.parse(output)), /_answer/);
}
compare(["diff", "-1", "missing.o", "-2", "base.o", "-o", "-"], true);

const manifest = JSON.parse(readFileSync(join(dirname(exe), "manifest.json"), "utf8"));
env.OBJDIFF_TAG = manifest.tag;
console.log("Pinned offline", manifest.tag);
compare(["--version"]);
appendFileSync(exe, "corruption");
const blocked = npxRun("--version");
assert.equal(blocked.status, 1);
assert.equal(blocked.stdout.length, 0);
assert.match(blocked.stderr.toString(), /No valid objdiff installation available offline/);
