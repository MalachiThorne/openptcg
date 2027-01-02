package main
import ("net/http"; "golang.org/x/text/collate"; "golang.org/x/text/language"; "golang.org/x/text/unicode/norm")
func main(){ println(collate.New(language.English).CompareString(norm.NFD.String("a"),"b")); http.ListenAndServe(":0", nil) }
