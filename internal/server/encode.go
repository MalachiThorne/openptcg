package server

import (
	"bytes"
	"crypto/sha1"
	"encoding/base64"
	"fmt"
	"strings"

	"github.com/malachithorne/openptcg/internal/text"
)

// worthZipping is the longest answer that is sent as it is. Below it, the work saves nobody anything.
const worthZipping = 1024

// acceptsGzip reads Accept-Encoding. "gzip;q=0" means that the visitor does not want it.
func acceptsGzip(header string) bool {
	for part := range strings.SplitSeq(strings.ToLower(header), ",") {
		name, settings, _ := strings.Cut(part, ";")
		if text.TrimSpace(name) != "gzip" {
			continue
		}
		wanted := true
		for setting := range strings.SplitSeq(settings, ";") {
			if zeros, ok := strings.CutPrefix(text.TrimSpace(setting), "q=0"); ok && (zeros == "" || zeros[0] == '.' && strings.Trim(zeros[1:], "0") == "") {
				wanted = false
			}
		}
		if wanted {
			return true
		}
	}
	return false
}

// etagOf is weak, because the compressed and the plain answer share it. It is the same as in the TypeScript version, so nobody has to load again what has not changed.
func etagOf(body []byte) string {
	sum := sha1.Sum(body)
	return `W/"` + base64.RawURLEncoding.EncodeToString(sum[:]) + `"`
}

// alreadyHas reads If-None-Match.
func alreadyHas(header, etag string) bool {
	for tag := range strings.SplitSeq(header, ",") {
		if tag = text.TrimSpace(tag); tag == "*" || strings.TrimPrefix(tag, "W/") == strings.TrimPrefix(etag, "W/") {
			return true
		}
	}
	return false
}

// zip compresses a whole answer.
func (s *Server) zip(body []byte) ([]byte, error) {
	var out bytes.Buffer
	w := s.zippers.Get()
	defer s.zippers.Put(w)
	w.Reset(&out)
	if _, err := w.Write(body); err != nil {
		return nil, fmt.Errorf("compressing: %w", err)
	}
	if err := w.Close(); err != nil {
		return nil, fmt.Errorf("compressing: %w", err)
	}
	return out.Bytes(), nil
}
