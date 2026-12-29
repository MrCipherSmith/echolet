import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ask, confirm } from "./prompts";
import { handleStationCommand, readStationProfileConfig } from "./station";

vi.mock("./prompts", () => ({ ask: vi.fn(), confirm: vi.fn(), closeReadline: vi.fn() }));

const temporaryPaths: string[] = [];

afterEach(() => {
  for (const path of temporaryPaths.splice(0)) rmSync(path, { recursive: true, force: true });
});

describe("station web launch profile config", () => {
  it("reads the relay origin and custom store-key environment from the selected profile", () => {
    const profileDir = mkdtempSync(join(tmpdir(), "echolet-station-profile-"));
    temporaryPaths.push(profileDir);
    writeFileSync(join(profileDir, "config.json"), JSON.stringify({
      profile_version: 1,
      profile_id: randomUUID(),
      relay_url: "https://relay.example",
      database_path: "client.sqlite",
      store_key_env: "ECHOLET_CUSTOM_PROFILE_KEY",
      request_timeout_ms: 4_000,
      poll_batch_size: 20,
    }));

    expect(readStationProfileConfig(profileDir)).toMatchObject({
      relay_url: "https://relay.example",
      store_key_env: "ECHOLET_CUSTOM_PROFILE_KEY",
    });
  });
});

describe("station setup never deletes what it was not told to", () => {
  let savedEnv: NodeJS.ProcessEnv;
  let keptFile: string;

  beforeEach(() => {
    savedEnv = { ...process.env };
    const home = mkdtempSync(join(tmpdir(), "echolet-station-setup-"));
    temporaryPaths.push(home);
    process.env.ECHOLET_HOME = home;
    keptFile = join(home, "profiles", "alice", "keep");
    mkdirSync(join(home, "profiles", "alice"), { recursive: true });
    writeFileSync(keptFile, "x");
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    process.env = savedEnv;
    process.exitCode = undefined;
    vi.restoreAllMocks();
  });

  it.each([".", "..", "../profiles", "alice/.."])("refuses the station name %j", async (name) => {
    vi.mocked(ask).mockResolvedValueOnce(name);
    await handleStationCommand(["setup"]);
    expect(existsSync(keptFile)).toBe(true);
    expect(process.exitCode).toBe(1);
  });

  it("asks before replacing any existing directory", async () => {
    vi.mocked(ask).mockResolvedValueOnce("alice");
    vi.mocked(confirm).mockResolvedValueOnce(false);
    await handleStationCommand(["setup"]);
    expect(existsSync(keptFile)).toBe(true);
  });

  it("keeps the old station when the relay address is unusable", async () => {
    vi.mocked(ask).mockResolvedValueOnce("alice").mockResolvedValueOnce("http://relay.example");
    vi.mocked(confirm).mockResolvedValueOnce(true);
    await handleStationCommand(["setup"]);
    expect(existsSync(keptFile)).toBe(true);
    expect(process.exitCode).toBe(1);
  });
});
