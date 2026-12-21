import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
export const asset = "objdiff-cli-windows-x86_64.exe";

export function fixture(root) {
  const mock = {
    root, time: 1000000000, tagName: "v1.0.0", lookups: 0, downloads: [],
    now: () => mock.time,
    async fetcher(url) {
      function binary() {
        const bytes = Buffer.alloc(160);
        bytes.write("MZ");
        bytes.writeUInt32LE(80, 60);
        bytes.writeUInt32LE(0x4550, 80);
        bytes.writeUInt16LE(mock.machine ?? 0x8664, 84);
        bytes.write(asset + mock.tagName, 100);
        return bytes;
      }
      appendFileSync(join(root, "requests"), url + "\n");
      if (url.startsWith("https://api.github.com/")) {
        mock.lookups++;
        if (mock.down) throw Error("offline");
        const digest = "sha256:" + createHash("sha256").update(binary()).digest("hex");
        const assets = [{ name: "objdiff-windows-x86_64.exe" },
          { name: asset, digest: mock.missing ? null : digest }];
        if (mock.duplicate) assets.push(assets[1]);
        return Response.json({ tag_name: mock.tagName, assets,
          draft: !!mock.draft, prerelease: !!mock.prerelease });
      }
      mock.downloads.push(url.split("/").pop());
      if (mock.cancel) mock.cancel.abort();
      return new Response(mock.bad ? "damaged" : binary());
    },
  };
  return mock;
}
