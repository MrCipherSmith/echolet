import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { CLI_TEST_TIMEOUT_MS } from "../../test/childProcessTimeouts";
import { UNAUDITED_NOTICE } from "./shell-chrome";

const packageDir = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const entry = join(packageDir, "dist", `tui.doctorContacts-${String(process.pid)}.js`);

const OWN_IDENTITY = "hbRYeNqVnWC74METcY57eDEkV9qNQ6Qzuz6RpsIYQA";
const OWN_DEVICE = "733d80b0-e7e2-5e6c-ba84-0bcd96a373ea";
const PEER = {
  identity_id: "mL_Hg-NSPVUAvL8FnbFgw84kzb6KPNPQ-jYXJWU6XBI",
  device_id: "9f0c4a11-2b3c-4d5e-8f60-71829a3b4c5d",
  device_pubkey: "npsPUBKEY_aW9mNX62tZs5M0oqAWtn05cWtn9gCw0gM",
  signal_identity_key: "BQdNjP6tbN00N3eS6DNpmKpMDFDeDa4MFuUO1QWt8i",
} as const;

const WAIT_MS = 20_000;
const FRAME_HOME = `${String.fromCharCode(27)}[H${String.fromCharCode(27)}[2J`;

function lastFrame(painted: string): string {
  const frame = painted.split(FRAME_HOME).at(-1) ?? "";
  return frame
    .split(`${String.fromCharCode(27)}[`)
    .map((part, index) => (index === 0 ? part : part.replace(/^[0-9;?]*[a-zA-Z]/, "")))
    .join("");
}

const FAKE_CLI = [
  'import { connect } from "node:net";',
  "",
  "const argv = process.argv.slice(2);",
  'const flag = argv.findIndex((token) => token.startsWith("--"));',
  'const command = argv.slice(0, flag === -1 ? argv.length : flag).join(" ");',
  "",
  "const socket = connect(process.env.ECHOLET_FAKE_SOCKET);",
  'socket.on("error", () => { process.exitCode = 5; });',
  'socket.on("connect", () => { socket.write(JSON.stringify({ command, argv }) + "\\n"); });',
  'let buffer = "";',
  'socket.on("data", (chunk) => {',
  '  buffer += chunk.toString("utf8");',
  '  const newline = buffer.indexOf("\\n");',
  "  if (newline === -1) return;",
  "  const reply = JSON.parse(buffer.slice(0, newline));",
  "  process.exitCode = reply.exit;",
  "  socket.end();",
  "  process.stdout.write(reply.stdout);",
  "});",
].join("\n");

interface Announcement {
  readonly command: string;
  readonly socket: Socket;
  readonly held: boolean;
  released: boolean;
}

interface Waiter {
  readonly ready: () => boolean;
  readonly resolve: () => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

const cleanups: Array<() => Promise<void> | void> = [];

beforeAll(async () => {
  await build({
    entryPoints: [join(packageDir, "src/tui/main.ts")],
    outfile: entry,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22.13",
    external: ["@signalapp/libsignal-client"],
    legalComments: "none",
    sourcemap: false,
    banner: { js: 'import { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);' },
  });
}, 60_000);

afterAll(() => { rmSync(entry, { force: true }); });

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function startConsole() {
  const workDir = mkdtempSync(join(tmpdir(), "echolet-tui-doc-contacts-"));
  const fakeCli = join(workDir, "fake-cli.mjs");
  writeFileSync(fakeCli, FAKE_CLI, "utf8");
  const socketPath = join(tmpdir(), `etui-dc-${String(process.pid)}-${String(Date.now() % 1_000_000)}.sock`);

  const announcements: Announcement[] = [];
  const waiters: Waiter[] = [];
  const chunks: Buffer[] = [];
  let reserved = 1;

  const painted = (): string => Buffer.concat(chunks).toString("utf8");
  const settle = (): void => {
    for (let index = waiters.length - 1; index >= 0; index -= 1) {
      const waiter = waiters[index];
      if (waiter === undefined || !waiter.ready()) continue;
      waiters.splice(index, 1);
      clearTimeout(waiter.timer);
      waiter.resolve();
    }
  };
  const wait = (what: string, ready: () => boolean): Promise<void> => new Promise<void>((done, fail) => {
    if (ready()) { done(); return; }
    const timer = setTimeout(() => {
      const at = waiters.findIndex((candidate) => candidate.timer === timer);
      if (at !== -1) waiters.splice(at, 1);
      fail(new Error(`timed out waiting for ${what}`));
    }, WAIT_MS);
    waiters.push({ ready, resolve: done, timer });
  });

  const server: Server = createServer((socket) => {
    let buffer = "";
    socket.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const newline = buffer.indexOf("\n");
      if (newline === -1) return;
      const parsed = JSON.parse(buffer.slice(0, newline)) as { readonly command?: unknown };
      buffer = buffer.slice(newline + 1);
      const held = reserved > 0;
      if (held) reserved -= 1;
      announcements.push({
        command: typeof parsed.command === "string" ? parsed.command : "",
        socket,
        held,
        released: false,
      });
      if (!held) {
        socket.write(`${JSON.stringify({ stdout: JSON.stringify({ ok: false, error: { code: "PERSISTENCE_FAILURE" } }), exit: 5 })}\n`);
      }
      settle();
    });
  });

  await new Promise<void>((done, fail) => {
    server.once("error", fail);
    server.listen(socketPath, () => { done(); });
  });

  const child: ChildProcess = spawn(process.execPath, [
    entry,
    "--profile", join(workDir, "alice"),
    "--label", "alice",
    "--relay-url", "http://127.0.0.1:18317",
    "--store-key-env", "ECHOLET_TUI_DOC_CONTACTS_KEY",
    "--cli", fakeCli,
  ], {
    cwd: packageDir,
    env: { ...process.env, ECHOLET_FAKE_SOCKET: socketPath },
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stdout?.on("data", (chunk: Buffer) => { chunks.push(chunk); settle(); });
  child.stdin?.on("error", () => { /* console may exit early */ });

  let exited = false;
  const closed = new Promise<number | null>((done) => {
    child.once("close", (code) => { exited = true; settle(); done(code); });
  });

  cleanups.push(async () => {
    if (!exited) { child.kill("SIGKILL"); await closed; }
    for (const announcement of announcements) announcement.socket.destroy();
    await new Promise<void>((done) => { server.close(() => { done(); }); });
    rmSync(socketPath, { force: true });
    rmSync(workDir, { recursive: true, force: true });
  });

  return {
    announcements,
    painted,
    press: (key: string) => { child.stdin?.write(key); },
    awaitFrame: (needle: string) => wait(`frame containing ${JSON.stringify(needle)}`, () => painted().includes(needle)),
    awaitReservedChild: async (command: string) => {
      const match = (): Announcement | undefined =>
        announcements.find((entry) => entry.command === command && entry.held && !entry.released);
      await wait(`reserved ${command} child`, () => match() !== undefined);
      return match()!;
    },
    release: (announcement: Announcement, stdout: string, exit: number) => {
      announcement.released = true;
      announcement.socket.write(`${JSON.stringify({ stdout, exit })}\n`);
    },
    quit: () => { child.stdin?.write("q"); return closed; },
  };
}

describe("D-2: startup doctor populates contacts pane with pinned contacts and full identifiers (process-driven)", () => {
  it("shows pinned contacts with ● and all 4 full identifiers on contacts pane after startup doctor with no d/i/c keystroke", async () => {
    const operator = await startConsole();
    await operator.awaitFrame(UNAUDITED_NOTICE);

    const doctor = await operator.awaitReservedChild("doctor");
    operator.release(
      doctor,
      JSON.stringify({
        ok: true,
        data: {
          profile_id: "00000000-0000-4000-8000-000000000001",
          identity_id: OWN_IDENTITY,
          device_id: OWN_DEVICE,
          contact_count: 1,
          contacts: [PEER],
          storage: "encrypted",
          runtime: "node-reference",
        },
      }),
      0,
    );
    await operator.awaitFrame("doctor → ok (exit 0)");

    // Switch to contacts pane (ordinal 2) with NO manual d / i / c keystroke.
    operator.press("2");
    await operator.awaitFrame(PEER.signal_identity_key);

    const frame = lastFrame(operator.painted());
    expect(frame).toContain("●");
    expect(frame).toContain(PEER.identity_id);
    expect(frame).toContain(PEER.device_id);
    expect(frame).toContain(PEER.device_pubkey);
    expect(frame).toContain(PEER.signal_identity_key);

    await operator.quit();
    expect(operator.announcements.map((a) => a.command)).toEqual(["doctor"]);
  }, CLI_TEST_TIMEOUT_MS);
});
