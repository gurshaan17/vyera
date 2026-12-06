/**
 * Finding a browser to render frames in (spec §8, §16): the user's installed Chrome or
 * Chromium, else a `chrome-headless-shell` from Chrome for Testing, downloaded on first use,
 * pinned and checksummed:
 *
 *   ~/.vyera/browsers/chrome-headless-shell/158.0.8127.107/chrome-headless-shell-mac-arm64/…
 *   ~/.vyera/browsers/chrome-headless-shell/158.0.8127.107.json   { version, sha256, license, … }
 *
 * Looked up in this order: `$VYERA_CHROME`, an installed Chrome/Chromium, then the downloaded
 * headless shell. Nothing here starts a browser; `render/browser.ts` does that.
 */
import { randomBytes } from "node:crypto";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { writeJsonAtomic } from "../project/io.js";
import { type DownloadOptions, downloadVerified, offline } from "./download.js";
import { isExecutable, onPath, vyeraHome } from "./index.js";
import { unzip } from "./unzip.js";

export interface Chrome {
  path: string;
  /** A headless shell is launched in the old headless mode; full Chrome in the new one. */
  kind: "chrome" | "headless-shell";
  from: "env" | "installed" | "vyera";
}

export class ChromeNotFoundError extends Error {
  constructor(detail: string) {
    super(
      `no Chrome or Chromium was found (${detail}). Install Google Chrome, or set VYERA_CHROME to a Chrome, Chromium or chrome-headless-shell executable.`,
    );
    this.name = "ChromeNotFoundError";
  }
}

/** Where Chrome usually lives on this platform. */
function installedCandidates(): string[] {
  switch (process.platform) {
    case "darwin": {
      const apps = ["/Applications", path.join(os.homedir(), "Applications")];
      const bundles = [
        ["Google Chrome.app", "Google Chrome"],
        ["Chromium.app", "Chromium"],
        ["Google Chrome for Testing.app", "Google Chrome for Testing"],
      ];
      return apps.flatMap((dir) =>
        bundles.map(([app, bin]) =>
          path.join(dir, app as string, "Contents", "MacOS", bin as string),
        ),
      );
    }
    case "win32": {
      const roots = [
        process.env.PROGRAMFILES,
        process.env["PROGRAMFILES(X86)"],
        process.env.LOCALAPPDATA,
      ].filter((r): r is string => !!r);
      return roots.flatMap((r) => [
        path.join(r, "Google", "Chrome", "Application", "chrome.exe"),
        path.join(r, "Chromium", "Application", "chrome.exe"),
      ]);
    }
    default:
      return ["google-chrome-stable", "google-chrome", "chromium", "chromium-browser"]
        .map((name) => onPath(name))
        .filter((p): p is string => !!p);
  }
}

export type ChromePlatform =
  | "mac-arm64"
  | "mac-x64"
  | "linux64"
  | "linux-arm64"
  | "win32"
  | "win64";

/**
 * The pinned headless shell (Chrome for Testing). Chromium is BSD-3-Clause; the archive carries
 * its own licence and third-party notices.
 */
export const HEADLESS_SHELL = {
  version: "158.0.8127.107",
  license: "BSD-3-Clause",
  homepage: "https://googlechromelabs.github.io/chrome-for-testing/",
  archives: {
    "mac-arm64": {
      sha256: "9ab7c86e4bee7ad5d0d6ae4eb7f23ebf82392cb404ed1e92664095bd152265e7",
      size: 105_065_585,
    },
    "mac-x64": {
      sha256: "342b6f94805bc36cfd19118e34991d8416956d79189cf027c6c1fd74d75b91b7",
      size: 111_826_542,
    },
    linux64: {
      sha256: "a471489f6d63a8bf235009d2a74f4465e9adff3c79eb8620602775a284b999af",
      size: 132_004_236,
    },
    "linux-arm64": {
      sha256: "efa5fb5763113b9ef27ca815ec53550e20626c033681a59a7f00bbbde7a59bcd",
      size: 129_988_285,
    },
    win32: {
      sha256: "ecca3c8c728ca1f3c46527f4e9f1663207d239fcf64117e4a3b0b70044742411",
      size: 122_600_800,
    },
    win64: {
      sha256: "8d16d67cab7cd6a45a90af8cb56446c02afad7e5d6f2e3741f026054607b7de8",
      size: 129_064_493,
    },
  } satisfies Record<ChromePlatform, { sha256: string; size: number }>,
} as const;

/** The platform folder name Chrome for Testing uses, or undefined where it has no build. */
export function chromePlatform(): ChromePlatform | undefined {
  const { platform, arch } = process;
  if (platform === "darwin") return arch === "arm64" ? "mac-arm64" : "mac-x64";
  if (platform === "linux" && arch === "x64") return "linux64";
  if (platform === "linux" && arch === "arm64") return "linux-arm64";
  if (platform === "win32") return arch === "ia32" ? "win32" : "win64";
  return undefined;
}

export function headlessShellUrl(p: ChromePlatform, version: string = HEADLESS_SHELL.version) {
  return `https://storage.googleapis.com/chrome-for-testing-public/${version}/${p}/chrome-headless-shell-${p}.zip`;
}

const shellRoot = () => path.join(vyeraHome(), "browsers", "chrome-headless-shell");

/** Where the pinned headless shell is (or will be) installed. */
export function headlessShellPath(): string | undefined {
  const p = chromePlatform();
  if (!p) return undefined;
  const bin = process.platform === "win32" ? "chrome-headless-shell.exe" : "chrome-headless-shell";
  return path.join(shellRoot(), HEADLESS_SHELL.version, `chrome-headless-shell-${p}`, bin);
}

/**
 * Locate a browser. Throws `ChromeNotFoundError` when there is none. `installed: false` skips
 * installed browsers (tests, or to force the pinned build).
 */
export function findChrome({ installed = true }: { installed?: boolean } = {}): Chrome {
  const env = process.env.VYERA_CHROME;
  if (env) {
    if (!isExecutable(env)) throw new ChromeNotFoundError(`VYERA_CHROME=${env} does not exist`);
    const kind = /headless[-_]shell/i.test(path.basename(env)) ? "headless-shell" : "chrome";
    return { path: env, kind, from: "env" };
  }
  for (const p of installed ? installedCandidates() : []) {
    if (isExecutable(p)) return { path: p, kind: "chrome", from: "installed" };
  }
  const shell = headlessShellPath();
  if (shell && isExecutable(shell)) return { path: shell, kind: "headless-shell", from: "vyera" };
  throw new ChromeNotFoundError("not installed, and none downloaded to ~/.vyera/browsers");
}

export interface EnsureChromeOptions extends DownloadOptions {
  /** Look for an installed Chrome first (default). */
  installed?: boolean | undefined;
  /** Download from here instead of Google's storage (mirrors, tests). */
  url?: string | undefined;
  /** The archive's checksum and size instead of the pinned ones (tests). */
  archive?: { sha256: string; size: number } | undefined;
}

/**
 * A browser to render with, downloading the pinned headless shell when there is none.
 * `VYERA_OFFLINE=1` forbids the download.
 */
export async function ensureChrome(opts: EnsureChromeOptions = {}): Promise<Chrome> {
  try {
    return findChrome({ installed: opts.installed ?? true });
  } catch (e) {
    if (!(e instanceof ChromeNotFoundError) || process.env.VYERA_CHROME) throw e;
  }
  const p = chromePlatform();
  const bin = headlessShellPath();
  if (!p || !bin) {
    throw new ChromeNotFoundError(
      `there is no chrome-headless-shell build for ${process.platform}-${process.arch}`,
    );
  }
  const url = opts.url ?? headlessShellUrl(p);
  if (offline()) {
    throw new ChromeNotFoundError(
      `VYERA_OFFLINE=1 forbids downloading chrome-headless-shell; download ${url}, unzip it into ${path.join(shellRoot(), HEADLESS_SHELL.version)}`,
    );
  }

  const root = shellRoot();
  const archive = opts.archive ?? HEADLESS_SHELL.archives[p];
  const zip = path.join(root, `chrome-headless-shell-${HEADLESS_SHELL.version}-${p}.zip`);
  const staging = path.join(root, `.${HEADLESS_SHELL.version}.${randomBytes(4).toString("hex")}`);
  const final = path.join(root, HEADLESS_SHELL.version);
  await mkdir(root, { recursive: true });
  try {
    await downloadVerified(
      `chrome-headless-shell ${HEADLESS_SHELL.version}`,
      url,
      zip,
      archive,
      opts,
    );
    await unzip(zip, staging);
    await rm(final, { recursive: true, force: true });
    try {
      await rename(staging, final);
    } catch (e) {
      // Another process installed it first.
      if (!(await stat(bin).catch(() => null))) throw e;
    }
    await writeJsonAtomic(`${final}.json`, {
      name: "chrome-headless-shell",
      version: HEADLESS_SHELL.version,
      platform: p,
      sha256: archive.sha256,
      license: HEADLESS_SHELL.license,
      url,
      installedAt: new Date().toISOString(),
    });
  } finally {
    await rm(staging, { recursive: true, force: true });
    await rm(zip, { force: true });
  }
  if (!isExecutable(bin)) {
    throw new ChromeNotFoundError(`the downloaded archive has no ${path.basename(bin)}`);
  }
  return { path: bin, kind: "headless-shell", from: "vyera" };
}

export function hasChrome(): boolean {
  try {
    findChrome();
    return true;
  } catch {
    return false;
  }
}
