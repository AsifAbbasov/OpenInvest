package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gofiber/fiber/v3"
)

func qaCORSHasToken(header, token string) bool {
	for _, field := range strings.Split(header, ",") {
		if strings.EqualFold(strings.TrimSpace(field), token) {
			return true
		}
	}
	return false
}

func TestTargetedQACORS(t *testing.T) {
	const origin = "http://127.0.0.1:3001"
	const route = "/api/v1/portfolios/00000000-0000-4000-8000-000000000001/valuations/SBER"
	t.Setenv("OPENINVEST_ALLOWED_WEB_ORIGINS", origin)
	app := fiber.New()
	app.Use(localDevelopmentCORS)
	calls := 0
	app.Put(route, func(c fiber.Ctx) error { calls++; return c.SendStatus(http.StatusOK) })
	app.Get("/cash-flow", func(c fiber.Ctx) error {
		c.Set("Retry-After", "1")
		return c.SendStatus(http.StatusTooManyRequests)
	})
	t.Run("manual_valuation_preflight", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodOptions, route, nil)
		req.Header.Set("Origin", origin)
		req.Header.Set("Access-Control-Request-Method", http.MethodPut)
		req.Header.Set("Access-Control-Request-Headers", "authorization,content-type,idempotency-key,x-openinvest-valuation-fence")
		res, err := app.Test(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusNoContent {
			t.Fatalf("status = %d", res.StatusCode)
		}
		if calls != 0 {
			t.Fatal("preflight dispatched a mutation")
		}
		if res.Header.Get("Access-Control-Allow-Origin") != origin {
			t.Fatal("allowed origin missing")
		}
		if !qaCORSHasToken(res.Header.Get("Access-Control-Allow-Methods"), "PUT") {
			t.Error("PUT not allowed")
		}
		for _, header := range []string{"Authorization", "Content-Type", "Idempotency-Key", "X-OpenInvest-Valuation-Fence"} {
			if !qaCORSHasToken(res.Header.Get("Access-Control-Allow-Headers"), header) {
				t.Errorf("missing allowed header %s", header)
			}
		}
	})
	t.Run("retry_after_exposed", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/cash-flow", nil)
		req.Header.Set("Origin", origin)
		res, err := app.Test(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		if res.StatusCode != http.StatusTooManyRequests || res.Header.Get("Retry-After") != "1" {
			t.Fatal("fixture did not return 429 with Retry-After")
		}
		for _, header := range []string{"Retry-After", "X-Request-ID", "X-Trace-ID"} {
			if !qaCORSHasToken(res.Header.Get("Access-Control-Expose-Headers"), header) {
				t.Errorf("missing exposed header %s", header)
			}
		}
	})
	t.Run("unapproved_origin", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodOptions, route, nil)
		req.Header.Set("Origin", "https://unapproved.example.test")
		req.Header.Set("Access-Control-Request-Method", http.MethodPut)
		res, err := app.Test(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		for _, header := range []string{"Access-Control-Allow-Origin", "Access-Control-Allow-Methods", "Access-Control-Expose-Headers"} {
			if res.Header.Get(header) != "" {
				t.Errorf("unapproved origin received %s", header)
			}
		}
		if calls != 0 {
			t.Fatal("preflight dispatched a mutation")
		}
	})
}
