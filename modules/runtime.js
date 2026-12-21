import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import lockfile from "proper-lockfile";
import { discover, download, name, validTag } from "./provider.js";

const day = 86400000;
const sha256 = (data) => createHash("sha256").update(data).digest("hex");

export function settings(env = process.env, platform = process.platform, arch = process.arch) {
  if (platform !== "win32" || arch !== "x64")
    throw Error("objdiff requires Windows x64 and x64 Node.js. Detected " + platform + "/" + arch + ".");
  const root = env.OBJDIFF_CACHE_DIR ||
    join(env.LOCALAPPDATA || join(homedir(), "AppData", "Local"), "objdiff-runtime", "Cache");
  if (!isAbsolute(root)) throw Error("OBJDIFF_CACHE_DIR must be absolute.");
  const tag = env.OBJDIFF_TAG || "";
  if (tag && !validTag(tag)) throw Error("Invalid OBJDIFF_TAG.");
  const offline = env.OBJDIFF_OFFLINE ?? "false";
  if (!["true", "false"].includes(offline)) throw Error("OBJDIFF_OFFLINE must be true or false.");
  return { root: join(root, "win32-x64"), tag, offline: offline === "true" };
}

async function lock(root, signal) {
  for (;;) {
    signal?.throwIfAborted();
    try {
      return await lockfile.lock(root, { stale: 120000 });
    } catch (error) {
      if (error.code !== "ELOCKED") throw error;
      await delay(100, undefined, { signal });
    }
  }
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return null;
    throw error;
  }
}

async function save(path, data) {
  const temp = path + "." + randomUUID();
  try {
    await writeFile(temp, JSON.stringify(data), { flag: "wx", mode: 0o600 });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

function matches(item, tag) {
  return validTag(item?.tag) && (!tag || tag === item.tag) &&
    /^[a-f0-9]{64}$/.test(item.digest);
}

async function validFile(file, digest) {
  try {
    if (!(await lstat(file)).isFile()) return false;
    const bytes = await readFile(file);
    if (sha256(bytes) !== digest || bytes.toString("hex", 0, 2) !== "4d5a") return false;
    const pe = bytes.readUInt32LE(60);
    return bytes.readUInt32LE(pe) === 0x4550 && bytes.readUInt16LE(pe + 4) === 0x8664;
  } catch {
    return false;
  }
}

async function inspect(root, item, tag) {
  if (!matches(item, tag) || !/^set-[a-f0-9-]{36}$/.test(item.dir)) return null;
  const exe = join(root, item.dir, name);
  return await validFile(exe, item.digest) ? { item, exe } : null;
}

// Reuse verified releases across pinned and automatic selections.
async function findSet(root, tag, descriptor) {
  const candidates = [];
  for (const dir of await readdir(root)) {
    if (!/^set-[a-f0-9-]{36}$/.test(dir)) continue;
    const item = await readJson(join(root, dir, "manifest.json"));
    if (item?.dir !== dir || !matches(item, tag)) continue;
    if (descriptor && item.digest !== descriptor.digest) continue;
    candidates.push(item);
  }
  for (const item of candidates.sort((a, b) => b.installedAt - a.installedAt)) {
    const hit = await inspect(root, item, tag);
    if (hit) return hit;
  }
}

async function install(descriptor, options) {
  const { root, signal } = options;
  const dir = "set-" + randomUUID();
  const work = await mkdtemp(join(root, ".install-"));
  try {
    const file = join(work, name);
    await download(descriptor, file, options);
    if (!await validFile(file, descriptor.digest))
      throw Error("Invalid objdiff Windows x64 executable or checksum.");
    const item = { ...descriptor, dir, installedAt: Date.now() };
    await save(join(work, "manifest.json"), item);
    signal?.throwIfAborted();
    await rename(work, join(root, dir));
    return { item, exe: join(root, dir, name) };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export async function ensureRuntime(options) {
  const { root, tag = "", offline, signal, now = Date.now } = options;
  const pointer = join(root, tag ? sha256(tag) + ".json" : "latest.json");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const unlock = await lock(root, signal);
  try {
    signal?.throwIfAborted();
    const state = (await readJson(pointer)) ?? {};
    const previous = await inspect(root, state.active, tag);
    const cached = previous ?? await findSet(root, tag);
    if (offline || (tag && cached)) {
      if (!cached) throw Error("No valid objdiff installation available offline. Run online first.");
      return { exe: cached.exe };
    }

    const time = now();
    const age = time - state.lastAttempt;
    const recent = Number.isFinite(age) && age >= 0 && age < day;
    if (cached && recent && (previous || state.failed)) return { exe: cached.exe };

    try {
      let descriptor = state.candidate;
      if (!recent) {
        // Persist the attempt before contacting GitHub, even if the process exits.
        state.lastAttempt = time;
        state.failed = true;
        delete state.candidate;
        await save(pointer, state);
        descriptor = await discover(tag, options);
        state.candidate = descriptor;
        await save(pointer, state);
      } else if (!matches(descriptor, tag)) {
        throw Error("Release check failed. Retry after the 24-hour check interval.");
      }
      const existing = await findSet(root, descriptor.tag, descriptor);
      const ready = existing ?? await install(descriptor, options);
      signal?.throwIfAborted();
      await save(pointer, { lastAttempt: state.lastAttempt, active: ready.item, candidate: descriptor });
      return { exe: ready.exe };
    } catch (error) {
      signal?.throwIfAborted();
      if (!cached) throw error;
      return { exe: cached.exe, warning: error.message + " Using cached " + cached.item.tag + "." };
    }
  } finally {
    await unlock();
  }
}
