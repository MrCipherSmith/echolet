import { describe, expect, it } from "vitest";
import { buildContactsSnapshot, formatContactsLines } from "./contacts-pane";
import type { ContactCandidate } from "./state";

const NOW = Date.UTC(2026, 8, 9, 12, 0, 0);

function candidate(overrides: Partial<ContactCandidate> = {}): ContactCandidate {
  return {
    path: "/tmp/cards/peer.json",
    name: "Peer",
    readable: true,
    createdAtMs: NOW - 86_400_000,
    expiresAtMs: NOW + 86_400_000,
    identifiers: {
      identity_id: "t3Ge9wV0kQ2sT4uW6xZ8aB0cD2eF4gH6iJ8kL0mN2pQ",
      device_id: "3c4d5e6f-7a8b-4c9d-0e1f-2a3b4c5d6e7f",
      device_pubkey: "davePUBKEY_dZ1oPZ84vBu7O2qsCYvp27eYvp1iEy2iP",
      signal_identity_key: "ETfPlR8vdP22P5gU8FProMrOFHFgFc6OHwWQ3SYv0l",
    },
    ...overrides,
  };
}

describe("U-2: contacts-pane candidate expiry and unreadable cards", () => {
  it("marks candidate expired (✗, expired: true) when expiresAtMs < nowMs and at expiresAtMs === nowMs", () => {
    const past = candidate({ path: "/tmp/cards/past.json", name: "Past", expiresAtMs: NOW - 1 });
    const exact = candidate({ path: "/tmp/cards/exact.json", name: "Exact", expiresAtMs: NOW });

    const snapshot = buildContactsSnapshot({
      profileLabel: "alice",
      pinned: [],
      observed: [],
      candidates: [past, exact],
      selected: 0,
      nowMs: NOW,
    });

    expect(snapshot.rows).toHaveLength(2);
    for (const row of snapshot.rows) {
      expect(row.mark).toBe("✗");
      expect(row.expired).toBe(true);
      expect(row.status).toContain("EXPIRED");
      expect(row.status).toContain("INVALID_CONTACT_CARD (exit 3)");
    }

    const rendered = formatContactsLines(snapshot, 140).join("\n");
    expect(rendered).toContain("✗");
    expect(rendered).toContain("EXPIRED");
    expect(rendered).toContain("INVALID_CONTACT_CARD (exit 3)");
  });

  it("marks candidate unexpired (○, expired: false) when nowMs < expiresAtMs", () => {
    const fresh = candidate({ expiresAtMs: NOW + 1 });
    const snapshot = buildContactsSnapshot({
      profileLabel: "alice",
      pinned: [],
      observed: [],
      candidates: [fresh],
      selected: 0,
      nowMs: NOW,
    });

    expect(snapshot.rows).toHaveLength(1);
    expect(snapshot.rows[0]?.mark).toBe("○");
    expect(snapshot.rows[0]?.expired).toBe(false);
    expect(snapshot.rows[0]?.status).not.toContain("EXPIRED");

    const rendered = formatContactsLines(snapshot, 120).join("\n");
    expect(rendered).toContain("○");
    expect(rendered).not.toContain("EXPIRED");
  });

  it("keeps unreadable candidate (readable: false) marked ? with status 'this file is not a contact card' named by path", () => {
    const badPath = "/tmp/cards/not-a-card.txt";
    const unreadable: ContactCandidate = {
      path: badPath,
      readable: false,
    };

    const snapshot = buildContactsSnapshot({
      profileLabel: "alice",
      pinned: [],
      observed: [],
      candidates: [unreadable],
      selected: 0,
      nowMs: NOW,
    });

    expect(snapshot.candidateCount).toBe(1);
    expect(snapshot.rows).toHaveLength(1);
    const row = snapshot.rows[0];
    expect(row?.mark).toBe("?");
    expect(row?.status).toContain("this file is not a contact card");

    const rendered = formatContactsLines(snapshot, 120).join("\n");
    expect(rendered).toContain("?");
    expect(rendered).toContain(badPath);
    expect(rendered).toContain("this file is not a contact card");
  });

  it("does not throw RangeError when a candidate carries an out-of-range finite timestamp", () => {
    const huge = candidate({ expiresAtMs: 1e20 });
    expect(() => {
      const snapshot = buildContactsSnapshot({
        profileLabel: "alice",
        pinned: [],
        observed: [],
        candidates: [huge],
        selected: 0,
        nowMs: NOW,
      });
      formatContactsLines(snapshot, 120);
    }).not.toThrow();
  });
});
