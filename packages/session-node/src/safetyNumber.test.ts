import * as L from "@signalapp/libsignal-client";
import { encodeBase64Url } from "@echolet/crypto-core";
import { describe, expect, it } from "vitest";
import { safetyNumber } from "./safetyNumber";

const party = (name: string) => ({
  identity_id: `${name}-identity`,
  device_id: `${name}-device`,
  device_pubkey: `${name}-device-key`,
  signal_identity_key: encodeBase64Url(L.PrivateKey.generate().getPublicKey().serialize()),
});

describe("safety number", () => {
  it("is the same sixty digits on both sides", () => {
    const alice = party("alice"), bob = party("bob");
    expect(safetyNumber(alice, bob)).toMatch(/^\d{60}$/);
    expect(safetyNumber(alice, bob)).toBe(safetyNumber(bob, alice));
  });

  it("changes when any pinned identifier changes", () => {
    const alice = party("alice"), bob = party("bob");
    const genuine = safetyNumber(alice, bob);
    for (const field of ["identity_id", "device_id", "device_pubkey"] as const) {
      expect(safetyNumber(alice, { ...bob, [field]: "substituted" })).not.toBe(genuine);
    }
    expect(safetyNumber(alice, { ...bob, signal_identity_key: party("mallory").signal_identity_key })).not.toBe(genuine);
  });
});
