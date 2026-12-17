import { TRUST_IDENTIFIER_FIELDS } from "./modal-host";
import { fitPane, truncationMarker } from "./pane-fit";
import type { ContactCandidate, ContactView } from "./state";
import { clipLine, codePoints, formatInstant, labelled, padOrClip } from "./text";

/**
 * The contacts pane (Branch A, ordinal 2): three-provenance address book with full out-of-band
 * identifiers for the highlighted row.
 *
 * Pure and deterministic: takes `nowMs` from state (`observedAtMs`) and never reads a clock or
 * the environment.
 */

export type ContactsProvenance = "pinned" | "observed" | "candidate";
export type ContactsMark = "●" | "○" | "✗" | "?";

export interface ContactsRow {
  readonly provenance: ContactsProvenance;
  readonly mark: ContactsMark;
  readonly expired: boolean;
  readonly status: string;
  readonly label: string;
  readonly displayName?: string;
  readonly identityId: string;
  readonly deviceId: string;
  readonly devicePubkey: string;
  readonly signalIdentityKey: string;
  readonly hasIdentifiers: boolean;
  readonly candidate?: ContactCandidate;
}

export interface ContactsSnapshot {
  readonly profileLabel: string;
  readonly pinnedCount: number;
  readonly candidateCount: number;
  readonly rows: readonly ContactsRow[];
  readonly selectedIndex: number;
  readonly selectedRow: ContactsRow | undefined;
  readonly busy: boolean;
  readonly interactive: boolean;
}

export interface BuildContactsSnapshotInput {
  readonly profileLabel?: string;
  readonly pinned?: readonly ContactView[];
  readonly observed?: readonly ContactView[];
  readonly candidates?: readonly ContactCandidate[];
  readonly selected?: number;
  readonly nowMs?: number;
  readonly busy?: boolean;
  readonly interactive?: boolean;
}

function hasCompleteIdentifiers(
  ids: ContactCandidate["identifiers"],
): ids is {
  readonly identity_id: string;
  readonly device_id: string;
  readonly device_pubkey: string;
  readonly signal_identity_key: string;
} {
  return (
    ids !== undefined &&
    typeof ids.identity_id === "string" &&
    ids.identity_id.length > 0 &&
    typeof ids.device_id === "string" &&
    ids.device_id.length > 0 &&
    typeof ids.device_pubkey === "string" &&
    ids.device_pubkey.length > 0 &&
    typeof ids.signal_identity_key === "string" &&
    ids.signal_identity_key.length > 0
  );
}

/**
 * Merges `pinned` (from `doctor`) and `observed` (from this session's imports) by `identityId`,
 * keeping `candidates` (from launch `--card`) separate in launch order below them.
 */
export function buildContactsSnapshot(input: BuildContactsSnapshotInput): ContactsSnapshot {
  const pinned = input.pinned ?? [];
  const observed = input.observed ?? [];
  const candidates = input.candidates ?? [];
  const nowMs = input.nowMs ?? 0;

  const observedById = new Map<string, ContactView>();
  for (const contact of observed) {
    if (!observedById.has(contact.identityId)) {
      observedById.set(contact.identityId, contact);
    }
  }

  const rows: ContactsRow[] = [];
  const seenIds = new Set<string>();

  for (const contact of pinned) {
    if (seenIds.has(contact.identityId)) continue;
    seenIds.add(contact.identityId);
    const obs = observedById.get(contact.identityId);
    const displayName = contact.displayName ?? obs?.displayName;
    rows.push({
      provenance: "pinned",
      mark: "●",
      expired: false,
      status: "pinned",
      label: displayName ?? "(unnamed)",
      displayName,
      identityId: contact.identityId,
      deviceId: contact.deviceId,
      devicePubkey: contact.devicePubkey,
      signalIdentityKey: contact.signalIdentityKey,
      hasIdentifiers: true,
    });
  }

  for (const contact of observed) {
    if (seenIds.has(contact.identityId)) continue;
    seenIds.add(contact.identityId);
    rows.push({
      provenance: "observed",
      mark: "●",
      expired: false,
      status: "observed (this session)",
      label: contact.displayName ?? "(unnamed)",
      displayName: contact.displayName,
      identityId: contact.identityId,
      deviceId: contact.deviceId,
      devicePubkey: contact.devicePubkey,
      signalIdentityKey: contact.signalIdentityKey,
      hasIdentifiers: true,
    });
  }

  const pinnedCount = rows.length;

  for (const candidate of candidates) {
    if (!candidate.readable || !hasCompleteIdentifiers(candidate.identifiers)) {
      rows.push({
        provenance: "candidate",
        mark: "?",
        expired: false,
        status: "this file is not a contact card",
        label: candidate.name ?? candidate.path,
        displayName: candidate.name,
        identityId: "",
        deviceId: "",
        devicePubkey: "",
        signalIdentityKey: "",
        hasIdentifiers: false,
        candidate,
      });
      continue;
    }

    const ids = candidate.identifiers;
    const expired = candidate.expiresAtMs !== undefined && candidate.expiresAtMs <= nowMs;
    const mark: ContactsMark = expired ? "✗" : "○";
    const status = expired
      ? `EXPIRED (${formatInstant(candidate.expiresAtMs ?? null)}) INVALID_CONTACT_CARD (exit 3)`
      : candidate.expiresAtMs !== undefined
        ? `card, expires ${formatInstant(candidate.expiresAtMs)}`
        : "card";

    rows.push({
      provenance: "candidate",
      mark,
      expired,
      status,
      label: candidate.name ?? candidate.path,
      displayName: candidate.name,
      identityId: ids.identity_id,
      deviceId: ids.device_id,
      devicePubkey: ids.device_pubkey,
      signalIdentityKey: ids.signal_identity_key,
      hasIdentifiers: true,
      candidate,
    });
  }

  const rawSelected = input.selected ?? 0;
  const selectedIndex = rows.length === 0 ? 0 : Math.max(0, Math.min(Math.floor(rawSelected), rows.length - 1));

  return {
    profileLabel: input.profileLabel ?? "",
    pinnedCount,
    candidateCount: candidates.length,
    rows,
    selectedIndex,
    selectedRow: rows[selectedIndex],
    busy: input.busy === true,
    interactive: input.interactive !== false,
  };
}

function formatRowLine(row: ContactsRow, selected: boolean): string {
  const cursor = selected ? ">" : " ";
  if (!row.hasIdentifiers) {
    return `${cursor} ${row.mark} ${row.label}  ${row.status}`;
  }
  const labelCol = codePoints(row.label).length >= 16 ? row.label : padOrClip(row.label, 16);
  return `${cursor} ${row.mark} ${labelCol}  ${row.identityId}  ${row.status}`;
}

function actionRow(row: ContactsRow, busy: boolean): string {
  if (row.provenance === "candidate") {
    return busy ? "[j] next  [k] prev" : "[j] next  [k] prev  [i] import  [n] name";
  }
  return busy
    ? "[j] next  [k] prev  [enter] open history"
    : "[j] next  [k] prev  [enter] open history  [n] name";
}

function identifierValue(row: ContactsRow, field: (typeof TRUST_IDENTIFIER_FIELDS)[number]): string {
  switch (field) {
    case "identity_id":
      return row.identityId;
    case "device_id":
      return row.deviceId;
    case "device_pubkey":
      return row.devicePubkey;
    case "signal_identity_key":
      return row.signalIdentityKey;
  }
}

function buildTail(row: ContactsRow | undefined, busy: boolean, interactive: boolean): string[] {
  if (row === undefined) return [];
  // Do NOT echo `row.label` in this header so list-row matching never double-counts the selected item.
  const lines = [`selected: ${row.mark} ${row.status}`];
  if (row.hasIdentifiers) {
    for (const field of TRUST_IDENTIFIER_FIELDS) {
      lines.push(labelled(`  ${field}:`, identifierValue(row, field), 24));
    }
  }
  if (interactive) lines.push(actionRow(row, busy));
  return lines;
}

/**
 * Formats the contacts pane within `width` columns and at most `limit` body rows.
 *
 * Keeps the selected row visible inside the scrollable list window and always renders all four
 * full out-of-band identifiers for the selected row at any supported viewport.
 */
export function formatContactsLines(
  snapshot: ContactsSnapshot,
  width: number,
  limit = Number.POSITIVE_INFINITY,
): string[] {
  const who = snapshot.profileLabel === "" ? "" : ` for ${snapshot.profileLabel}`;
  const head = [`contacts${who}  ${String(snapshot.pinnedCount)} pinned · ${String(snapshot.candidateCount)} candidate`];

  if (snapshot.rows.length === 0) {
    return fitPane(
      { head, rows: ["  no contacts or cards — pass --card <path> at launch to add a candidate"], keep: "head" },
      limit,
      width,
    );
  }

  const allRowLines = snapshot.rows.map((row, index) => formatRowLine(row, index === snapshot.selectedIndex));
  const tail = buildTail(snapshot.selectedRow, snapshot.busy, snapshot.interactive);

  if (!Number.isFinite(limit) || head.length + allRowLines.length + tail.length <= Math.floor(limit)) {
    return fitPane({ head, rows: allRowLines, tail, keep: "head" }, limit, width);
  }

  const cap = Math.max(0, Math.floor(limit));
  const fixedWithMarker = head.length + 1 + tail.length;
  const windowSize = cap - fixedWithMarker;
  if (windowSize <= 0) {
    // Extremely cramped budget: fall back to fitPane keeping the selected row and identifiers.
    const selectedLine = allRowLines[snapshot.selectedIndex] ?? "";
    return fitPane({ head: [], rows: [selectedLine], tail, keep: "tail" }, limit, width);
  }

  const start = Math.min(
    allRowLines.length - windowSize,
    Math.max(0, snapshot.selectedIndex - windowSize + 1),
  );
  const visible = allRowLines.slice(start, start + windowSize);
  const hidden = allRowLines.length - visible.length;

  return [
    ...head,
    ...visible,
    truncationMarker(hidden),
    ...tail,
  ].slice(0, cap).map((line) => clipLine(line, width));
}
