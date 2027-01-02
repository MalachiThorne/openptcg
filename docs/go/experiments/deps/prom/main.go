package main
import ("net/http"; "github.com/prometheus/client_golang/prometheus/promhttp")
func main(){ http.ListenAndServe(":0", promhttp.Handler()) }
