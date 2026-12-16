import { describe, expect, it } from "vitest";
import { buildContactsSnapshot, formatContactsLines } from "./contacts-pane";
import { TRUST_IDENTIFIER_FIELDS } from "./modal-host";
import { truncationMarker } from "./pane-fit";
import type { ContactCandidate, ContactView } from "./state";

const NOW = Date.UTC(2026, 8, 9, 12, 0, 0);
const MIN_BODY_ROWS = 11;
const MIN_WIDTH = 72;

function pinnedContact(index: number): ContactView {
  const tag = String(index).padStart(2, "0");
  return {
    identityId: `PIN-${tag}-NSPVUAvL8FnbFgw84kzb6KPNPQ-jYXJW-${tag}`,
    deviceId: `00000000-0000-4000-8000-0000000000${tag}`,
    devicePubkey: `pk-${tag}-aW9mNX62tZs5M0oqAWtn05cWtn9gCw0gM-${tag}`,
    signalIdentityKey: `sig-${tag}-tbN00N3eS6DNpmKpMDFDeDa4MFuUO1QWt-${tag}`,
    displayName: `Pinned-${tag}`,
  };
}

function cardCandidate(index: number): ContactCandidate {
  const tag = String(index).padStart(2, "0");
  return {
    path: `/tmp/cards/card-${tag}.json`,
    name: `Card-${tag}`,
    readable: true,
    createdAtMs: NOW - 60_000,
    expiresAtMs: NOW + 86_400_000,
    identifiers: {
      identity_id: `CRD-${tag}-NSPVUAvL8FnbFgw84kzb6KPNPQ-jYXJW-${tag}`,
      device_id: `11111111-0000-4000-8000-0000000000${tag}`,
      device_pubkey: `cpk-${tag}-W9mNX62tZs5M0oqAWtn05cWtn9gCw0gM-${tag}`,
      signal_identity_key: `csig-${tag}-bN00N3eS6DNpmKpMDFDeDa4MFuUO1QWt-${tag}`,
    },
  };
}

describe("U-4: contacts-pane overflow truncation and cursor window scrolling", () => {
  const pinned = Array.from({ length: 6 }, (_, i) => pinnedContact(i + 1));
  const candidates = Array.from({ length: 6 }, (_, i) => cardCandidate(i + 1));
  const allTags = [
    ...pinned.map((c) => c.displayName!),
    ...candidates.map((c) => c.name!),
  ];

  it("keeps head (pinned) and declares exact hidden count in truncationMarker when cursor is 0", () => {
    const snapshot = buildContactsSnapshot({
      profileLabel: "alice",
      pinned,
      observed: [],
      candidates,
      selected: 0,
      nowMs: NOW,
    });

    const lines = formatContactsLines(snapshot, MIN_WIDTH, MIN_BODY_ROWS);
    expect(lines.length).toBeLessThanOrEqual(MIN_BODY_ROWS);
    for (const line of lines) expect([...line].length).toBeLessThanOrEqual(MIN_WIDTH);

    const listRegion = lines.filter((line) => allTags.some((tag) => line.includes(tag)));
    expect(listRegion.length).toBeGreaterThan(0);
    expect(listRegion.length).toBeLessThan(allTags.length);
    expect(listRegion[0]).toContain("Pinned-01");

    const hidden = allTags.length - listRegion.length;
    expect(lines.join("\n")).toContain(truncationMarker(hidden));

    const first = pinned[0]!;
    const text = lines.join("\n");
    expect(text).toContain(first.identityId);
    expect(text).toContain(first.deviceId);
    expect(text).toContain(first.devicePubkey);
    expect(text).toContain(first.signalIdentityKey);
  });

  it("scrolls the visible window when selected moves past the visible window so both selected row and all 4 full identifiers remain visible", () => {
    for (const selected of [7, 11]) {
      const snapshot = buildContactsSnapshot({
        profileLabel: "alice",
        pinned,
        observed: [],
        candidates,
        selected,
        nowMs: NOW,
      });

      const lines = formatContactsLines(snapshot, MIN_WIDTH, MIN_BODY_ROWS);
      expect(lines.length).toBeLessThanOrEqual(MIN_BODY_ROWS);
      for (const line of lines) expect([...line].length).toBeLessThanOrEqual(MIN_WIDTH);

      const expectedTag = allTags[selected]!;
      const expectedCandidate = candidates[selected - pinned.length]!;
      const listRegion = lines.filter((line) => allTags.some((tag) => line.includes(tag)));
      expect(listRegion.some((line) => line.includes(expectedTag))).toBe(true);

      const hidden = allTags.length - listRegion.length;
      expect(lines.join("\n")).toContain(truncationMarker(hidden));

      for (const field of TRUST_IDENTIFIER_FIELDS) {
        const value = expectedCandidate.identifiers![field]!;
        const detailLine = lines.find((line) => line.trimStart().startsWith(`${field}:`));
        expect(detailLine).toBeDefined();
        expect(detailLine).toContain(value);
      }
    }
  });
});
