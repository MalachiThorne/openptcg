# Keeps every Go file inside this project: source this before using go. Expects Go in ../../tools/go, seen from this file.
W="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && { pwd -W 2>/dev/null || pwd; })"
export GOROOT="$W/tools/go" GOPATH="$W/tools/gopath" GOCACHE="$W/tools/gocache" GOTOOLCHAIN=local GOFLAGS=-mod=mod GOTELEMETRY=off GOENV=off
export PATH="$(cygpath "$W/tools/go/bin" 2>/dev/null || echo "$W/tools/go/bin"):$PATH"
