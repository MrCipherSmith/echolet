package healthcheck

import (
	"context"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"echolet/apps/relay/internal/config"
)

// tlsConfigured is a Config whose certificate pair is set, which is the only
// thing TLSEnabled() looks at. The probe never opens these files, so naming them
// is enough to put the derivation on the HTTPS branch.
func tlsConfigured(addr string) config.Config {
	return config.Config{
		HTTPAddr:    addr,
		TLSCertFile: "/etc/echolet/tls/cert.pem",
		TLSKeyFile:  "/etc/echolet/tls/key.pem",
	}
}

func TestURLSchemeFollowsTheCertificatePair(t *testing.T) {
	t.Parallel()

	got, err := URL(tlsConfigured("0.0.0.0:8443"))
	if err != nil {
		t.Fatalf("URL with TLS configured: %v", err)
	}
	if want := "https://127.0.0.1:8443/health"; got != want {
		t.Errorf("URL with TLS configured = %q, want %q", got, want)
	}

	got, err = URL(config.Config{HTTPAddr: "0.0.0.0:8081"})
	if err != nil {
		t.Fatalf("URL without TLS: %v", err)
	}
	if want := "http://127.0.0.1:8081/health"; got != want {
		t.Errorf("URL without TLS = %q, want %q", got, want)
	}
}

// The bind address is not a destination. In the container ECHOLET_HTTP_ADDR is
// 0.0.0.0:8443, and a probe that dialed that host half would be dialing an
// address that means "every interface" rather than any particular one.
func TestURLDialsLoopbackWhateverTheBindAddressIs(t *testing.T) {
	t.Parallel()

	for _, addr := range []string{"0.0.0.0:8443", "192.0.2.10:8443", ":8443", "[::]:8443"} {
		got, err := URL(tlsConfigured(addr))
		if err != nil {
			t.Fatalf("URL(%q): %v", addr, err)
		}
		if want := "https://127.0.0.1:8443/health"; got != want {
			t.Errorf("URL(%q) = %q, want %q", addr, got, want)
		}
	}
}

func TestURLRefusesAnAddressItCannotDial(t *testing.T) {
	t.Parallel()

	for _, addr := range []string{"", "8443", "0.0.0.0", "0.0.0.0:"} {
		if got, err := URL(tlsConfigured(addr)); err == nil {
			t.Errorf("URL(%q) = %q, want an error: a probe with no port to dial must say so rather than guess one", addr, got)
		}
	}
}

// The deployed relay serves a certificate for the host's MagicDNS name while the
// probe dials 127.0.0.1, so a probe that verified the chain would fail on the
// name on every healthy relay. httptest's certificate is untrusted for the same
// practical reason, which makes this the real deployment's shape.
func TestProbeAcceptsATLSListenerWhoseCertificateItCannotVerify(t *testing.T) {
	t.Parallel()

	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != Path {
			t.Errorf("probe asked for %q, want %q", r.URL.Path, Path)
			w.WriteHeader(http.StatusNotFound)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	if err := Probe(context.Background(), tlsConfigured(hostPort(t, srv.URL))); err != nil {
		t.Fatalf("Probe against a healthy TLS listener: %v", err)
	}
}

func TestProbeAcceptsAPlainHTTPListener(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	if err := Probe(context.Background(), config.Config{HTTPAddr: hostPort(t, srv.URL)}); err != nil {
		t.Fatalf("Probe against a healthy plain listener: %v", err)
	}
}

// A listener that answers is not a relay that is well. The probe's whole value is
// that `docker ps` distinguishes the two.
func TestProbeFailsOnAnyStatusButOK(t *testing.T) {
	t.Parallel()

	for _, status := range []int{http.StatusServiceUnavailable, http.StatusInternalServerError, http.StatusNotFound} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(status)
		}))

		err := Probe(context.Background(), config.Config{HTTPAddr: hostPort(t, srv.URL)})
		srv.Close()

		if err == nil {
			t.Errorf("Probe against a listener answering %d = nil, want an error", status)
		}
	}
}

func TestProbeFailsWhenNothingIsListening(t *testing.T) {
	t.Parallel()

	// Take a real address and then take the listener away, which is what a
	// crashed relay leaves behind.
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	addr := hostPort(t, srv.URL)
	srv.Close()

	if err := Probe(context.Background(), config.Config{HTTPAddr: addr}); err == nil {
		t.Fatal("Probe against a closed port = nil, want an error")
	}
}

// A cancelled context must end the probe rather than be ignored: Docker kills a
// probe that outruns its --timeout, and a probe killed that way records nothing.
func TestProbeHonoursItsContext(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	if err := Probe(ctx, config.Config{HTTPAddr: hostPort(t, srv.URL)}); err == nil {
		t.Fatal("Probe with a cancelled context = nil, want an error")
	}
}

func hostPort(t *testing.T, rawURL string) string {
	t.Helper()

	parsed, err := url.Parse(rawURL)
	if err != nil {
		t.Fatalf("parse test server URL %q: %v", rawURL, err)
	}
	if !strings.Contains(parsed.Host, ":") {
		t.Fatalf("test server URL %q has no port", rawURL)
	}
	return parsed.Host
}
