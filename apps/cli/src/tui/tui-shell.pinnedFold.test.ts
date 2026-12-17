import { describe, expect, it } from "vitest";
import { createInitialState, type ContactView, type OperatorState, type ProfileView } from "./state";
import { applyOutcome } from "./tui-shell";

const NOW = Date.UTC(2026, 8, 9, 12, 0, 0);
const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
const RLO = String.fromCharCode(0x202e);
const LS = String.fromCharCode(0x2028);

const PROFILE: ProfileView = {
  label: "alice",
  profileDir: "/tmp/echolet-pinned/alice",
  relayUrl: "http://127.0.0.1:18099",
  storeKeyEnv: "ECHOLET_PINNED_KEY",
  identityId: "hbRYeNqVnWC74METcY57eDEkV9qNQ6Qzuz6RpsIYQA",
  deviceId: "733d80b0-e7e2-5e6c-ba84-0bcd96a373ea",
  contactCount: 0,
  published: true,
};

const VALID_PINNED: ContactView = {
  identityId: "mL_Hg-NSPVUAvL8FnbFgw84kzb6KPNPQ-jYXJWU6XBI",
  deviceId: "9f0c4a11-2b3c-4d5e-8f60-71829a3b4c5d",
  devicePubkey: "npsPUBKEY_aW9mNX62tZs5M0oqAWtn05cWtn9gCw0gM",
  signalIdentityKey: "BQdNjP6tbN00N3eS6DNpmKpMDFDeDa4MFuUO1QWt8i",
};

function baseState(overrides: Partial<OperatorState> = {}): OperatorState {
  return {
    ...createInitialState({ profiles: [PROFILE] }),
    ...overrides,
  };
}

describe("U-6: applyOutcome doctor contacts fold", () => {
  it("folds data.contacts into pinnedContacts field by field through paintable()", () => {
    const next = applyOutcome(
      baseState(),
      { command: "doctor", profileDir: PROFILE.profileDir },
      {
        ok: true,
        code: "ok",
        exitCode: 0,
        data: {
          identity_id: PROFILE.identityId,
          device_id: PROFILE.deviceId,
          contact_count: 1,
          contacts: [
            {
              identity_id: `${ESC}[31m${VALID_PINNED.identityId}${BEL}`,
              device_id: `${RLO}${VALID_PINNED.deviceId}`,
              device_pubkey: `${VALID_PINNED.devicePubkey}${LS}`,
              signal_identity_key: `${ESC}[0m${VALID_PINNED.signalIdentityKey}`,
            },
          ],
        },
      },
      NOW,
    );

    expect(next.pinnedContacts).toEqual([
      {
        identityId: `[31m${VALID_PINNED.identityId}`,
        deviceId: VALID_PINNED.deviceId,
        devicePubkey: VALID_PINNED.devicePubkey,
        signalIdentityKey: `[0m${VALID_PINNED.signalIdentityKey}`,
      },
    ]);
    for (const contact of next.pinnedContacts ?? []) {
      const joined = `${contact.identityId}${contact.deviceId}${contact.devicePubkey}${contact.signalIdentityKey}`;
      expect(joined.includes(ESC)).toBe(false);
      expect(joined.includes(BEL)).toBe(false);
      expect(joined.includes(RLO)).toBe(false);
      expect(joined.includes(LS)).toBe(false);
    }
  });

  it("drops malformed entries cleanly without crashing", () => {
    const next = applyOutcome(
      baseState(),
      { command: "doctor", profileDir: PROFILE.profileDir },
      {
        ok: true,
        code: "ok",
        exitCode: 0,
        data: {
          identity_id: PROFILE.identityId,
          device_id: PROFILE.deviceId,
          contact_count: 7,
          contacts: [
            null,
            "not-an-object",
            [],
            { identity_id: "", device_id: "d", device_pubkey: "p", signal_identity_key: "s" },
            { identity_id: "only-id" },
            { identity_id: 123, device_id: "d", device_pubkey: "p", signal_identity_key: "s" },
            { identity_id: "id1", device_id: "d1", device_pubkey: "", signal_identity_key: "s1" },
            {
              identity_id: VALID_PINNED.identityId,
              device_id: VALID_PINNED.deviceId,
              device_pubkey: VALID_PINNED.devicePubkey,
              signal_identity_key: VALID_PINNED.signalIdentityKey,
            },
          ],
        },
      },
      NOW,
    );

    expect(next.pinnedContacts).toEqual([VALID_PINNED]);
  });

  it("treats data.contacts as authoritative independent of contact_count", () => {
    const mismatchHigh = applyOutcome(
      baseState(),
      { command: "doctor", profileDir: PROFILE.profileDir },
      {
        ok: true,
        code: "ok",
        exitCode: 0,
        data: {
          identity_id: PROFILE.identityId,
          device_id: PROFILE.deviceId,
          contact_count: 99,
          contacts: [
            {
              identity_id: VALID_PINNED.identityId,
              device_id: VALID_PINNED.deviceId,
              device_pubkey: VALID_PINNED.devicePubkey,
              signal_identity_key: VALID_PINNED.signalIdentityKey,
            },
          ],
        },
      },
      NOW,
    );
    expect(mismatchHigh.pinnedContacts).toEqual([VALID_PINNED]);

    const clearedByEmptyArray = applyOutcome(
      mismatchHigh,
      { command: "doctor", profileDir: PROFILE.profileDir },
      {
        ok: true,
        code: "ok",
        exitCode: 0,
        data: {
          identity_id: PROFILE.identityId,
          device_id: PROFILE.deviceId,
          contact_count: 5,
          contacts: [],
        },
      },
      NOW + 100,
    );
    expect(clearedByEmptyArray.pinnedContacts).toEqual([]);
  });

  it("leaves existing pinnedContacts untouched on init (without contacts array) and on failed doctor", () => {
    const seeded = baseState({ pinnedContacts: [VALID_PINNED] });

    const afterInit = applyOutcome(
      seeded,
      { command: "init", profileDir: PROFILE.profileDir, relayUrl: PROFILE.relayUrl, storeKeyEnv: PROFILE.storeKeyEnv },
      {
        ok: true,
        code: "ok",
        exitCode: 0,
        data: {
          identity_id: PROFILE.identityId,
          device_id: PROFILE.deviceId,
          contact_count: 1,
        },
      },
      NOW,
    );
    expect(afterInit.pinnedContacts).toEqual([VALID_PINNED]);

    const afterFailedDoctor = applyOutcome(
      seeded,
      { command: "doctor", profileDir: PROFILE.profileDir },
      { ok: false, code: "PERSISTENCE_FAILURE", exitCode: 5, data: null },
      NOW + 100,
    );
    expect(afterFailedDoctor.pinnedContacts).toEqual([VALID_PINNED]);
  });
});
