import { describe, expect, it } from "vitest";
import { renderFrame } from "./shell-chrome";
import {
  createInitialState,
  type ContactCandidate,
  type ContactView,
  type KeyEvent,
  type OperatorState,
  type PaneId,
  type ProfileView,
} from "./state";
import { applyOutcome, decodeKey, mapKey, reduce } from "./tui-shell";

const NOW = Date.UTC(2026, 8, 9, 12, 0, 0);
const key = (name: string): KeyEvent => ({ name, ctrl: false, sequence: name });
const ENTER = decodeKey("\r");

const PINNED_1: ContactView = {
  identityId: "mL_Hg-NSPVUAvL8FnbFgw84kzb6KPNPQ-jYXJWU6XBI",
  deviceId: "9f0c4a11-2b3c-4d5e-8f60-71829a3b4c5d",
  devicePubkey: "npsPUBKEY_aW9mNX62tZs5M0oqAWtn05cWtn9gCw0gM",
  signalIdentityKey: "BQdNjP6tbN00N3eS6DNpmKpMDFDeDa4MFuUO1QWt8i",
};

const PINNED_2: ContactView = {
  identityId: "N164884qQpTeQBT3RJMcv5B2mN4pR7sT1uW3xZ5aB6c",
  deviceId: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
  devicePubkey: "bobPUBKEY_bX9mNX62tZs5M0oqAWtn05cWtn9gCw0gN",
  signalIdentityKey: "CRdNjP6tbN00N3eS6DNpmKpMDFDeDa4MFuUO1QWt8j",
};

const CANDIDATE: ContactCandidate = {
  path: "/tmp/cards/charlie.json",
  name: "Charlie",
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

function profile(candidates: readonly ContactCandidate[] = [CANDIDATE]): ProfileView {
  return {
    label: "alice",
    profileDir: "/tmp/echolet-cursor/alice",
    relayUrl: "http://127.0.0.1:18099",
    storeKeyEnv: "ECHOLET_CURSOR_KEY",
    identityId: "hbRYeNqVnWC74METcY57eDEkV9qNQ6Qzuz6RpsIYQA",
    deviceId: "733d80b0-e7e2-5e6c-ba84-0bcd96a373ea",
    contactCount: 2,
    published: true,
    contactCandidates: candidates,
  };
}

function makeState(overrides: Partial<OperatorState> = {}): OperatorState {
  const base = createInitialState({ profiles: [profile()] });
  return {
    ...base,
    pane: "contacts" as PaneId,
    pinnedContacts: [PINNED_1, PINNED_2],
    // Duplicate of PINNED_1 in observed contacts: merged count must be 2 pinned + 1 candidate = 3.
    contacts: [{ ...PINNED_1, displayName: "Nadia" }],
    contactsCursor: 0,
    observedAtMs: NOW,
    ...overrides,
  };
}

describe("U-5: contacts-pane cursor, selection, import, and local naming", () => {
  it("binds j/k ONLY on pane: 'contacts', moves over merged rows, and returns a new state object on boundary clamp", () => {
    for (const otherPane of ["profiles", "history", "mailbox"] as const) {
      const other = makeState({ pane: otherPane as PaneId });
      expect(mapKey(key("j"), other)).toBeUndefined();
      expect(mapKey(key("k"), other)).toBeUndefined();
    }

    let state = makeState({ contactsCursor: 0 });

    // Lower boundary clamp: k at 0 returns a new state object with contactsCursor === 0.
    const kAtStart = mapKey(key("k"), state);
    expect(kAtStart).toEqual({ kind: "move-contacts-cursor", delta: -1 });
    const clampedLow = reduce(state, kAtStart!);
    expect(clampedLow.effects).toEqual([]);
    expect(clampedLow.state).not.toBe(state);
    expect(clampedLow.state.contactsCursor).toBe(0);

    // Move across 3 merged rows (0 -> 1 -> 2), NOT 4 unmerged rows.
    const j1 = mapKey(key("j"), state);
    expect(j1).toEqual({ kind: "move-contacts-cursor", delta: 1 });
    state = reduce(state, j1!).state;
    expect(state.contactsCursor).toBe(1);

    state = reduce(state, mapKey(key("j"), state)!).state;
    expect(state.contactsCursor).toBe(2);

    // Upper boundary clamp: j at 2 (mergedCount - 1) stays 2 and returns a new state object.
    const clampedHigh = reduce(state, mapKey(key("j"), state)!);
    expect(clampedHigh.effects).toEqual([]);
    expect(clampedHigh.state).not.toBe(state);
    expect(clampedHigh.state.contactsCursor).toBe(2);

    // Empty list clamp still returns a new state object at 0.
    const empty = makeState({ pinnedContacts: [], contacts: [], profiles: [profile([])], contactsCursor: 0 });
    const clampedEmpty = reduce(empty, mapKey(key("j"), empty)!);
    expect(clampedEmpty.state).not.toBe(empty);
    expect(clampedEmpty.state.contactsCursor).toBe(0);
  });

  it("Enter on a pinned row emits select-contact with pane: 'history' and switches pane and selectedContactId; Enter on a candidate returns undefined", () => {
    const onPinned = makeState({ contactsCursor: 1 });
    const intent = mapKey(ENTER, onPinned);
    expect(intent).toEqual({
      kind: "select-contact",
      identityId: PINNED_2.identityId,
      pane: "history",
    });

    const step = reduce(onPinned, intent!);
    expect(step.effects).toEqual([]);
    expect(step.state.pane).toBe("history");
    expect(step.state.selectedContactId).toBe(PINNED_2.identityId);

    const onCandidate = makeState({ contactsCursor: 2 });
    expect(mapKey(ENTER, onCandidate)).toBeUndefined();
  });

  it("i is bound ONLY on pane: 'contacts' with a candidate highlighted, gated by busy, and undefined on pinned row or other panes", () => {
    const onCandidate = makeState({ contactsCursor: 2, busy: false });
    expect(mapKey(key("i"), onCandidate)).toEqual({
      kind: "run",
      request: {
        command: "contact import",
        profileDir: "/tmp/echolet-cursor/alice",
        from: CANDIDATE.path,
      },
    });

    expect(mapKey(key("i"), makeState({ contactsCursor: 2, busy: true }))).toBeUndefined();
    expect(mapKey(key("i"), makeState({ contactsCursor: 0, busy: false }))).toBeUndefined();

    for (const otherPane of ["profiles", "history", "mailbox"] as const) {
      expect(mapKey(key("i"), makeState({ pane: otherPane as PaneId, contactsCursor: 2 }))).toBeUndefined();
    }
  });

  it("n opens contact-name on contacts pane when not busy and row highlighted, saves local name with no effects, and survives doctor re-fold", () => {
    expect(mapKey(key("n"), makeState({ pane: "profiles" as PaneId }))).toBeUndefined();
    expect(mapKey(key("n"), makeState({ busy: true }))).toBeUndefined();
    expect(
      mapKey(key("n"), makeState({ pinnedContacts: [], contacts: [], profiles: [profile([])] })),
    ).toBeUndefined();

    // Name a pinned row (index 1: PINNED_2).
    const onPinned = makeState({ contactsCursor: 1 });
    const openIntent = mapKey(key("n"), onPinned);
    expect(openIntent).toEqual({ kind: "input-open", field: "contact-name" });

    let state = reduce(onPinned, openIntent!).state;
    expect(state.input?.field).toBe("contact-name");
    state = reduce(state, { kind: "input-insert", text: "Bob Local" }).state;
    state = { ...state, input: { ...state.input!, renderedAt: NOW } };

    const submitted = reduce(state, { kind: "input-submit" });
    expect(submitted.effects).toEqual([]);
    expect(submitted.state.input).toBeUndefined();
    expect(renderFrame(submitted.state, { cols: 120, rows: 40 }).join("\n")).toContain("Bob Local");

    // Subsequent doctor re-fold must preserve local displayName for PINNED_2.
    const afterDoctor = applyOutcome(
      submitted.state,
      { command: "doctor", profileDir: "/tmp/echolet-cursor/alice" },
      {
        ok: true,
        code: "ok",
        exitCode: 0,
        data: {
          identity_id: profile().identityId,
          device_id: profile().deviceId,
          contact_count: 2,
          contacts: [
            {
              identity_id: PINNED_1.identityId,
              device_id: PINNED_1.deviceId,
              device_pubkey: PINNED_1.devicePubkey,
              signal_identity_key: PINNED_1.signalIdentityKey,
            },
            {
              identity_id: PINNED_2.identityId,
              device_id: PINNED_2.deviceId,
              device_pubkey: PINNED_2.devicePubkey,
              signal_identity_key: PINNED_2.signalIdentityKey,
            },
          ],
        },
      },
      NOW + 1_000,
    );
    expect(renderFrame(afterDoctor, { cols: 120, rows: 40 }).join("\n")).toContain("Bob Local");

    // Name a candidate row (index 2: CANDIDATE).
    const onCandidate = makeState({ contactsCursor: 2 });
    let candState = reduce(onCandidate, mapKey(key("n"), onCandidate)!).state;
    candState = reduce(candState, { kind: "input-insert", text: "Charlie Renamed" }).state;
    candState = { ...candState, input: { ...candState.input!, renderedAt: NOW } };
    const candSubmitted = reduce(candState, { kind: "input-submit" });
    expect(candSubmitted.effects).toEqual([]);
    expect(candSubmitted.state.input).toBeUndefined();
    expect(candSubmitted.state.profiles[0]?.contactCandidates?.[0]?.name).toBe("Charlie Renamed");
  });

  it("steps k from the clamped selectedIndex when contactsCursor exceeds a shrunken list", () => {
    // List has 3 merged rows (indices 0..2), so contactsCursor: 6 renders row 2 highlighted.
    // A single k press must step from row 2 to row 1, not stay stuck at row 2.
    const shrunken = makeState({ contactsCursor: 6 });
    const step = reduce(shrunken, mapKey(key("k"), shrunken)!);
    expect(step.state.contactsCursor).toBe(1);
  });
});
