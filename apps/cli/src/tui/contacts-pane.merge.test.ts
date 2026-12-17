import { describe, expect, it } from "vitest";
import { buildContactsSnapshot, formatContactsLines } from "./contacts-pane";
import type { ContactCandidate, ContactView } from "./state";

const NOW = Date.UTC(2026, 8, 9, 12, 0, 0);

const PINNED_A: ContactView = {
  identityId: "mL_Hg-NSPVUAvL8FnbFgw84kzb6KPNPQ-jYXJWU6XBI",
  deviceId: "9f0c4a11-2b3c-4d5e-8f60-71829a3b4c5d",
  devicePubkey: "npsPUBKEY_aW9mNX62tZs5M0oqAWtn05cWtn9gCw0gM",
  signalIdentityKey: "BQdNjP6tbN00N3eS6DNpmKpMDFDeDa4MFuUO1QWt8i",
};

const PINNED_B: ContactView = {
  identityId: "N164884qQpTeQBT3RJMcv5B2mN4pR7sT1uW3xZ5aB6c",
  deviceId: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
  devicePubkey: "bobPUBKEY_bX9mNX62tZs5M0oqAWtn05cWtn9gCw0gN",
  signalIdentityKey: "CRdNjP6tbN00N3eS6DNpmKpMDFDeDa4MFuUO1QWt8j",
  displayName: "Pinned B",
};

const OBSERVED_C: ContactView = {
  identityId: "O999884qQpTeQBT3RJMcv5B2mN4pR7sT1uW3xZ5aB6d",
  deviceId: "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e",
  devicePubkey: "carolPUBKEY_cY0nOY73uAt6N1prBXuo16dXuo0hDx1hO",
  signalIdentityKey: "DSeOkQ7ucO11O4fT7EOqnLqNEGEfEb5NGvVP2RXu9k",
  displayName: "Carol (session)",
};

const CANDIDATE_MATCHING_PINNED_B: ContactCandidate = {
  path: "/tmp/cards/dup-b.json",
  name: "Candidate B Copy",
  readable: true,
  createdAtMs: NOW - 60_000,
  expiresAtMs: NOW + 86_400_000,
  identifiers: {
    identity_id: PINNED_B.identityId,
    device_id: PINNED_B.deviceId,
    device_pubkey: PINNED_B.devicePubkey,
    signal_identity_key: PINNED_B.signalIdentityKey,
  },
};

const CANDIDATE_D: ContactCandidate = {
  path: "/tmp/cards/dave.json",
  name: "Dave Card",
  readable: true,
  createdAtMs: NOW - 120_000,
  expiresAtMs: NOW + 172_800_000,
  identifiers: {
    identity_id: "t3Ge9wV0kQ2sT4uW6xZ8aB0cD2eF4gH6iJ8kL0mN2pQ",
    device_id: "3c4d5e6f-7a8b-4c9d-0e1f-2a3b4c5d6e7f",
    device_pubkey: "davePUBKEY_dZ1oPZ84vBu7O2qsCYvp27eYvp1iEy2iP",
    signal_identity_key: "ETfPlR8vdP22P5gU8FProMrOFHFgFc6OHwWQ3SYv0l",
  },
};

describe("U-1: contacts-pane three-provenance merge and sort order", () => {
  it("merges pinned and observed by identityId, with pinned winning mark and provenance while preserving observed displayName", () => {
    const observedDupA: ContactView = { ...PINNED_A, displayName: "Nadia (local)" };
    const snapshot = buildContactsSnapshot({
      profileLabel: "alice",
      pinned: [PINNED_A, PINNED_B],
      observed: [observedDupA],
      candidates: [],
      selected: 0,
      nowMs: NOW,
    });

    expect(snapshot.profileLabel).toBe("alice");
    expect(snapshot.pinnedCount).toBe(2);
    expect(snapshot.candidateCount).toBe(0);
    expect(snapshot.rows).toHaveLength(2);

    const rowA = snapshot.rows[0];
    expect(rowA?.mark).toBe("●");
    expect(rowA?.provenance).toBe("pinned");
    expect(rowA?.displayName).toBe("Nadia (local)");

    const rendered = formatContactsLines(snapshot, 120).join("\n");
    expect(rendered).toContain("Nadia (local)");
    expect(rendered).toContain("Pinned B");
  });

  it("never merges a candidate into pinned or observed even when identity_id matches", () => {
    const snapshot = buildContactsSnapshot({
      profileLabel: "alice",
      pinned: [PINNED_B],
      observed: [],
      candidates: [CANDIDATE_MATCHING_PINNED_B],
      selected: 0,
      nowMs: NOW,
    });

    expect(snapshot.pinnedCount).toBe(1);
    expect(snapshot.candidateCount).toBe(1);
    expect(snapshot.rows).toHaveLength(2);
    expect(snapshot.rows[0]?.provenance).toBe("pinned");
    expect(snapshot.rows[0]?.mark).toBe("●");
    expect(snapshot.rows[1]?.provenance).toBe("candidate");
    expect(snapshot.rows[1]?.mark).toBe("○");
  });

  it("orders pinned in doctor order, then remaining observed, then candidates in launch order", () => {
    const observedDupA: ContactView = { ...PINNED_A, displayName: "Nadia" };
    const snapshot = buildContactsSnapshot({
      profileLabel: "alice",
      pinned: [PINNED_B, PINNED_A],
      observed: [observedDupA, OBSERVED_C],
      candidates: [CANDIDATE_D, CANDIDATE_MATCHING_PINNED_B],
      selected: 0,
      nowMs: NOW,
    });

    expect(snapshot.rows).toHaveLength(5);
    expect(snapshot.rows.map((row) => row.provenance)).toEqual([
      "pinned",
      "pinned",
      "observed",
      "candidate",
      "candidate",
    ]);
    expect(snapshot.rows.map((row) => row.mark)).toEqual(["●", "●", "●", "○", "○"]);

    const rendered = formatContactsLines(snapshot, 120).join("\n");
    const positions = [
      rendered.indexOf("Pinned B"),
      rendered.indexOf("Nadia"),
      rendered.indexOf("Carol (session)"),
      rendered.indexOf("Dave Card"),
      rendered.indexOf("Candidate B Copy"),
    ];
    for (const pos of positions) expect(pos).toBeGreaterThan(-1);
    for (let index = 1; index < positions.length; index += 1) {
      expect(positions[index]!).toBeGreaterThan(positions[index - 1]!);
    }
  });
});
