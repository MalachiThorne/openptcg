// Package openptcg puts the card files of this repository into the program, so that one file is the whole server and its cards always belong to its code.
// It is here at the top because go:embed reaches only what lies below it. The source cards are not in it: their repository has no licence, so they are downloaded.
package openptcg

import (
	"embed"
	"io/fs"
)

// Every folder is named with its ending, or hidden files and notes would get in too.
//
//go:embed corrections/*.json extra/*.json imported/*.json imported/ja/*.json mapping/*.json rules/*.json
var files embed.FS

// Files has the folders corrections, extra, imported, mapping and rules, as they were when the program was built.
func Files() fs.FS { return files }
