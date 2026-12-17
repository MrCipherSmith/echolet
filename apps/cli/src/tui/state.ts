/**
 * The operator TUI's state model (flow 002 T9).
 *
 * Every type here is data the surface may render. That is the whole of AC5's structural half:
 * **no field in this file can hold key material.** A profile carries the NAME of the environment
 * variable that holds its 32-byte store key (`storeKeyEnv`), never its value, so the key reaches
 * `dist/cli.js` the way the runbook already passes it — through the inherited environment, named
 * by `--store-key-env` — and the TUI never reads it, renders it, or writes it into an argv.
 *
 * See `.metaproject/flows/002-.../t9-operator-tui-design.md` §3.
 */

import { MAX_PLAINTEXT_BYTES } from "../limits";

/** Terminal dimensions the renderer is given. Never read from the environment inside a pure path. */
export interface Viewport {
  readonly cols: number;
  readonly rows: number;
}

/** One fully painted screen, as plain text. Styling is applied afterwards by `styleFrame`. */
export type Frame = readonly string[];

/** The pluggable inspector panes, mirroring the reference TUI's pane model. */
export const PANE_IDS = ["profiles", "contacts", "history", "mailbox"] as const;
export type PaneId = (typeof PANE_IDS)[number];

/** A raw-mode key, reduced to the three fields the input model reads. */
export interface KeyEvent {
  readonly name: string;
  readonly ctrl: boolean;
  readonly sequence: string;
}

/**
 * What the console has OBSERVED about whether this profile exists (t35 §2.1).
 *
 * `"unknown"` until something is observed — which is why the console asks `doctor` once at startup
 * rather than beginning with `"(run doctor)"` in place of an identity. `"absent"` is what an
 * `INVALID_CONFIGURATION` at exit 2 proves and all it proves; `"ready"` is what an `init` or a
 * `doctor` that returned an `identity_id` proves.
 */
export type ProfileState = "unknown" | "absent" | "ready";

/**
 * One registration step's outcome, derived from an observed CLI result and from nothing else.
 *
 * A failure keeps BOTH the CLI's own code and the exit code it came with, because
 * `INVALID_CONTACT_CARD` is returned at exit 2 for a file that would not parse and at exit 3 for a
 * card that parsed and failed validation — one code, two different things to do about it
 * (t35 §4.1). Flattening either half would make the console report a class the CLI did not return.
 */
export type StepOutcome = "pending" | "ok" | { readonly failed: string; readonly exitCode: number };

/** Step 0 plus the five child-spawning steps (t35 §2.1). */
export const SETUP_STEPS = 6;

/** A registration nothing has been observed about yet. */
export const PENDING_SETUP: readonly StepOutcome[] = ["pending", "pending", "pending", "pending", "pending", "pending"];

/**
 * One local profile as the operator sees it.
 *
 * `storeKeyEnv` is the environment variable NAME. There is deliberately no field for its value.
 */
export interface ProfileView {
  readonly label: string;
  readonly profileDir: string;
  readonly relayUrl: string;
  readonly storeKeyEnv: string;
  readonly identityId: string;
  readonly deviceId: string;
  /** `contact_count` as last reported by `doctor`; the authority on how many contacts are pinned. */
  readonly contactCount: number;
  readonly published: boolean;
  /**
   * What the console has observed about this profile's existence. Optional, and absent means the
   * profile predates the registration checklist: such a profile is never shown a checklist and
   * never folds a step outcome, so every surface built before this field still describes itself.
   */
  readonly state?: ProfileState;
  /**
   * Whether the 32-byte store key's variable is PRESENT in this console's environment.
   *
   * A BOOLEAN, and the only thing about the key that may exist in this process. It is decided once,
   * in the composition root, with `Object.hasOwn(process.env, storeKeyEnv)` — which cannot produce
   * the value — and never with `process.env[name] !== undefined`, which reads it into a comparison.
   * There is no field here, and no code path anywhere in `src/tui`, that could hold the value.
   */
  readonly storeKeyPresent?: boolean;
  /** One `StepOutcome` per registration step. Absent means "this profile has no checklist". */
  readonly setup?: readonly StepOutcome[];
  /**
   * Contact cards the operator named at launch (`--card` / `--name`), if any.
   *
   * Read-only public card metadata (never private keys or store key material); no trust exists
   * until `contact import` runs and the operator confirms the trust modal.
   */
  readonly contactCandidates?: readonly ContactCandidate[];
}

/**
 * A contact card candidate passed at launch via `--card` / `--name`.
 *
 * Holds only public card identifiers and timestamps (never private keys or store keys).
 */
export interface ContactCandidate {
  readonly path: string;
  readonly name?: string;
  readonly identifiers?: TrustIdentifiers;
  readonly createdAtMs?: number;
  readonly expiresAtMs?: number;
  readonly readable: boolean;
}

/**
 * A contact this session observed being imported through the trust modal. See the design note §6.
 *
 * An export creates no trust, so a card this session handed out never reaches this list.
 */
export interface ContactView {
  readonly identityId: string;
  readonly deviceId: string;
  readonly devicePubkey: string;
  readonly signalIdentityKey: string;
  readonly displayName?: string;
}

/**
 * The two mailbox counts, and the one rule that governs both.
 *
 * **A count is a figure some command result carried, verbatim, or it is the absence of one.** The
 * console holds no store key and cannot open `cli:outbox:*` itself (see the header of this file), so
 * the only honest source for either number is what a command reported. There is no third option: no
 * arithmetic, no accumulation across results, and no initial zero standing in for a report nobody
 * made.
 *
 * `null` is that absence, and it is spelled the way `lastPolledAtMs` below already spells "never
 * checked" — an operator standing up a profile needs to tell "nothing has said" from "it said zero",
 * and a zero that means both tells them neither.
 *
 * Which of the two is ever a number is decided by the frozen eight-command surface, not by taste:
 *
 * - `inboxReceived` is `poll`'s own `received` (`runtime/inbound.ts:27`) — the envelopes accepted
 *   and committed BY THAT POLL. It is that poll's figure and never a running total, because summing
 *   per-poll deltas produces a number that diverges from the store the first time a result does not
 *   arrive, and nothing ever brings it back.
 * - `outboxPending` is `null` after every command, because no command reports one. `doctor`'s
 *   `diagnostics()` returns `profile_id`, `identity_id`, `device_id`, `contact_count`, `contacts`,
 *   `storage` and `runtime` — and no outbox figure. A successful `send` is not evidence either: it
 *   writes its outbox record as `"delivered"` (`runtime/outbound.ts:289`) and returns
 *   `status: "delivered"` (`:46`), while "pending" is derived from the records still marked
 *   `"pending"` (`:294`) — so incrementing on success moves the figure the opposite way from the
 *   store. The field stays on this interface, and the pane keeps its row, so that the missing report
 *   is visible rather than quietly dropped.
 */
export interface MailboxView {
  readonly outboxPending: number | null;
  readonly inboxReceived: number | null;
  /** The relay's remaining-work signal from the last `poll`. */
  readonly more: boolean;
  readonly lastPolledAtMs: number | null;
}

/**
 * One permanently rejected envelope, carrying exactly what `poll` reports and nothing else.
 * Mirrors `runtime/inbound.ts` `RejectedEnvelope`: no ciphertext, no plaintext, no sender string.
 */
export interface RejectionView {
  readonly envelopeId: string;
  readonly code: string;
}

export interface HistoryEntryView {
  readonly sequence: number;
  readonly contactIdentityId: string;
  readonly messageId: string;
  readonly direction: "inbound" | "outbound";
  readonly plaintext: string;
  readonly createdAtMs: number;
}

export interface RelayHealthView {
  readonly relayUrl: string;
  readonly status: "healthy" | "unreachable" | "unknown";
  readonly uptimeMs: number | null;
  readonly checkedAtMs: number | null;
}

/** The four identifiers the specification requires a human to check before trust is recorded. */
export interface TrustIdentifiers {
  readonly identity_id?: string;
  readonly device_id?: string;
  readonly device_pubkey?: string;
  readonly signal_identity_key?: string;
}

/**
 * The confirmation surface for `contact import` — the only operation that creates Echolet trust.
 *
 * `renderedAt` is set by the shell once the modal has actually been painted. The reducer refuses a
 * confirmation while it is null, so trust cannot be recorded from a modal the operator never saw.
 */
export interface TrustModal {
  readonly kind: "trust";
  readonly cardPath: string;
  readonly profileLabel: string;
  readonly identifiers: TrustIdentifiers;
  readonly renderedAt: number | null;
}

export type Modal = TrustModal | undefined;

/**
 * The seven operands this console has to be able to accept from the keyboard (t35 §3.1).
 *
 * Every one of them is an operand the CLI already takes — a relay URL, a profile directory, the
 * NAME of the store-key variable, a path to write a card to, a path to import one from, a message
 * body, a local label for a contact. None of them is, or can become, key material: `store-key-env`
 * is a variable name for exactly the reason `ProfileView.storeKeyEnv` is one.
 */
export type InputField =
  | "relay-url"
  | "profile-dir"
  | "store-key-env"
  | "export-path"
  | "card-path"
  | "message"
  | "contact-name";

/**
 * The row the operator types into.
 *
 * It is a FIELD on the state and deliberately not a second `Modal`, for the reason recorded on
 * `help` below: composing a message is not a decision, and the trust gate must never have a second
 * door. `tui-shell.inputTrustExclusion.test.ts` holds that half — the two can never be open at
 * once, because `reduce` refuses to open this row while a modal is up or while a child is alive,
 * and a trust modal is only ever opened by the `contact import` handshake, which runs while one is.
 *
 * `buffer` never contains a control character: `reduce` filters at the boundary, so the "no ESC
 * byte in a frame" property belongs to the state rather than to the renderer's defensiveness
 * (AC7, and t35 §5 item 4).
 *
 * `renderedAt` is the trust modal's painted-at gate, reused rather than reinvented: the shell sets
 * it only after a frame that was not below `MIN_VIEWPORT` was written, and `reduce` refuses a
 * submit while it is null. Below the minimum the frame is the degraded one, which carries no input
 * row, so an operator there would be submitting a body they cannot see. Insertion is deliberately
 * NOT gated — a keystroke into an invisible buffer is recoverable; a send is not.
 */
export interface InputState {
  readonly field: InputField;
  readonly buffer: string;
  readonly renderedAt: number | null;
  /** Counted in UTF-8 BYTES, because that is the unit every bound this console must respect uses. */
  readonly maxBytes: number;
}

/** Paths and URLs (t35 §3.1). Long enough for any real path, short enough to bound a paste. */
const PATH_MAX_BYTES = 1024;
/** Names: `cardSchema`'s own `display_name` bound, and generous for a variable name. */
const NAME_MAX_BYTES = 128;

/**
 * What a field's buffer may not exceed, in UTF-8 bytes.
 *
 * The message bound is the CLI's own: a console that let the operator compose past it would spend
 * a keystroke, a child process and a prekey to earn `INVALID_MESSAGE` at exit 2. The others are
 * the design's stated numbers and are deliberately not measured — moving them costs one line here.
 */
export function inputMaxBytes(field: InputField): number {
  switch (field) {
    case "message":
      return MAX_PLAINTEXT_BYTES;
    case "contact-name":
    case "store-key-env":
      return NAME_MAX_BYTES;
    case "relay-url":
    case "profile-dir":
    case "export-path":
    case "card-path":
    default:
      return PATH_MAX_BYTES;
  }
}

/**
 * True when every registration step this profile has is done.
 *
 * Step 0 is decided by `storeKeyPresent` rather than by `setup[0]`, because presence is the only
 * authority on it: no child is spawned for step 0 and no outcome can be folded into it.
 */
export function setupIsComplete(profile: ProfileView): boolean {
  const setup = profile.setup;
  if (setup === undefined || profile.storeKeyPresent !== true) return false;
  for (let step = 1; step < SETUP_STEPS; step += 1) if (setup[step] !== "ok") return false;
  return true;
}

/**
 * True while the profiles pane shows the checklist instead of the ordinary detail rows.
 *
 * A profile that declares no `setup` is one built before registration existed — a scripted session,
 * or any of the surfaces flows 002 and 003 pinned — and it keeps the detail rows it has always had.
 */
export function profileIsInSetup(profile: ProfileView): boolean {
  return profile.setup !== undefined && !setupIsComplete(profile);
}

/**
 * The next step `Enter` would start, or `undefined` when there is none.
 *
 * Step 0 GATES step 1 rather than disabling it: with the store key absent this returns `undefined`,
 * so `Enter` builds nothing at all. A console that spawned `init` anyway would earn
 * `INVALID_CONFIGURATION` at exit 2 — one code for six causes — and teach the operator nothing.
 */
export function nextSetupStep(profile: ProfileView): number | undefined {
  const setup = profile.setup;
  if (setup === undefined || profile.storeKeyPresent !== true) return undefined;
  for (let step = 1; step < SETUP_STEPS; step += 1) if (setup[step] !== "ok") return step;
  return undefined;
}

export interface ActivityLine {
  readonly at: number;
  readonly text: string;
}

export interface OperatorState {
  readonly profiles: readonly ProfileView[];
  readonly activeProfile: number;
  readonly contacts: readonly ContactView[];
  /** `doctor`'s own `contacts` array, folded through `paintable()`. Authoritative. */
  readonly pinnedContacts?: readonly ContactView[];
  /** Cursor over the `contacts` pane's merged list. Clamped on move and at render. */
  readonly contactsCursor?: number;
  readonly selectedContactId: string | null;
  readonly mailbox: MailboxView;
  readonly rejections: readonly RejectionView[];
  readonly history: readonly HistoryEntryView[];
  readonly health: RelayHealthView;
  readonly pane: PaneId;
  readonly modal: Modal;
  readonly activity: readonly ActivityLine[];
  readonly busy: boolean;
  /**
   * True while the key list is open (`?`).
   *
   * Optional, and absent means closed, so a state constructed before this field existed still
   * describes a console with the help list shut. It is a boolean rather than a second `Modal`
   * because the key list is not a decision: it takes no exclusive control of the keyboard and the
   * trust gate must never have a second door.
   */
  readonly help?: boolean;
  /**
   * The compose row, while one is open.
   *
   * Optional, and absent means closed, so a state constructed before this field existed still
   * describes a console that is not composing. It takes exclusive control of the keyboard the way
   * the modal does — while it is defined, `q` is text and no command key spawns a child — but it is
   * not a modal: it decides nothing, and Ctrl-C still leaves.
   */
  readonly input?: InputState;
  /**
   * A clock reading folded into the state at startup and after every settled command (t35 §2.3).
   *
   * It exists so that a PURE reducer can build a timestamped default — step 3's export path — while
   * `renderFrame` and `reduce` still read no clock of their own. Optional, and absent reads as the
   * epoch: a state constructed before this field existed still produces a well-formed path.
   */
  readonly observedAtMs?: number;
}

/**
 * The session's starting state.
 *
 * Everything the surface will later show is empty, because the TUI has observed nothing yet: no
 * contact roster, no history, no rejections, and a relay whose health is `"unknown"` rather than
 * assumed. `unknown` is deliberately distinct from `"unreachable"`; an operator standing up a
 * remote relay needs to tell "never checked" from "refused the connection".
 *
 * The two mailbox counts start `null` for the same reason and not as a placeholder: before a command
 * has run, "0 pending" is a claim about an encrypted store this process has never opened.
 */
export function createInitialState(input: { readonly profiles: readonly ProfileView[] }): OperatorState {
  const profiles = [...input.profiles];
  const first = profiles[0];
  return {
    profiles,
    activeProfile: 0,
    contacts: [],
    pinnedContacts: [],
    contactsCursor: 0,
    selectedContactId: null,
    mailbox: { outboxPending: null, inboxReceived: null, more: false, lastPolledAtMs: null },
    rejections: [],
    history: [],
    health: { relayUrl: first?.relayUrl ?? "", status: "unknown", uptimeMs: null, checkedAtMs: null },
    pane: "profiles",
    modal: undefined,
    activity: [],
    busy: false,
  };
}
