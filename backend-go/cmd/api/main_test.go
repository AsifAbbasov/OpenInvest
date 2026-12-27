package main

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestHealth(t *testing.T) {
	setExplicitDevelopmentEnvironment(t)
	request := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
	response, err := testApp(t).Test(request)
	if err != nil {
		t.Fatalf("request health endpoint: %v", err)
	}
	defer response.Body.Close()

	if response.StatusCode != http.StatusOK {
		t.Fatalf("expected status %d, got %d", http.StatusOK, response.StatusCode)
	}
}

func TestReadyWithoutDatabase(t *testing.T) {
	setExplicitDevelopmentEnvironment(t)
	request := httptest.NewRequest(http.MethodGet, "/api/v1/ready", nil)
	response, err := testApp(t).Test(request)
	if err != nil {
		t.Fatalf("request readiness endpoint: %v", err)
	}
	defer response.Body.Close()

	if response.StatusCode != http.StatusServiceUnavailable {
		t.Fatalf("expected status %d, got %d", http.StatusServiceUnavailable, response.StatusCode)
	}
}

func TestHealthPropagatesRequestAndTraceHeaders(t *testing.T) {
	setExplicitDevelopmentEnvironment(t)
	request := httptest.NewRequest(http.MethodGet, "/api/v1/health", nil)
	request.Header.Set("X-Request-ID", "11111111-1111-4111-8111-111111111111")
	request.Header.Set("traceparent", "00-11111111111111111111111111111111-2222222222222222-01")

	response, err := testApp(t).Test(request)
	if err != nil {
		t.Fatalf("request health endpoint: %v", err)
	}
	defer response.Body.Close()

	if got := response.Header.Get("X-Request-ID"); got != "11111111-1111-4111-8111-111111111111" {
		t.Fatalf("expected propagated request id, got %s", got)
	}
	if got := response.Header.Get("X-Trace-ID"); got != "11111111111111111111111111111111" {
		t.Fatalf("expected propagated trace id, got %s", got)
	}
}

func TestLocalDevelopmentCORSPreflight(t *testing.T) {
	setExplicitDevelopmentEnvironment(t)
	for _, origin := range []string{"http://localhost:3000", "http://127.0.0.1:3000"} {
		t.Run(origin, func(t *testing.T) {
			request := httptest.NewRequest(http.MethodOptions, "/api/v1/portfolios", nil)
			request.Header.Set("Origin", origin)
			request.Header.Set("Access-Control-Request-Method", "POST")
			request.Header.Set("Access-Control-Request-Headers", "Content-Type, Idempotency-Key")

			response, err := testApp(t).Test(request)
			if err != nil {
				t.Fatalf("request preflight: %v", err)
			}
			defer response.Body.Close()

			if response.StatusCode != http.StatusNoContent {
				t.Fatalf("expected status %d, got %d", http.StatusNoContent, response.StatusCode)
			}
			if got := response.Header.Get("Access-Control-Allow-Origin"); got != origin {
				t.Fatalf("expected allowed local origin, got %q", got)
			}
			if got := response.Header.Get("Access-Control-Allow-Credentials"); got != "true" {
				t.Fatalf("expected credentialed local auth CORS, got %q", got)
			}
			if got := response.Header.Get("Access-Control-Allow-Headers"); got != "Accept, Authorization, Content-Type, Idempotency-Key, X-OpenInvest-Valuation-Fence, X-CSRF-Token, X-OpenInvest-Bootstrap, X-Request-ID, traceparent" {
				t.Fatalf("expected OpenAPI headers, got %q", got)
			}
		})
	}
}

func TestLocalDevelopmentCORSRejectsUnknownOrigin(t *testing.T) {
	setExplicitDevelopmentEnvironment(t)
	request := httptest.NewRequest(http.MethodOptions, "/api/v1/portfolios", nil)
	request.Header.Set("Origin", "https://evil.example")

	response, err := testApp(t).Test(request)
	if err != nil {
		t.Fatalf("request preflight: %v", err)
	}
	defer response.Body.Close()

	if got := response.Header.Get("Access-Control-Allow-Origin"); got != "" {
		t.Fatalf("expected unknown origin to be rejected, got %q", got)
	}
	if got := response.Header.Get("Access-Control-Allow-Credentials"); got != "" {
		t.Fatalf("expected unknown origin credentials to be rejected, got %q", got)
	}
}

func TestValidateRuntimeSafetyRejectsUnsafeAuthFlagsOutsideDevelopment(t *testing.T) {
	t.Setenv("OPENINVEST_ENV", "production")
	t.Setenv("OPENINVEST_DEV_AUTH_BYPASS", "true")

	if err := validateRuntimeSafety("postgres://openinvest@example/openinvest"); err == nil {
		t.Fatalf("expected unsafe development auth bypass to be rejected outside development")
	}
}

func TestValidateRuntimeSafetyAllowsUnsafeAuthFlagsOnlyInDevelopment(t *testing.T) {
	t.Setenv("OPENINVEST_ENV", "development")
	t.Setenv("OPENINVEST_DEV_AUTH_BYPASS", "true")
	t.Setenv("OPENINVEST_REFRESH_COOKIE_INSECURE", "true")

	if err := validateRuntimeSafety("postgres://openinvest@example/openinvest"); err != nil {
		t.Fatalf("expected explicit development mode to allow local auth flags: %v", err)
	}
}

func TestValidateRuntimeSafetyRejectsMissingDatabaseOutsideExplicitDevelopment(t *testing.T) {
	t.Setenv("OPENINVEST_ENV", "production")

	if err := validateRuntimeSafety(""); err == nil {
		t.Fatal("expected missing database URL to be rejected outside explicit development")
	}
}

func TestValidateRuntimeSafetyAllowsMissingDatabaseOnlyInExplicitDevelopment(t *testing.T) {
	t.Setenv("OPENINVEST_ENV", "local")

	if err := validateRuntimeSafety(""); err != nil {
		t.Fatalf("expected explicit local mode to permit the unavailable development store: %v", err)
	}
}

func TestConfiguredAPIListenAddressFailsClosedOutsideExplicitDevelopment(t *testing.T) {
	for _, environment := range []string{"production", "staging", ""} {
		t.Run(environment, func(t *testing.T) {
			t.Setenv("OPENINVEST_ENV", environment)
			t.Setenv(apiListenAddressEnv, "")
			if _, err := configuredAPIListenAddress(); err == nil {
				t.Fatalf("expected %s to be required outside explicit development", apiListenAddressEnv)
			}
		})
	}
}

func TestConfiguredAPIListenAddressSupportsExplicitListenerOwnership(t *testing.T) {
	tests := []struct {
		name        string
		environment string
		configured  string
		want        string
		valid       bool
	}{
		{name: "development-default", environment: "development", want: developmentAPIListenAddress, valid: true},
		{name: "explicit-loopback", environment: "production", configured: "127.0.0.1:8080", want: "127.0.0.1:8080", valid: true},
		{name: "explicit-wildcard-ipv4", environment: "production", configured: "0.0.0.0:8080", want: "0.0.0.0:8080", valid: true},
		{name: "explicit-wildcard-ipv6", environment: "production", configured: "[::]:8080", want: "[::]:8080", valid: true},
		{name: "explicit-ipv6-loopback", environment: "production", configured: "[::1]:8080", want: "[::1]:8080", valid: true},
		{name: "missing-port", environment: "production", configured: "127.0.0.1"},
		{name: "zero-port", environment: "production", configured: "127.0.0.1:0"},
		{name: "out-of-range-port", environment: "production", configured: "127.0.0.1:65536"},
		{name: "invalid-host", environment: "production", configured: "bad host:8080"},
	}

	for _, test := range tests {
		test := test
		t.Run(test.name, func(t *testing.T) {
			t.Setenv("OPENINVEST_ENV", test.environment)
			t.Setenv(apiListenAddressEnv, test.configured)
			got, err := configuredAPIListenAddress()
			if !test.valid {
				if err == nil {
					t.Fatalf("expected invalid listener configuration %q to fail", test.configured)
				}
				return
			}
			if err != nil {
				t.Fatalf("configure listener: %v", err)
			}
			if got != test.want {
				t.Fatalf("listener = %q, want %q", got, test.want)
			}
		})
	}
}

func TestConfiguredImportReviewTokenSecretUsesFallbackOnlyInExplicitDevelopment(t *testing.T) {
	t.Setenv("OPENINVEST_IMPORT_REVIEW_TOKEN_SECRET", "")
	t.Setenv("OPENINVEST_ENV", "development")
	if got := string(configuredImportReviewTokenSecret()); got != developmentImportReviewTokenSecret {
		t.Fatalf("expected development-only fallback secret, got %q", got)
	}

	t.Setenv("OPENINVEST_ENV", "production")
	if got := configuredImportReviewTokenSecret(); got != nil {
		t.Fatalf("expected no production fallback secret, got %q", string(got))
	}

	t.Setenv("OPENINVEST_IMPORT_REVIEW_TOKEN_SECRET", "configured-import-review-token-secret-32bytes")
	if got := string(configuredImportReviewTokenSecret()); got != "configured-import-review-token-secret-32bytes" {
		t.Fatalf("expected configured import review secret, got %q", got)
	}
}

func setExplicitDevelopmentEnvironment(t *testing.T) {
	t.Helper()
	t.Setenv("DATABASE_URL", "")
	t.Setenv("OPENINVEST_ENV", "development")
	t.Setenv("OPENINVEST_TRUST_PROXY", "false")
	t.Setenv("OPENINVEST_TRUSTED_PROXY_CIDRS", "")
	t.Setenv(apiListenAddressEnv, "")
}

func TestAppendTransactionRequiresSettlementDateField(t *testing.T) {
	setExplicitDevelopmentEnvironment(t)
	body := []byte(`{
		"transactionType":"BUY",
		"ticker":"SBER",
		"quantity":"1.00000000",
		"unitPrice":{"amount":"100.00000000","currency":"RUB"},
		"commission":{"amount":"0.00000000","currency":"RUB"},
		"tax":{"amount":"0.00000000","currency":"RUB"},
		"tradeDate":"2026-01-10"
	}`)
	request := httptest.NewRequest(http.MethodPost, "/api/v1/portfolios/00000000-0000-4000-8000-000000000002/transactions", bytes.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Idempotency-Key", "transaction-key-000001")

	response, err := testApp(t).Test(request)
	if err != nil {
		t.Fatalf("request append transaction endpoint: %v", err)
	}
	defer response.Body.Close()

	if response.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected status %d, got %d", http.StatusBadRequest, response.StatusCode)
	}
}
func TestOINew0506MainDirectNetworkConfig(t *testing.T) {
	setExplicitDevelopmentEnvironment(t)

	app := testApp(t)
	config := app.Config()
	if config.TrustProxy || config.ProxyHeader != "" || config.EnableIPValidation {
		t.Fatalf("direct mode must ignore proxy headers: trust=%t header=%q validate=%t", config.TrustProxy, config.ProxyHeader, config.EnableIPValidation)
	}
	if config.ReadTimeout != 15*time.Second || config.WriteTimeout != 30*time.Second || config.IdleTimeout != 60*time.Second {
		t.Fatalf("production bootstrap timeout mismatch: read=%s write=%s idle=%s", config.ReadTimeout, config.WriteTimeout, config.IdleTimeout)
	}
}

func TestOINew0506MainTrustedProxyConfig(t *testing.T) {
	setExplicitDevelopmentEnvironment(t)
	t.Setenv("OPENINVEST_TRUST_PROXY", "true")
	t.Setenv("OPENINVEST_TRUSTED_PROXY_CIDRS", "127.0.0.1/32,10.10.1.0/24")

	app := testApp(t)
	config := app.Config()
	if !config.TrustProxy || config.ProxyHeader != "X-Forwarded-For" || !config.EnableIPValidation {
		t.Fatalf("trusted mode was not applied to production bootstrap path: trust=%t header=%q validate=%t", config.TrustProxy, config.ProxyHeader, config.EnableIPValidation)
	}
	if len(config.TrustProxyConfig.Proxies) != 2 {
		t.Fatalf("unexpected trusted proxy count: %#v", config.TrustProxyConfig.Proxies)
	}
}

func TestOINew0506ConfiguredHTTPNetworkConfigRejectsInvalidValues(t *testing.T) {
	tests := []struct {
		name      string
		trust     string
		allowlist string
	}{
		{name: "empty-allowlist", trust: "true", allowlist: ""},
		{name: "malformed-ip", trust: "true", allowlist: "999.1.1.1"},
		{name: "malformed-cidr", trust: "true", allowlist: "10.0.0.0/99"},
		{name: "ipv4-trust-all", trust: "true", allowlist: "0.0.0.0/0"},
		{name: "ipv6-trust-all", trust: "true", allowlist: "::/0"},
		{name: "unknown-boolean", trust: "sometimes", allowlist: "127.0.0.1/32"},
	}

	for _, test := range tests {
		test := test
		t.Run(test.name, func(t *testing.T) {
			t.Setenv("OPENINVEST_TRUST_PROXY", test.trust)
			t.Setenv("OPENINVEST_TRUSTED_PROXY_CIDRS", test.allowlist)
			if _, err := configuredHTTPNetworkConfig(); err == nil {
				t.Fatal("expected invalid HTTP network configuration to be rejected")
			}
		})
	}
}


func TestArchitectureHardeningProductionRequiresVerifiedDeploymentGlobalAbuseControl(t *testing.T) {
	t.Setenv("OPENINVEST_ENV", "production")
	t.Setenv(deploymentGlobalAbuseControlEnv, "")
	if err := validateRuntimeSafety("postgres://openinvest@example/openinvest"); err == nil {
		t.Fatal("expected production startup to fail without deployment-global abuse-control ownership")
	}
	t.Setenv(deploymentGlobalAbuseControlEnv, "unverified")
	if err := validateRuntimeSafety("postgres://openinvest@example/openinvest"); err == nil {
		t.Fatal("expected noncanonical deployment-global abuse-control acknowledgement to fail")
	}
	t.Setenv(deploymentGlobalAbuseControlEnv, verifiedDeploymentGlobalAbuseControl)
	if err := validateRuntimeSafety("postgres://openinvest@example/openinvest"); err != nil {
		t.Fatalf("verified deployment-global abuse-control ownership rejected: %v", err)
	}
}

func TestArchitectureHardeningDevelopmentDoesNotClaimDeploymentGlobalControl(t *testing.T) {
	t.Setenv("OPENINVEST_ENV", "development")
	t.Setenv(deploymentGlobalAbuseControlEnv, "")
	if err := validateRuntimeSafety("postgres://openinvest@example/openinvest"); err != nil {
		t.Fatalf("development should not require production deployment-global ownership: %v", err)
	}
}


func TestArchitectureHardeningDeploymentOwnershipDocumentationContract(t *testing.T) {
	content, err := os.ReadFile("../../../docs/operations/ABUSE_PROTECTION_DEPLOYMENT.md")
	if err != nil {
		t.Fatalf("read deployment abuse-control contract: %v", err)
	}
	text := string(content)
	for _, required := range []string{
		"Per-process safety limits",
		"Deployment-global abuse limits",
		"Provider-global budget",
		"OPENINVEST_DEPLOYMENT_GLOBAL_ABUSE_CONTROL=verified-edge-v1",
		"OPENINVEST_TINVEST_GLOBAL_BUDGET_OWNER=verified-shared-provider-budget-v1",
		"process-local maps/channels",
		"OPENINVEST_SHARED_BUDGET_REDIS_URL",
		"acknowledgement is not enforcement",
		"does not prove the external edge",
	} {
		if !strings.Contains(text, required) {
			t.Fatalf("deployment abuse-control contract missing %q", required)
		}
	}
}
