# objdiff Runtime

Compare object files on Windows x64 with [objdiff-cli](https://github.com/encounter/objdiff).
To list the commands and options, run

```sh
npx -y --prefer-online objdiff-runtime@latest --help
```

The help lists `diff` and `report`. To compare two files in the current directory
and print the result as JSON, run

```sh
npx -y --prefer-online objdiff-runtime@latest diff -1 target.o -2 base.o -o -
```

You need x64 Node.js 22.18 or later with npm. The first run downloads the
latest stable Windows x64 CLI from [GitHub Releases](https://github.com/encounter/objdiff/releases)
and verifies its SHA-256 against GitHub's release metadata. Each run uses
the cached executable unless an update is due. The runtime checks at most
once every 24 hours, including failed attempts. A verified update takes
effect immediately. If an update fails, the runtime warns on stderr and
uses the last working copy when available.

| Environment variable | Effect |
| --- | --- |
| `OBJDIFF_TAG` | Pin a stable release such as `v3.8.3`. The first download requires a published SHA-256. Unset to resume automatic updates. |
| `OBJDIFF_OFFLINE` | Set to `true` to use only a verified cached executable. Defaults to `false`. For fully offline use, npm also needs the wrapper and its dependencies cached. Use `npx --offline` in place of `npx --prefer-online`. |
| `OBJDIFF_CACHE_DIR` | Set an absolute cache path. Defaults to `%LOCALAPPDATA%\objdiff-runtime\Cache`. |
