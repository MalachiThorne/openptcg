// Throwaway. Reads every file of TCGdex in one of four ways and compares with today's TypeScript tool, byte for byte.
// Usage: tcgdextrial <clone> <golden folder> <own|esbuild+own|esbuild+run|tree-sitter>
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"encoding/json/jsontext"
)

type source struct{ path, text string }

// sources reads the files once and keeps them in one, because opening 40,000 files takes longer than reading them.
func sources(clone, pack string) []source {
	var all []source
	if b, err := os.ReadFile(pack); err == nil {
		for line := range bytes.Lines(b) {
			var pair [2]string
			if err := json.Unmarshal(line, &pair); err != nil {
				panic(err)
			}
			all = append(all, source{pair[0], pair[1]})
		}
		return all
	}
	for _, top := range []string{"data", "data-asia"} {
		filepath.WalkDir(filepath.Join(clone, top), func(path string, d os.DirEntry, err error) error {
			if err == nil && !d.IsDir() && strings.HasSuffix(path, ".ts") {
				rel, _ := filepath.Rel(clone, path)
				all = append(all, source{path: filepath.ToSlash(rel)})
			}
			return err
		})
	}
	var wait sync.WaitGroup
	next := make(chan int)
	for range 16 {
		wait.Go(func() {
			for i := range next {
				b, err := os.ReadFile(filepath.Join(clone, all[i].path))
				if err != nil {
					panic(err)
				}
				all[i].text = string(b)
			}
		})
	}
	for i := range all {
		next <- i
	}
	close(next)
	wait.Wait()
	var out []byte
	for _, s := range all {
		out, _ = jsontext.AppendQuote(append(out, '['), s.path)
		out, _ = jsontext.AppendQuote(append(out, ','), s.text)
		out = append(out, "]\n"...)
	}
	if err := os.WriteFile(pack, out, 0o644); err != nil {
		panic(err)
	}
	return all
}

var ways = map[string]func(string) (any, error){"own": read}

func main() {
	clone, folder, way := os.Args[1], os.Args[2], os.Args[3]
	all := sources(clone, folder+"/sources.jsonl")
	if way == "pack" {
		fmt.Println(len(all), "files packed")
		return
	}
	golden := map[string]string{}
	b, err := os.ReadFile(folder + "/golden.jsonl")
	if err != nil {
		panic(err)
	}
	for line := range strings.Lines(string(b)) {
		path, value, _ := strings.Cut(strings.TrimSuffix(line, "]\n")[1:], ",")
		golden[strings.Trim(path, `"`)] = value
	}
	parse := ways[way]
	same, different, refused := 0, 0, 0
	var took time.Duration
	for _, s := range all {
		start := time.Now()
		v, err := parse(s.text)
		took += time.Since(start)
		if err != nil {
			if refused++; refused <= 5 {
				fmt.Println("  refused", s.path, err)
			}
			continue
		}
		if got := string(write(nil, v)); got == golden[s.path] {
			same++
		} else if different++; different <= 5 {
			fmt.Printf("  different %s\n    Go   %.300s\n    Node %.300s\n", s.path, got, golden[s.path])
		}
	}
	var m runtime.MemStats
	runtime.ReadMemStats(&m)
	fmt.Printf("%s: %d files of %d, %d the same, %d different, %d refused, %v on one core\n", way, len(all), len(golden), same, different, refused, took.Round(time.Millisecond))
}
