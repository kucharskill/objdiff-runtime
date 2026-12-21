#!/usr/bin/env node
import { ensureRuntime, settings } from "./modules/runtime.js";
import { passthrough } from "./modules/process.js";

const controller = new AbortController();
const { signal } = controller;
for (const name of ["SIGINT", "SIGTERM"]) process.on(name, () => controller.abort(name));

try {
  const runtime = await ensureRuntime({ ...settings(), signal });
  if (runtime.warning) console.error("objdiff-runtime: " + runtime.warning);
  process.exitCode = await passthrough(runtime.exe, process.argv.slice(2), signal);
} catch (error) {
  if (!signal.aborted) console.error("objdiff-runtime: " + error.message);
  process.exitCode = 1;
} finally {
  if (signal.aborted) process.exitCode = signal.reason === "SIGINT" ? 130 : 143;
}
