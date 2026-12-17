import { describe, expect, it } from "vitest";
import { MIN_VIEWPORT, UNAUDITED_NOTICE, renderFrame } from "./shell-chrome";
import { PANE_IDS, createInitialState, type OperatorState, type PaneId } from "./state";

const ESC = String.fromCharCode(27);

function stateWith(label: string, pane: PaneId): OperatorState {
  const initial = createInitialState({
    profiles: [
      {
        label,
        profileDir: "/tmp/echolet-header/profile",
        relayUrl: "http://127.0.0.1:18099",
        storeKeyEnv: "ECHOLET_HEADER_KEY",
        identityId: "hbRYeNqVnWC74METcY57eDEkV9qNQ6Qzuz6RpsIYQA",
        deviceId: "733d80b0-e7e2-5e6c-ba84-0bcd96a373ea",
        contactCount: 0,
        published: true,
      },
    ],
  });
  return { ...initial, pane };
}

describe("U-8: shell-chrome header fits MIN_VIEWPORT (72x16) across all PANE_IDS", () => {
  const labels = ["", "alice", "bob-tailscale-01", "a".repeat(60)];

  it("never clips off the active [N pane] tab and keeps frames 16x72, escape-free, with UNAUDITED_NOTICE on row 0", () => {
    for (const label of labels) {
      for (const [index, pane] of PANE_IDS.entries()) {
        const frame = renderFrame(stateWith(label, pane), MIN_VIEWPORT);

        expect(frame).toHaveLength(MIN_VIEWPORT.rows);
        for (const line of frame) {
          expect([...line]).toHaveLength(MIN_VIEWPORT.cols);
          expect(line.includes(ESC)).toBe(false);
        }

        expect(frame[0]?.startsWith(UNAUDITED_NOTICE)).toBe(true);

        const activeTab = `[${String(index + 1)} ${pane}]`;
        expect(
          frame[1],
          `header clipped active tab ${activeTab} for label=${JSON.stringify(label)}`,
        ).toContain(activeTab);
      }
    }
  });
});
