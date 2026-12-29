import type { CliOutcome } from "./cliBridge";

const REFRESH_MS = 6 * 60 * 60 * 1000;
// One publication costs twenty requests of the relay's per-address quota (120 a minute by
// default), shared with polling and sending, so a refused one must not be repeated quickly.
const RETRY_MS = 5 * 60_000;

// First-contact bundles are consumed one per new correspondent and expire after seven days.
// Republishing tops the pool up, so the station does it at start and periodically.
export class PrekeyMaintenance {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<CliOutcome> | undefined;

  constructor(private readonly options: {
    publish: () => Promise<CliOutcome>;
    report: (outcome: CliOutcome) => void;
  }) {}

  run(): Promise<CliOutcome> {
    this.running ??= this.publishOnce().finally(() => { this.running = undefined; });
    return this.running;
  }

  private async publishOnce(): Promise<CliOutcome> {
    clearTimeout(this.timer);
    const outcome = await this.options.publish();
    this.timer = setTimeout(() => void this.run(), outcome.ok ? REFRESH_MS : RETRY_MS);
    this.options.report(outcome);
    return outcome;
  }
}
