package postgres

import "strings"

// These are search-only names for the existing approved catalog. Matching an
// alias never bypasses the active, currency, market or canonical fixture checks.
// Keep ordering deterministic so query arguments and keyset pagination are stable.
func localizedAssetTickers(query string) []string {
	query = strings.ToLower(strings.Join(strings.Fields(query), " "))
	if query == "" {
		return nil
	}
	var result []string
	for _, entry := range []struct {
		ticker  string
		aliases []string
	}{
		{"GAZP", []string{"газпром обыкновенные акции", "акции газпрома"}},
		{"SBER", []string{"сбербанк обыкновенные акции", "акции сбербанка"}},
		{"SU26238RMFS4", []string{"офз 26238", "облигации федерального займа 26238"}},
	} {
		for _, alias := range entry.aliases {
			if strings.Contains(alias, query) {
				result = append(result, entry.ticker)
				break
			}
		}
	}
	return result
}
