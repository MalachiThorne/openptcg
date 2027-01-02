// The Go version of the server. So far it only says which version it is: docs/go/migration.md has the plan.
package main

import (
	"fmt"
	"os"
	"runtime/debug"
)

func main() {
	info, _ := debug.ReadBuildInfo()
	if _, err := fmt.Println("openptcg", versionOf(info)); err != nil {
		os.Exit(1)
	}
}

// versionOf names the commit that the program was built from, as Go writes it into every program it builds inside a git folder.
// The first 12 characters, because that is how a published version is called (see .github/workflows/ci.yml).
func versionOf(info *debug.BuildInfo) string {
	if info == nil {
		return "dev"
	}
	version, changed := "dev", ""
	for _, setting := range info.Settings {
		switch {
		case setting.Key == "vcs.revision" && len(setting.Value) >= 12:
			version = setting.Value[:12]
		case setting.Key == "vcs.modified" && setting.Value == "true":
			changed = " with changes"
		}
	}
	return version + changed
}
