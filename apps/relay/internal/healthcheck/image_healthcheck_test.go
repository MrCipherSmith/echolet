package healthcheck

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The Go probe is only half the fix. The other half is that the image actually
// runs it, and that half lives in a Dockerfile no Go test would otherwise touch -
// so it is pinned here, next to the code it is paired with.
//
// The original defect was not a bug in wget. It was that the probe forked at all:
// BusyBox wget speaks TLS by exec'ing a separate `ssl_client`, and the relay,
// running as PID 1 without docker-init, cannot reap the orphan that leaves
// behind. Any probe that shells out reintroduces it, whatever it shells out to.
// See docs/issues/ISSUE-echolet-relay-pid-leak.md.
func TestImageHealthcheckInvokesTheRelayBinaryDirectly(t *testing.T) {
	t.Parallel()

	directive := imageHealthcheck(t)

	for _, want := range []string{"/usr/local/bin/relay", "-healthcheck"} {
		if !strings.Contains(directive, want) {
			t.Errorf("Dockerfile HEALTHCHECK does not mention %q; it reads:\n%s", want, directive)
		}
	}

	// Exec form. Shell form would run the command under `/bin/sh -c`, which is a
	// forked shell process per probe even when the command it runs forks nothing.
	if !strings.Contains(directive, "CMD [") {
		t.Errorf("Dockerfile HEALTHCHECK must use exec form (CMD [\"...\"]) so no shell is forked; it reads:\n%s", directive)
	}

	// The exact binary that caused the leak, and the shell builtins that would
	// let a future edit slip a fork back in.
	for _, forbidden := range []string{"wget", "curl", "ssl_client", "||", "&&"} {
		if strings.Contains(directive, forbidden) {
			t.Errorf("Dockerfile HEALTHCHECK contains %q, which forks a child the relay cannot reap "+
				"(docs/issues/ISSUE-echolet-relay-pid-leak.md); it reads:\n%s", forbidden, directive)
		}
	}
}

// imageHealthcheck returns the Dockerfile's HEALTHCHECK directive, joined across
// its line continuations and with comment lines left out.
func imageHealthcheck(t *testing.T) string {
	t.Helper()

	path := filepath.Join("..", "..", "Dockerfile")
	source, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("read %s: %v", path, err)
	}

	var directive []string
	continuing := false
	for _, line := range strings.Split(string(source), "\n") {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "#") {
			continue
		}
		if !continuing && !strings.HasPrefix(trimmed, "HEALTHCHECK") {
			continue
		}

		continuing = strings.HasSuffix(trimmed, `\`)
		directive = append(directive, strings.TrimSuffix(trimmed, `\`))
		if !continuing {
			break
		}
	}

	if len(directive) == 0 {
		t.Fatalf("%s declares no HEALTHCHECK: `docker ps` would report the relay healthy without ever asking it", path)
	}
	return strings.Join(directive, " ")
}
