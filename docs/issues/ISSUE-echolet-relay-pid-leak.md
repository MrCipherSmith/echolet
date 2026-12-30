# Relay PID leak: the health probe exhausted the container's process limit

- **Found:** 2026-09-20 on `host-a`, container `echolet-relay`, image `echolet-relay:20260907-a2f07bb`. `host-b` was leaking at the same rate.
- **Severity:** high. The host degraded and the container was marked `unhealthy`.
- **Service impact:** none visible. `/health` kept answering 200 throughout.
- **Status:** fixed and deployed on both hosts on 2026-09-20.

This is a condensed version of the original report, with host addresses removed.

## Symptom

`host-a` held 9243 `ssl_client` zombies, 98% of its process table. The container
had reached its limit (`pids.current` 9254 of `pids.max` 9255), so the probe
could no longer start: `/bin/sh: can't fork: Resource temporarily unavailable`,
with a failing streak of 26422.

## Cause

1. The image's `HEALTHCHECK` ran BusyBox `wget` against an `https://` URL every
   30 seconds.
2. BusyBox implements TLS by forking a separate `ssl_client` process.
3. PID 1 in the container is the relay itself, with no docker-init. When `wget`
   exits, `ssl_client` is reparented to the relay, and a Go runtime does not reap
   another process's orphans.

The result is one permanent zombie per probe, 2880 a day. The timings agree: the
zombies accumulated over 3.2 days, which predicts about 9216, and the failing
streak covers the 9.2 days after the limit was reached.

## Fix

- `relay -healthcheck` probes the relay's own listener from the same binary. It
  starts no child process, so there is nothing to reap.
- `pids_limit` / `--pids-limit` of 128 is set in both supported deployment paths.
  It is a backstop that contains a future leak, not a remedy for this one.

`init: true` would also have reaped the zombies, but it treats the symptom.

## Checking a host

```bash
# zombies on the host: expect 0
ps -eo stat,comm --no-headers | awk '$1 ~ /^Z/' | wc -l
# tasks in the container: expect about ten
docker stats --no-stream --format '{{.Name}} {{.PIDs}}' echolet-relay
# probe state: expect "healthy 0"
docker inspect echolet-relay --format '{{.State.Health.Status}} {{.State.Health.FailingStreak}}'
```
