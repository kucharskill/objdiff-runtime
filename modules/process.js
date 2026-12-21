import { spawn } from "node:child_process";

export function passthrough(command, args, signal) {
  signal.throwIfAborted();
  const child = spawn(command, args, {
    shell: false,
    stdio: "inherit",
    windowsHide: true,
  });
  return new Promise((resolve, reject) => {
    const stop = () => child.kill(signal.reason === "SIGINT" ? "SIGINT" : "SIGTERM");
    signal.addEventListener("abort", stop, { once: true });
    let failure;
    child.once("error", (error) => { failure = error; });
    child.once("close", (code, reason) => {
      signal.removeEventListener("abort", stop);
      if (failure) reject(failure);
      else resolve(code ?? (reason === "SIGINT" ? 130 : 143));
    });
  });
}
