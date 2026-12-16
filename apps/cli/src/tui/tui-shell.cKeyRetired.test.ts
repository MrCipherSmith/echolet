import { describe, expect, it } from "vitest";
import { MIN_VIEWPORT, renderFrame } from "./shell-chrome";
import {
  PANE_IDS,
  createInitialState,
  type ContactCandidate,
  type ContactView,
  type KeyEvent,
  type OperatorState,
  type PaneId,
  type ProfileView,
} from "./state";
import { mapKey } from "./tui-shell";

const NOW = Date.UTC(2026, 8, 9, 12, 0, 0);
const key = (name: string): KeyEvent => ({ name, ctrl: false, sequence: name });

const CONTACT: ContactView = {
  identityId: "mL_Hg-NSPVUAvL8FnbFgw84kzb6KPNPQ-jYXJWU6XBI",
  deviceId: "9f0c4a11-2b3c-4d5e-8f60-71829a3b4c5d",
  devicePubkey: "npsPUBKEY_aW9mNX62tZs5M0oqAWtn05cWtn9gCw0gM",
  signalIdentityKey: "BQdNjP6tbN00N3eS6DNpmKpMDFDeDa4MFuUO1QWt8i",
};

const CANDIDATE: ContactCandidate = {
  path: "/tmp/cards/bob.json",
  name: "Bob",
  readable: true,
  createdAtMs: NOW - 60_000,
  expiresAtMs: NOW + 86_400_000,
  identifiers: {
    identity_id: "t3Ge9wV0kQ2sT4uW6xZ8aB0cD2eF4gH6iJ8kL0mN2pQ",
    device_id: "3c4d5e6f-7a8b-4c9d-0e1f-2a3b4c5d6e7f",
    device_pubkey: "charliePUBKEY_dZ1oPZ84vBu7O2qsCYvp27eYvp1iEy",
    signal_identity_key: "ETfPlR8vdP22P5gU8FProMrOFHFgFc6OHwWQ3SYv0l",
  },
};

function richState(overrides: Partial<OperatorState> = {}): OperatorState {
  const profile: ProfileView = {
    label: "alice",
    profileDir: "/tmp/echolet-c-retired/alice",
    relayUrl: "http://127.0.0.1:18099",
    storeKeyEnv: "ECHOLET_C_RETIRED_KEY",
    identityId: "hbRYeNqVnWC74METcY57eDEkV9qNQ6Qzuz6RpsIYQA",
    deviceId: "733d80b0-e7e2-5e6c-ba84-0bcd96a373ea",
    contactCount: 1,
    published: true,
    contactCandidates: [CANDIDATE],
  };
  return {
    ...createInitialState({ profiles: [profile, { ...profile, label: "bob", profileDir: "/tmp/echolet-c-retired/bob" }] }),
    pinnedContacts: [CONTACT],
    contacts: [CONTACT],
    selectedContactId: CONTACT.identityId,
    observedAtMs: NOW,
    ...overrides,
  };
}

describe("U-7: c key retired, 4-pane Branch A ordinals, and scoped import", () => {
  it("defines PANE_IDS as the 4 Branch A panes", () => {
    expect(PANE_IDS).toEqual(["profiles", "contacts", "history", "mailbox"]);
  });

  it("maps c to undefined in every pane and state", () => {
    for (const pane of ["profiles", "contacts", "history", "mailbox"] as const) {
      for (const busy of [false, true]) {
        for (const help of [false, true]) {
          const state = richState({ pane: pane as PaneId, busy, help });
          expect(mapKey(key("c"), state)).toBeUndefined();
        }
      }
    }
  });

  it("footer never advertises [c] contact, advertises [1-4] pane instead of [1-5] pane, and does not advertise global [i] import", () => {
    for (const pane of ["profiles", "contacts", "history", "mailbox"] as const) {
      for (const viewport of [MIN_VIEWPORT, { cols: 200, rows: 40 }]) {
        const frame = renderFrame(richState({ pane: pane as PaneId, contactsCursor: 0 }), viewport);
        const footer = frame.at(-1) ?? "";
        expect(footer).not.toContain("[c] contact");
        expect(footer).not.toContain("[1-5] pane");
        expect(footer).toContain("[1-4] pane");
        // Global [i] import is gone: on profiles/history/mailbox (and on contacts when pinned row selected) it must not appear.
        expect(footer).not.toContain("[i] import");
      }
    }
  });

  it("help list omits c and lists 1-4, j, k, n, i", () => {
    for (const pane of ["profiles", "contacts", "history", "mailbox"] as const) {
      const helpText = renderFrame(richState({ pane: pane as PaneId, help: true }), { cols: 120, rows: 40 }).join("\n");
      expect(helpText).not.toMatch(/^\s+c\s+next contact/m);
      expect(helpText).not.toContain("1-5");
      expect(helpText).toContain("1-4");
    }

    const contactsHelp = renderFrame(
      richState({ pane: "contacts" as PaneId, contactsCursor: 1, help: true }),
      { cols: 120, rows: 40 },
    ).join("\n");
    expect(contactsHelp).toContain("1-4");
    expect(contactsHelp).toMatch(/^\s+j\b/m);
    expect(contactsHelp).toMatch(/^\s+k\b/m);
    expect(contactsHelp).toMatch(/^\s+n\b/m);
    expect(contactsHelp).toMatch(/^\s+i\b/m);
  });
});
