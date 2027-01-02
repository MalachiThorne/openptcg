package main

import (
	"runtime/debug"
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
