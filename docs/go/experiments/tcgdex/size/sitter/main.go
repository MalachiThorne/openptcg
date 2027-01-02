package main

import (
	"fmt"
	s "github.com/odvcencio/gotreesitter"
	"github.com/odvcencio/gotreesitter/grammars/typescript"
)

func main() {
	l := typescript.Language()
	t, _ := s.NewParser(l).Parse([]byte("let a:B=1"))
	fmt.Println(t.RootNode().SExpr(l))
}
