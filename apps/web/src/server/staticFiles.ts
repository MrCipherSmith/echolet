import { statSync } from "node:fs";
import { resolve, sep } from "node:path";

function isFile(path: string): boolean {
  try { return statSync(path).isFile(); } catch { return false; }
}

// `resolve` restarts at any absolute segment, so a request path such as `/.//etc/passwd`
// would otherwise name a file outside the bundle. Anything outside it, like any unknown
// path, gets the single-page application instead.
export function resolveStaticFile(root: string, pathname: string): string {
  const base = resolve(root);
  const target = resolve(base, `.${sep}${pathname.replace(/^\/+/, "")}`);
  return target.startsWith(base + sep) && isFile(target) ? target : resolve(base, "index.html");
}
