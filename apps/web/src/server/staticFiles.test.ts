import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveStaticFile } from "./staticFiles";

let dir: string;
let root: string;
let secret: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "echolet-static-"));
  root = join(dir, "client");
  secret = join(dir, "store.key");
  mkdirSync(join(root, "assets"), { recursive: true });
  mkdirSync(join(dir, "client-private"));
  for (const file of [join(root, "index.html"), join(root, "assets", "a.png"), join(dir, "client-private", "x"), secret]) writeFileSync(file, "x");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("station static files", () => {
  it("serves bundle files and falls back to the application", () => {
    expect(resolveStaticFile(root, "/assets/a.png")).toBe(join(root, "assets", "a.png"));
    for (const path of ["/", "/contacts", "/assets"]) expect(resolveStaticFile(root, path)).toBe(join(root, "index.html"));
  });

  it("never resolves outside the bundle", () => {
    const rawPaths = [`/./${secret}`, `//${secret}`, "/../store.key", "/../client-private/x", `/.//${secret}`];
    for (const path of rawPaths) {
      expect(resolveStaticFile(root, path)).toBe(join(root, "index.html"));
      expect(resolveStaticFile(root, new URL(`http://127.0.0.1${path}`).pathname)).toBe(join(root, "index.html"));
    }
  });
});
