import * as L from "@signalapp/libsignal-client";
import { decodeBase64Url } from "@echolet/crypto-core";

export interface SafetyNumberParty {
  identity_id: string;
  device_id: string;
  device_pubkey: string;
  signal_identity_key: string;
}

// Signal's own iteration count and version for displayable fingerprints.
const ITERATIONS = 5200;
const VERSION = 2;

/** Sixty digits both sides compute identically; every identifier a contact pins is bound in. */
export function safetyNumber(local: SafetyNumberParty, remote: SafetyNumberParty): string {
  const identifier = (party: SafetyNumberParty) =>
    Uint8Array.from(Buffer.from(JSON.stringify([party.identity_id, party.device_id, party.device_pubkey]), "utf8"));
  const key = (party: SafetyNumberParty) => L.PublicKey.deserialize(Uint8Array.from(decodeBase64Url(party.signal_identity_key)));
  return L.Fingerprint.new(ITERATIONS, VERSION, identifier(local), key(local), identifier(remote), key(remote))
    .displayableFingerprint().toString();
}
