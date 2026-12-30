// Package healthcheck is the relay probing its own listener: one process, no
// children, no shell.
//
// It exists because of a defect, and the defect is the whole reason the probe
// lives in the binary rather than in the image's shell. The container
// HEALTHCHECK used to be a BusyBox `wget` over HTTPS, and BusyBox implements TLS
// by forking a separate `ssl_client` binary - that is how BusyBox is built, not
// an option that can be turned off. The relay is PID 1 in that container and
// docker-init is not attached, so each `ssl_client` was reparented on exit to a
// Go runtime that never reaps another process's children. One unreapable zombie
// every thirty seconds filled the cgroup's PID budget in a little over three
// days, after which the container could no longer fork the probe at all - while
// the endpoint being probed answered 200 throughout.
// See docs/issues/ISSUE-echolet-relay-pid-leak.md.
//
// The fix is structural rather than a smaller wget: a probe that IS the relay
// binary forks nothing, so there is no child to orphan and nothing to reap. Any
// future probe must keep that property; a probe that shells out reintroduces the
// defect whatever it shells out to.
package healthcheck

import (
	"context"
	"crypto/tls"
	"fmt"
	"io"
	"net"
	"net/http"
	"time"

	"echolet/apps/relay/internal/config"
)

// Timeout bounds one probe. It matches the `--timeout=5s` the image's HEALTHCHECK
// declares, so the probe gives up on its own terms rather than being killed
// mid-request by Docker and leaving the reason unrecorded.
const Timeout = 5 * time.Second

// Path is the endpoint the probe asks. It is the same route the router serves to
// everyone else; the probe gets no privileged shortcut, because a health signal
// that does not traverse the real listener is not evidence the listener works.
const Path = "/health"

// maxDrainBytes caps what the probe reads from a body it does not care about.
// The body is drained rather than abandoned so the connection closes cleanly,
// and bounded so a misbehaving handler cannot make the probe the slow part.
const maxDrainBytes = 4 << 10

// URL derives what the probe dials from the same configuration the relay serves
// with, so the two can never disagree about scheme or port.
//
// The host is always loopback and never cfg.HTTPAddr's host half. In the
// container that half is 0.0.0.0, which is a bind address and not a dialable
// destination; and the probe runs inside the container by definition, so
// loopback is both correct and the only address that needs no knowledge of the
// host's tailnet address.
func URL(cfg config.Config) (string, error) {
	_, port, err := net.SplitHostPort(cfg.HTTPAddr)
	if err != nil {
		return "", fmt.Errorf("ECHOLET_HTTP_ADDR %q is not a host:port address: %w", cfg.HTTPAddr, err)
	}
	if port == "" {
		return "", fmt.Errorf("ECHOLET_HTTP_ADDR %q names no port, so the probe has nothing to dial", cfg.HTTPAddr)
	}

	// One scheme at a time, decided by the certificate pair - exactly as
	// server.New decides it. The old shell probe tried HTTPS and then fell back
	// to plain HTTP, and that fallback was dead code on every deployed relay:
	// the relay serves one scheme and refuses to start with the pair half
	// configured, so the second attempt could only ever fail. Asking the
	// configuration removes the guess instead of ordering it.
	scheme := "http"
	if cfg.TLSEnabled() {
		scheme = "https"
	}

	return fmt.Sprintf("%s://%s%s", scheme, net.JoinHostPort("127.0.0.1", port), Path), nil
}

// Probe performs one request and reports whether the relay answered 200. A nil
// error is the only success; every other outcome - an unresolvable address, a
// refused connection, a timeout, any non-200 status - is returned as an error
// describing what was dialed and what came back, because Docker records the
// probe's output and that record is the only thing an operator has later.
func Probe(ctx context.Context, cfg config.Config) error {
	url, err := URL(cfg)
	if err != nil {
		return err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return fmt.Errorf("build probe request for %s: %w", url, err)
	}

	resp, err := newClient(cfg).Do(req)
	if err != nil {
		return fmt.Errorf("GET %s: %w", url, err)
	}
	defer func() { _ = resp.Body.Close() }()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, maxDrainBytes))

	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("GET %s answered %q, want %d", url, resp.Status, http.StatusOK)
	}
	return nil
}

// newClient builds the one-shot client the probe uses.
//
// Keep-alives are off because this client lives for a single request inside a
// process that exits immediately afterwards; a pooled idle connection would only
// be a connection the relay has to time out.
func newClient(cfg config.Config) *http.Client {
	transport := &http.Transport{
		DisableKeepAlives: true,
	}

	if cfg.TLSEnabled() {
		// Liveness, not chain validation - the same judgement the previous
		// probe's --no-check-certificate made, and for the same reason. The
		// certificate is issued for the host's MagicDNS name while this probe
		// dials 127.0.0.1 from inside the container, so verification would fail
		// on the name every time and prove nothing about whether the relay is
		// serving. That the TLS handshake completes and /health answers 200 is
		// what this checks. The chain is verified from another tailnet machine
		// instead; see the deployment runbook, "Verify from a second machine".
		transport.TLSClientConfig = &tls.Config{
			InsecureSkipVerify: true, //nolint:gosec // G402: loopback liveness probe, see above
		}
	}

	return &http.Client{
		Transport: transport,
		Timeout:   Timeout,
	}
}
