import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getProfileDir, getStoreKeyPath, setActiveProfile } from "../runtime/globalPaths";
import { openProfile } from "../runtime/profile";
import { handleContactCommand } from "./contact";
import { confirm } from "./prompts";

vi.mock("./prompts", () => ({ confirm: vi.fn(), closeReadline: vi.fn() }));

let home: string;
let savedEnv: NodeJS.ProcessEnv;
let printed: string[];

async function createStation(name: string) {
  const profileDir = getProfileDir(name);
  mkdirSync(profileDir, { recursive: true });
  const key = randomBytes(32).toString("base64url");
  writeFileSync(getStoreKeyPath(name), key);
  const profile = await openProfile({
    profileDir,
    initialize: true,
    environment: { ECHOLET_STORE_KEY: key },
    config: {
      profile_version: 1, profile_id: randomUUID(), relay_url: "https://relay.example", database_path: "client.sqlite",
      store_key_env: "ECHOLET_STORE_KEY", request_timeout_ms: 1_000, poll_batch_size: 20,
    },
  });
  const card = await profile.exportContact();
  await profile.close();
  const cardPath = join(home, `${name}.json`);
  writeFileSync(cardPath, JSON.stringify(card));
  return { cardPath, id: card.signal_bundle.device_record.identity_id };
}

async function run(station: string, ...args: string[]): Promise<string> {
  setActiveProfile(station);
  printed = [];
  await handleContactCommand(args);
  return printed.join("\n");
}
const digits = (text: string) => (text.match(/\b\d{5}\b/g) ?? []).join("");

beforeEach(() => {
  savedEnv = { ...process.env };
  home = mkdtempSync(join(tmpdir(), "echolet-contact-"));
  process.env.ECHOLET_HOME = home;
  printed = [];
  vi.spyOn(console, "log").mockImplementation((line: string) => { printed.push(String(line)); });
  vi.spyOn(console, "error").mockImplementation((line: string) => { printed.push(String(line)); });
});
afterEach(() => {
  process.env = savedEnv;
  process.exitCode = undefined;
  vi.restoreAllMocks();
  rmSync(home, { recursive: true, force: true });
});

it("pins a contact only after the operator agrees, and lists it", async () => {
  const bob = await createStation("bob");
  await createStation("alice");

  vi.mocked(confirm).mockResolvedValue(false);
  await run("alice", "add", bob.cardPath);
  expect(await run("alice", "list")).not.toContain(bob.id);

  vi.mocked(confirm).mockResolvedValue(true);
  expect(await run("alice", "add", bob.cardPath)).not.toMatch(/верифицирован/i);
  expect(await run("alice", "list")).toContain(bob.id);
});

it("verifies the pinned contact with the same sixty digits on both sides", async () => {
  const alice = await createStation("alice"), bob = await createStation("bob");
  vi.mocked(confirm).mockResolvedValue(true);
  await run("alice", "add", bob.cardPath);
  await run("bob", "add", alice.cardPath);

  const seenByAlice = digits(await run("alice", "verify", bob.id));
  expect(seenByAlice).toHaveLength(60);
  expect(digits(await run("bob", "verify", alice.id))).toBe(seenByAlice);
});

it("refuses to verify something that is not a pinned contact", async () => {
  await createStation("alice");
  expect(digits(await run("alice", "verify", "made-up-id"))).toBe("");
  expect(process.exitCode).toBe(1);
});
