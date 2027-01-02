package main

import (
	"bufio"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"regexp"
	"runtime/debug"
	"strings"
	"testing"
)

func TestVersionNamesTheCommit(t *testing.T) {
	revision := debug.BuildSetting{Key: "vcs.revision", Value: "5150ea9f00d1234567890abcdef1234567890abc"}
	for _, test := range []struct {
		name string
		info *debug.BuildInfo
		want string
	}{
		{"built from a commit", &debug.BuildInfo{Settings: []debug.BuildSetting{revision, {Key: "vcs.modified", Value: "false"}}}, "5150ea9f00d1"},
		{"built with changes that are in no commit", &debug.BuildInfo{Settings: []debug.BuildSetting{revision, {Key: "vcs.modified", Value: "true"}}}, "5150ea9f00d1 with changes"},
		{"built outside of a git folder", &debug.BuildInfo{}, "dev"},
		{"built without any information", nil, "dev"},
	} {
		t.Run(test.name, func(t *testing.T) {
			if got := versionOf(test.info); got != test.want {
				t.Errorf("got %q, want %q", got, test.want)
			}
		})
	}
}

// The whole program with the real cards, on this computer only.
func TestRun(t *testing.T) {
	// The settings name folders from the top of the repository, where the program is started.
	t.Chdir("../..")
	ctx, stop := context.WithCancel(t.Context())
	defer stop()
	env := map[string]string{"PORT": "0", "VERSION": "abc", "PUBLIC_URL": "https://cards.example", "PRICES": "off", "PRICES_DIR": t.TempDir()}
	out, log := io.Pipe()
	ended := make(chan error, 1)
	go func() {
		err := run(ctx, func(name string) string { return env[name] }, func(ctx context.Context, address string) (net.Listener, error) {
			return new(net.ListenConfig).Listen(ctx, "tcp", "127.0.0.1"+address)
		}, log)
		ended <- errors.Join(err, log.Close())
	}()
	port := ""
	lines := bufio.NewScanner(out)
	for port == "" && lines.Scan() {
		if found := regexp.MustCompile(`cards on port (\d+), public address https://cards\.example`).FindStringSubmatch(lines.Text()); found != nil {
			port = found[1]
		}
	}
	if port == "" {
		t.Fatalf("it never said its port: %v", <-ended)
	}
	rest := make(chan error, 1)
	go func() { _, err := io.Copy(io.Discard, out); rest <- err }()
	for path, want := range map[string]string{"/health": `"version":"abc"`, "/v2/cards/base1-4": `"name":"Charizard"`, "/ja/v2/cards/SV3_ja-66": `"id":"SV3_ja-66"`} {
		answer, err := http.Get("http://127.0.0.1:" + port + path)
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(answer.Body)
		if err := errors.Join(err, answer.Body.Close()); err != nil || answer.StatusCode != 200 || !strings.Contains(string(body), want) {
			t.Errorf("%s: %d %.200s %v", path, answer.StatusCode, body, err)
		}
	}
	stop()
	if err := errors.Join(<-ended, <-rest); err != nil {
		t.Error(err)
	}
}

func TestRunSaysWhatIsWrong(t *testing.T) {
	listen := func(context.Context, string) (net.Listener, error) { return nil, errors.New("the port is taken") }
	for value, want := range map[string]string{"x": "PORT must be a whole number", "1": "no card data yet"} {
		t.Chdir(t.TempDir())
		if err := run(t.Context(), func(name string) string { return map[string]string{"PORT": value}[name] }, listen, io.Discard); err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("PORT=%s: %v", value, err)
		}
	}
}
