package postgres

import (
	"reflect"
	"testing"
)

func TestLocalizedAssetTickers(t *testing.T) {
	for _, c := range []struct {
		query string
		want  []string
	}{
		{"Сбербанк", []string{"SBER"}},
		{"СБЕР", []string{"SBER"}},
		{"  акции   Сбербанка ", []string{"SBER"}},
		{"Газпром", []string{"GAZP"}},
		{"ОФЗ 26238", []string{"SU26238RMFS4"}},
		{"акции", []string{"GAZP", "SBER"}},
		{"несуществующий актив", nil},
		{"%", nil}, {"_", nil}, {"", nil}, {" ", nil}, {"SBER", nil}, {"RMFS", nil},
	} {
		t.Run(c.query, func(t *testing.T) {
			if got := localizedAssetTickers(c.query); !reflect.DeepEqual(got, c.want) {
				t.Fatalf("got %v, want %v", got, c.want)
			}
		})
	}
}
