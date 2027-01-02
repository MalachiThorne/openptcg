package main

import (
	"fmt"
	"github.com/evanw/esbuild/pkg/api"
)

func main() {
	fmt.Println(string(api.Transform("let a:B=1", api.TransformOptions{Loader: api.LoaderTS}).Code))
}
