import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import pkg from "../package.json" with { type: "json" };
import { archive, cwd, env } from "./consumer.mjs";
import { checkArchive, packageFiles } from "./package-files.mjs";

const output = execFileSync(process.execPath, [
  process.env.npm_execpath, "pack", "--json", "--ignore-scripts", "--pack-destination", cwd,
], { env, encoding: "utf8" });
const [pack] = Object.values(JSON.parse(output));
assert.equal(pack.name, "objdiff-runtime");
assert.equal(pack.version, pkg.version);
assert.deepEqual(pack.files.map((file) => file.path).sort(), packageFiles());
const path = join(cwd, pack.filename);
assert.equal(checkArchive(process.cwd(), path), pack.integrity);
copyFileSync(path, archive);
assert.equal(pkg.private, undefined);
assert.equal(pkg.license, "MIT");
assert.equal(pkg.publishConfig.access, "public");
assert.deepEqual(pkg.bin, { [pkg.name]: "cli.js" });
assert.deepEqual(Object.keys(pkg.dependencies), ["proper-lockfile"]);
console.log(archive, pack.integrity, packageFiles());
