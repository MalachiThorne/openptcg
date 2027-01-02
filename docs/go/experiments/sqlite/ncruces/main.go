package main

import (
	"crypto/sha256"
	"database/sql"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"math"
	"os"
	"strconv"
	"time"
	_ "github.com/ncruces/go-sqlite3/driver"
)

func must(err error) {
	if err != nil {
		panic(err)
	}
}
func main() {
	what, file := os.Args[1], os.Args[2]
	db, err := sql.Open("sqlite3", file)
	must(err)
	db.SetMaxOpenConns(1)
	for _, s := range []string{"PRAGMA busy_timeout = 5000", "PRAGMA journal_mode = WAL", "PRAGMA synchronous = NORMAL"} {
		_, err = db.Exec(s)
		must(err)
	}
	if what == "write" {
		shop, _ := strconv.Atoi(os.Args[3])
		first, _ := strconv.Atoi(os.Args[4])
		days, _ := strconv.Atoi(os.Args[5])
		for d := 1; d <= days; d++ {
			for at := 0; at < 2500; at += 1000 {
				_, err = db.Exec("BEGIN IMMEDIATE")
				must(err)
				for i := at; i < min(at+1000, 2500); i++ {
					var cents []byte
					if db.QueryRow("SELECT cents FROM price WHERE product=? AND shop=? AND kind=? AND month=?", first+i, shop, "holofoil", 203101).Scan(&cents) != nil {
						cents = make([]byte, 124)
					}
					binary.LittleEndian.PutUint32(cents[(d-1)*4:], uint32(math.Floor((float64(d)+float64(i)/100)*100+0.5)))
					_, err = db.Exec("INSERT OR REPLACE INTO price VALUES (?,?,?,?,?)", first+i, shop, "holofoil", 203101, cents)
					must(err)
				}
				_, err = db.Exec("COMMIT")
				must(err)
			}
		}
		must(db.Close())
		fmt.Println("go wrote", days, "days")
		return
	}
	start := time.Now()
	rows, err := db.Query("SELECT product, shop, kind, month, cents FROM price ORDER BY product, shop, kind, month")
	must(err)
	sum, n := sha256.New(), 0
	for rows.Next() {
		var p, s, m int64
		var k string
		var c []byte
		must(rows.Scan(&p, &s, &k, &m, &c))
		fmt.Fprintf(sum, "%d|%d|%s|%d|%s\n", p, s, k, m, hex.EncodeToString(c))
		n++
	}
	must(rows.Err())
	var ok, v string
	must(db.QueryRow("PRAGMA integrity_check").Scan(&ok))
	must(db.QueryRow("SELECT sqlite_version()").Scan(&v))
	read := time.Since(start)
	start = time.Now()
	q, err := db.Prepare("SELECT kind, month, cents FROM price WHERE product = ? AND shop = ? AND month BETWEEN ? AND ? ORDER BY kind, month")
	must(err)
	for i := 0; i < 5000; i++ {
		r, err := q.Query(42000+i, 0, 202610, 202612)
		must(err)
		for r.Next() {
		}
		r.Close()
	}
	fmt.Println("go  ", n, hex.EncodeToString(sum.Sum(nil))[:16], ok, "sqlite", v, "read all", read.Round(time.Millisecond), "one card", (time.Since(start) / 5000).Round(time.Microsecond))
}
