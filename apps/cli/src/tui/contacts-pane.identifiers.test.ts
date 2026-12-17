import { describe, expect, it } from "vitest";
import { buildContactsSnapshot, formatContactsLines } from "./contacts-pane";
import { TRUST_IDENTIFIER_FIELDS } from "./modal-host";
import type { ContactCandidate, ContactView } from "./state";

const NOW = Date.UTC(2026, 8, 9, 12, 0, 0);

const PINNED: ContactView = {
  identityId: "mL_Hg-NSPVUAvL8FnbFgw84kzb6KPNPQ-jYXJWU6XBI",
  deviceId: "9f0c4a11-2b3c-4d5e-8f60-71829a3b4c5d",
  devicePubkey: "npsPUBKEY_aW9mNX62tZs5M0oqAWtn05cWtn9gCw0gM",
  signalIdentityKey: "BQdNjP6tbN00N3eS6DNpmKpMDFDeDa4MFuUO1QWt8i",
  displayName: "Nadia",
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
    device_pubkey: "davePUBKEY_dZ1oPZ84vBu7O2qsCYvp27eYvp1iEy2iP",
    signal_identity_key: "ETfPlR8vdP22P5gU8FProMrOFHFgFc6OHwWQ3SYv0l",
  },
};

function expectFullIdentifierLines(lines: readonly string[], expected: Record<string, string>, width: number): void {
  for (const line of lines) {
    expect([...line].length).toBeLessThanOrEqual(width);
  }
  for (const field of TRUST_IDENTIFIER_FIELDS) {
    const value = expected[field]!;
    const matching = lines.filter((line) => line.trimStart().startsWith(`${field}:`));
    expect(matching, `expected one "${field}:" line at width ${String(width)}`).toHaveLength(1);
    expect(matching[0]).toContain(value);
    expect(matching[0]).not.toContain("…");
  }
}

describe("U-3: contacts-pane full out-of-band identifiers for selected row", () => {
  it("renders all 4 identifiers in full, one field: value per line, at widths 72, 80, and 120 for selected pinned row", () => {
    const snapshot = buildContactsSnapshot({
      profileLabel: "alice",
      pinned: [PINNED],
      observed: [],
      candidates: [CANDIDATE],
      selected: 0,
      nowMs: NOW,
    });

    for (const width of [72, 80, 120]) {
      const lines = formatContactsLines(snapshot, width);
      expectFullIdentifierLines(lines, {
        identity_id: PINNED.identityId,
        device_id: PINNED.deviceId,
        device_pubkey: PINNED.devicePubkey,
        signal_identity_key: PINNED.signalIdentityKey,
      }, width);
    }
  });

  it("renders all 4 identifiers in full, one field: value per line, at widths 72, 80, and 120 for selected candidate row", () => {
    const snapshot = buildContactsSnapshot({
      profileLabel: "alice",
      pinned: [PINNED],
      observed: [],
      candidates: [CANDIDATE],
      selected: 1,
      nowMs: NOW,
    });

    for (const width of [72, 80, 120]) {
      const lines = formatContactsLines(snapshot, width);
      expectFullIdentifierLines(lines, {
        identity_id: CANDIDATE.identifiers!.identity_id!,
        device_id: CANDIDATE.identifiers!.device_id!,
        device_pubkey: CANDIDATE.identifiers!.device_pubkey!,
        signal_identity_key: CANDIDATE.identifiers!.signal_identity_key!,
      }, width);
    }
  });

  it("omits the identifier detail block when the list is empty", () => {
    const snapshot = buildContactsSnapshot({
      profileLabel: "alice",
      pinned: [],
      observed: [],
      candidates: [],
      selected: 0,
      nowMs: NOW,
    });

    expect(snapshot.rows).toEqual([]);
    expect(snapshot.selectedRow).toBeUndefined();
    const lines = formatContactsLines(snapshot, 72);
    for (const field of TRUST_IDENTIFIER_FIELDS) {
      expect(lines.some((line) => line.includes(`${field}:`))).toBe(false);
    }
  });
});
