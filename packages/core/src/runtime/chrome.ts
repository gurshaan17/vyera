/**
 * Finding a browser to render frames in (spec §8, §16): the user's installed Chrome or
 * Chromium, else a `chrome-headless-shell` Vyera downloaded into `~/.vyera/browsers`.
 *
 * Looked up in this order: `$VYERA_CHROME`, an installed Chrome/Chromium, then the downloaded
 * headless shell. Nothing here starts a browser; `render/browser.ts` does that.
 */
import os from "node:os";
import path from "node:path";
import { isExecutable, onPath, vyeraHome } from "./index.js";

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

/** The platform folder name Chrome for Testing uses. */
export function chromePlatform(): string | undefined {
  const { platform, arch } = process;
  if (platform === "darwin") return arch === "arm64" ? "mac-arm64" : "mac-x64";
  if (platform === "linux" && arch === "x64") return "linux64";
  if (platform === "win32") return arch === "ia32" ? "win32" : "win64";
  return undefined;
}

/** Where a downloaded headless shell is kept. */
export function headlessShellPath(): string | undefined {
  const p = chromePlatform();
  if (!p) return undefined;
  const bin = process.platform === "win32" ? "chrome-headless-shell.exe" : "chrome-headless-shell";
  return path.join(
    vyeraHome(),
    "browsers",
    "chrome-headless-shell",
    `chrome-headless-shell-${p}`,
    bin,
  );
}

/** Locate a browser. Throws `ChromeNotFoundError` when there is none. */
export function findChrome(): Chrome {
  const env = process.env.VYERA_CHROME;
  if (env) {
    if (!isExecutable(env)) throw new ChromeNotFoundError(`VYERA_CHROME=${env} does not exist`);
    const kind = /headless[-_]shell/i.test(path.basename(env)) ? "headless-shell" : "chrome";
    return { path: env, kind, from: "env" };
  }
  for (const p of installedCandidates()) {
    if (isExecutable(p)) return { path: p, kind: "chrome", from: "installed" };
  }
  const shell = headlessShellPath();
  if (shell && isExecutable(shell)) return { path: shell, kind: "headless-shell", from: "vyera" };
  throw new ChromeNotFoundError("not installed, and none downloaded to ~/.vyera/browsers");
}

export function hasChrome(): boolean {
  try {
    findChrome();
    return true;
  } catch {
    return false;
  }
}
