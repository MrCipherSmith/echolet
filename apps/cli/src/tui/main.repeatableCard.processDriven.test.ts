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
const entry = join(packageDir, "dist", `tui.repeatableCard-${String(process.pid)}.js`);

const OWN_IDENTITY = "hbRYeNqVnWC74METcY57eDEkV9qNQ6Qzuz6RpsIYQA";
const OWN_DEVICE = "733d80b0-e7e2-5e6c-ba84-0bcd96a373ea";
const WAIT_MS = 20_000;
const FRAME_HOME = `${String.fromCharCode(27)}[H${String.fromCharCode(27)}[2J`;

function lastFrame(painted: string): string {
  const frame = painted.split(FRAME_HOME).at(-1) ?? "";
  return frame
    .split(`${String.fromCharCode(27)}[`)
    .map((part, index) => (index === 0 ? part : part.replace(/^[0-9;?]*[a-zA-Z]/, "")))
    .join("");
}

function makeCardJson(input: {
  readonly fill: number;
  readonly deviceId: string;
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
}): { readonly json: string; readonly identifiers: { readonly identity_id: string; readonly device_id: string; readonly device_pubkey: string; readonly signal_identity_key: string } } {
  const identityId = Buffer.alloc(32, input.fill).toString("base64url");
  const devicePubkey = Buffer.alloc(32, input.fill + 1).toString("base64url");
  const signalIdentityKey = Buffer.concat([Buffer.from([0x05]), Buffer.alloc(32, input.fill + 2)]).toString("base64url");
  const signature = Buffer.alloc(64, input.fill + 3).toString("base64url");
  const kyberPubkey = Buffer.concat([Buffer.from([0x08]), Buffer.alloc(1568, input.fill + 4)]).toString("base64url");
  const identifiers = {
    identity_id: identityId,
    device_id: input.deviceId,
    device_pubkey: devicePubkey,
    signal_identity_key: signalIdentityKey,
  };
  const json = JSON.stringify({
    type: "echolet_contact_card",
    version: 1,
    signal_bundle: {
      type: "signal_prekey_bundle",
      version: 2,
      suite: "libsignal-pq-v1",
      bundle_id: "11111111-1111-4111-8111-111111111111",
      created_at_ms: input.createdAtMs,
      expires_at_ms: input.expiresAtMs,
      device_record: {
        type: "device_record",
        version: 1,
        identity_id: identityId,
        device_id: input.deviceId,
        device_pubkey: devicePubkey,
        capabilities: { mailbox_poll: true },
        created_at_ms: input.createdAtMs,
        signature,
      },
      registration_id: 1,
      signal_identity_key: signalIdentityKey,
      signed_prekey: { key_id: 1, public_key: signalIdentityKey, signature },
      kyber_prekey: { key_id: 1, public_key: kyberPubkey, signature },
      one_time_prekey: { key_id: 1, public_key: signalIdentityKey },
      signature,
    },
  });
  return { json, identifiers };
}

const FAKE_CLI = [
  'import { connect } from "node:net";',
  "",
  "const argv = process.argv.slice(2);",
  'const flag = argv.findIndex((token) => token.startsWith("--"));',
  'const command = argv.slice(0, flag === -1 ? argv.length : flag).join(" ");',
  "",
  'let stdinSeen = "";',
  'process.stdin.on("data", (chunk) => { stdinSeen += chunk.toString("utf8"); });',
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
  "  buffer = buffer.slice(newline + 1);",
  '  if (typeof reply.stderr === "string") process.stderr.write(reply.stderr);',
  "  const finish = () => {",
  "    process.stdin.destroy();",
  "    process.stdout.write(reply.stdout);",
  "    process.exitCode = reply.exit;",
  "    socket.end();",
  "  };",
  "  if (reply.expectStdin !== true) { finish(); return; }",
  '  const check = () => { if (stdinSeen.includes("\\n")) finish(); };',
  '  process.stdin.on("data", check);',
  "  check();",
  "});",
].join("\n");

interface Announcement {
  readonly command: string;
  readonly argv: readonly string[];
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

async function startConsole(args: readonly string[], envKeyName: string) {
  const workDir = mkdtempSync(join(tmpdir(), "echolet-tui-cards-"));
  const fakeCli = join(workDir, "fake-cli.mjs");
  writeFileSync(fakeCli, FAKE_CLI, "utf8");
  const socketPath = join(tmpdir(), `etui-rc-${String(process.pid)}-${String(Date.now() % 1_000_000)}.sock`);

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
      const parsed = JSON.parse(buffer.slice(0, newline)) as { readonly command?: unknown; readonly argv?: unknown };
      buffer = buffer.slice(newline + 1);
      const held = reserved > 0;
      if (held) reserved -= 1;
      announcements.push({
        command: typeof parsed.command === "string" ? parsed.command : "",
        argv: Array.isArray(parsed.argv) ? parsed.argv.filter((v): v is string => typeof v === "string") : [],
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
    "--profile", join(workDir, "main"),
    "--label", "main",
    "--relay-url", "http://127.0.0.1:18317",
    "--store-key-env", envKeyName,
    "--cli", fakeCli,
    ...args,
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
    workDir,
    announcements,
    painted,
    reserveNextChild: () => { reserved += 1; },
    press: (key: string) => { child.stdin?.write(key); },
    awaitFrame: (needle: string) => wait(`frame containing ${JSON.stringify(needle)}`, () => painted().includes(needle)),
    awaitReservedChild: async (command: string) => {
      const match = (): Announcement | undefined =>
        announcements.find((entry) => entry.command === command && entry.held && !entry.released);
      await wait(`reserved ${command} child`, () => match() !== undefined);
      return match()!;
    },
    release: (announcement: Announcement, reply: { readonly stdout: string; readonly exit: number; readonly stderr?: string; readonly expectStdin?: boolean }) => {
      announcement.released = true;
      announcement.socket.write(`${JSON.stringify(reply)}\n`);
    },
    quit: () => { child.stdin?.write("q"); return closed; },
  };
}

describe("D-1: repeatable --card / --name pairs on contacts pane (process-driven)", () => {
  it("lists both valid and expired cards on contacts pane without importing at startup, and i spawns contact import with only the selected path", async () => {
    const cardsDir = mkdtempSync(join(tmpdir(), "echolet-cards-"));
    cleanups.push(() => { rmSync(cardsDir, { recursive: true, force: true }); });

    const now = Date.now();
    const validCard = makeCardJson({
      fill: 0x20,
      deviceId: "9f0c4a11-2b3c-4d5e-8f60-71829a3b4c5d",
      createdAtMs: now - 60_000,
      expiresAtMs: now + 3 * 24 * 60 * 60 * 1000,
    });
    const expiredCard = makeCardJson({
      fill: 0x40,
      deviceId: "8a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
      createdAtMs: now - 5 * 24 * 60 * 60 * 1000,
      expiresAtMs: now - 60_000,
    });

    const validPath = join(cardsDir, "alice-valid.json");
    const expiredPath = join(cardsDir, "bob-expired.json");
    writeFileSync(validPath, validCard.json, "utf8");
    writeFileSync(expiredPath, expiredCard.json, "utf8");

    const operator = await startConsole(
      ["--card", validPath, "--name", "AliceValid", "--card", expiredPath, "--name", "BobExpired"],
      "ECHOLET_TUI_REPEATABLE_CARD_KEY",
    );

    await operator.awaitFrame(UNAUDITED_NOTICE);
    const doctor = await operator.awaitReservedChild("doctor");
    operator.release(doctor, {
      stdout: JSON.stringify({
        ok: true,
        data: {
          profile_id: "00000000-0000-4000-8000-000000000001",
          identity_id: OWN_IDENTITY,
          device_id: OWN_DEVICE,
          contact_count: 0,
          contacts: [],
          storage: "encrypted",
          runtime: "node-reference",
        },
      }),
      exit: 0,
    });
    await operator.awaitFrame("doctor → ok (exit 0)");

    operator.press("2");
    await operator.awaitFrame("AliceValid");
    await operator.awaitFrame("BobExpired");

    const frame = lastFrame(operator.painted());
    expect(frame).toContain("○");
    expect(frame).toContain("✗");
    expect(operator.announcements.map((a) => a.command)).toEqual(["doctor"]);

    // Press i on the highlighted candidate (cursor 0: AliceValid).
    operator.reserveNextChild();
    operator.press("i");
    const imp = await operator.awaitReservedChild("contact import");
    expect(imp.argv).toContain("--from");
    expect(imp.argv).toContain(validPath);
    expect(imp.argv).not.toContain(expiredPath);

    operator.release(imp, {
      stderr: `${JSON.stringify(validCard.identifiers)}\nTrust these contact identifiers? [y/N] `,
      stdout: JSON.stringify({ ok: false, error: { code: "TRUST_DECLINED" } }),
      exit: 3,
      expectStdin: true,
    });
    await operator.awaitFrame("Trust these contact identifiers?");
    operator.press("n");
    await operator.awaitFrame("contact import → TRUST_DECLINED (exit 3)");

    await operator.quit();
    expect(operator.announcements.filter((a) => !a.held)).toEqual([]);
  }, CLI_TEST_TIMEOUT_MS);
});
