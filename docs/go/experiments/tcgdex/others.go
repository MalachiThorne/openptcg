// The other ways, to compare with. Needs: go get of the three libraries.
package main

import (
	"fmt"
	"strings"

	"github.com/dop251/goja"
	"github.com/evanw/esbuild/pkg/api"
	sitter "github.com/odvcencio/gotreesitter"
	"github.com/odvcencio/gotreesitter/grammars/typescript"
)

func init() {
	ways["esbuild+own"] = func(src string) (any, error) {
		js, err := strip(src, api.FormatDefault)
		if err != nil {
			return nil, err
		}
		return read(js)
	}
	ways["esbuild+run"] = run
	ways["tree-sitter"] = trees()
}

func strip(src string, format api.Format) (string, error) {
	r := api.Transform(src, api.TransformOptions{Loader: api.LoaderTS, Format: format, Charset: api.CharsetUTF8, LogLevel: api.LogLevelSilent, TsconfigRaw: `{"compilerOptions":{"verbatimModuleSyntax":false}}`})
	if len(r.Errors) > 0 {
		return "", fmt.Errorf("%s", r.Errors[0].Text)
	}
	return string(r.Code), nil
}

type raw string

// run executes the file. Every import gives an empty thing. This is the way that runs foreign code.
func run(src string) (any, error) {
	js, err := strip(src, api.FormatCommonJS)
	if err != nil {
		return nil, err
	}
	vm := goja.New()
	module := vm.NewObject()
	vm.Set("module", module)
	vm.Set("require", func(string) *goja.Object { return vm.NewObject() })
	if _, err := vm.RunString(js); err != nil {
		return nil, err
	}
	v, err := vm.RunString(`JSON.stringify(module.exports.default, (k, v) => (k === "set" || k === "serie" ? undefined : v))`)
	if err != nil {
		return nil, err
	}
	return raw(v.String()), nil
}

// trees reads the file with tree-sitter's grammar and turns the nodes into data. Single values go through our reader.
func trees() func(string) (any, error) {
	lang := typescript.Language()
	parser := sitter.NewParser(lang)
	return func(src string) (any, error) {
		b := []byte(src)
		tree, err := parser.Parse(b)
		if err != nil {
			return nil, err
		}
		defer tree.Release()
		root := tree.RootNode()
		if root.HasError() {
			return nil, fmt.Errorf("has an error")
		}
		var convert func(n *sitter.Node) (any, error)
		convert = func(n *sitter.Node) (any, error) {
			switch kind := n.Type(lang); kind {
			case "object":
				o := object{}
				for i := range n.NamedChildCount() {
					p := n.NamedChild(i)
					switch p.Type(lang) {
					case "comment":
						continue
					case "shorthand_property_identifier":
						continue
					case "pair":
						key, value := p.ChildByFieldName("key", lang), p.ChildByFieldName("value", lang)
						name := key.Text(b)
						if key.Type(lang) == "string" || key.Type(lang) == "number" {
							v, err := (&reader{src: name}).alone()
							if err != nil {
								return nil, err
							}
							name = fmt.Sprint(v)
						}
						if (name == "set" || name == "serie") && value.Type(lang) == "identifier" {
							continue
						}
						v, err := convert(value)
						if err != nil {
							return nil, err
						}
						o = o.with(name, v)
					default:
						return nil, fmt.Errorf("found %s", p.Type(lang))
					}
				}
				return o, nil
			case "array":
				list := []any{}
				for i := range n.NamedChildCount() {
					if n.NamedChild(i).Type(lang) == "comment" {
						continue
					}
					v, err := convert(n.NamedChild(i))
					if err != nil {
						return nil, err
					}
					list = append(list, v)
				}
				return list, nil
			case "string", "template_string", "number", "unary_expression", "true", "false", "null", "undefined", "binary_expression":
				return (&reader{src: n.Text(b)}).alone()
			case "as_expression", "satisfies_expression", "parenthesized_expression":
				return convert(n.NamedChild(0))
			default:
				return nil, fmt.Errorf("found %s", kind)
			}
		}
		for i := range root.NamedChildCount() {
			if n := root.NamedChild(i); strings.HasSuffix(n.Type(lang), "_declaration") && n.NamedChildCount() > 0 {
				if value := n.NamedChild(0).ChildByFieldName("value", lang); value != nil {
					return convert(value)
				}
			}
		}
		return nil, fmt.Errorf("no data found")
	}
}

// alone reads one value and nothing behind it.
func (r *reader) alone() (v any, err error) {
	defer func() {
		if p := recover(); p != nil {
			v, err = nil, fmt.Errorf("%v", p)
		}
	}()
	return r.value(0), nil
}

func (r raw) finished() string { return string(r) }
