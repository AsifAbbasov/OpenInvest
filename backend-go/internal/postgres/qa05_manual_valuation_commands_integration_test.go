package postgres_test

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	urlpkg "net/url"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gofiber/fiber/v3"
	"github.com/google/uuid"
	"github.com/openinvest/openinvest/backend-go/internal/auth"
	"github.com/openinvest/openinvest/backend-go/internal/decimal"
	"github.com/openinvest/openinvest/backend-go/internal/httpapi"
	"github.com/openinvest/openinvest/backend-go/internal/postgres"
	v "github.com/openinvest/openinvest/backend-go/internal/verticalslice"
)

// The test can only create or mutate fixtures in the freshly provisioned diagnostic database.
func requireQA05Disposable(t *testing.T) string {
	t.Helper()
	url, expected := os.Getenv("OPENINVEST_DATABASE_TEST_URL"), os.Getenv("OPENINVEST_QA05_EXPECTED_SYSTEM_ID")
	if os.Getenv("OPENINVEST_QA05_DISPOSABLE") != "YES" {
		t.Skip("explicit disposable QA05 runner required")
	}
	if url == "" || expected == "" || expected == "7720044633880870957" {
		t.Fatal("missing disposable identity")
	}
	db, e := sql.Open("pgx", url)
	if e != nil {
		t.Fatal(e)
	}
	defer db.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	var name, sid string
	if e = db.QueryRowContext(ctx, `SELECT current_database(),(SELECT system_identifier::text FROM pg_control_system())`).Scan(&name, &sid); e != nil {
		t.Fatal(e)
	}
	if name != "openinvest_qa05_disposable" || sid != expected {
		t.Fatal("refusing non-disposable database")
	}
	return url
}

type qa05Gate struct {
	*postgres.Store
	id                     string
	after, during          bool
	armed                  atomic.Bool
	entered, release, done chan struct{}
	once                   sync.Once
}

func (g *qa05Gate) unblock() { g.once.Do(func() { close(g.release) }) }
func (g *qa05Gate) wait() error {
	close(g.entered)
	select {
	case <-g.release:
		return nil
	case <-time.After(15 * time.Second):
		return errors.New("QA05 test gate timeout")
	}
}
func (g *qa05Gate) ExecuteValuationCommand(ctx context.Context, c v.ValuationCommand, b v.ValuationReplayBuilder) (v.ValuationReceipt, v.CommandReplayArtifact, error) {
	if c.CommandID != g.id || c.Cancel || !g.armed.CompareAndSwap(true, false) {
		return g.Store.ExecuteValuationCommand(ctx, c, b)
	}
	defer close(g.done)
	if !g.after && !g.during {
		if e := g.wait(); e != nil {
			return v.ValuationReceipt{}, v.CommandReplayArtifact{}, e
		}
	}
	if g.during {
		original := b
		b = func(projection v.PortfolioPositionsProjection) (v.CommandReplayArtifact, error) {
			if err := g.wait(); err != nil {
				return v.CommandReplayArtifact{}, err
			}
			return original(projection)
		}
	}
	r, a, e := g.Store.ExecuteValuationCommand(ctx, c, b)
	if g.after && e == nil {
		if e = g.wait(); e != nil {
			return r, a, e
		}
	}
	return r, a, e
}

type qa05HTTPResult struct {
	code               int
	body               []byte
	requestID, traceID string
	err                error
}

func (q qa05HTTPResult) require(t *testing.T, code int) {
	t.Helper()
	if q.err != nil || q.code != code {
		t.Fatalf("HTTP=%d want=%d err=%v body=%s", q.code, code, q.err, q.body)
	}
}
func qa05Data[T any](t *testing.T, q qa05HTTPResult) T {
	t.Helper()
	var x struct {
		Data T `json:"data"`
	}
	if e := json.Unmarshal(q.body, &x); e != nil {
		t.Fatal(e)
	}
	return x.Data
}
func qa05Server(t *testing.T, store v.Store) (string, func()) {
	t.Helper()
	return qa05Listen(t, httpapi.NewDevelopmentReplay(v.NewService(store, v.SystemClock{})))
}
func qa05Listen(t *testing.T, app *fiber.App) (string, func()) {
	t.Helper()
	l, e := net.Listen("tcp", "127.0.0.1:0")
	if e != nil {
		t.Fatal(e)
	}
	done := make(chan error, 1)
	go func() { done <- app.Listener(l) }()
	var once sync.Once
	stop := func() {
		once.Do(func() {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			if e := app.ShutdownWithContext(ctx); e != nil {
				t.Error(e)
			}
			_ = l.Close()
			select {
			case <-done:
			case <-ctx.Done():
				t.Error("HTTP listener did not stop")
			}
		})
	}
	t.Cleanup(stop)
	return "http://" + l.Addr().String(), stop
}
func qa05Send(ctx context.Context, base, method, path, id, fence, body string) qa05HTTPResult {
	return qa05SendToken(ctx, base, method, path, id, fence, body, "")
}
func qa05SendToken(ctx context.Context, base, method, path, id, fence, body, token string) qa05HTTPResult {
	req, e := http.NewRequestWithContext(ctx, method, base+path, strings.NewReader(body))
	if e != nil {
		return qa05HTTPResult{err: e}
	}
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if id != "" {
		req.Header.Set("Idempotency-Key", id)
	}
	if fence != "" {
		req.Header.Set("X-OpenInvest-Valuation-Fence", fence)
	}
	client := &http.Client{Timeout: 12 * time.Second, Transport: &http.Transport{DisableKeepAlives: true}}
	defer client.CloseIdleConnections()
	res, e := client.Do(req)
	if e != nil {
		return qa05HTTPResult{err: e}
	}
	defer res.Body.Close()
	raw, e := io.ReadAll(res.Body)
	return qa05HTTPResult{res.StatusCode, raw, res.Header.Get("X-Request-ID"), res.Header.Get("X-Trace-ID"), e}
}
func qa05Body(p string) string {
	return fmt.Sprintf(`{"marketPrice":{"amount":%q,"currency":"RUB"},"asOfDate":"2026-01-04"}`, p)
}
func qa05Payload(method, p string) string {
	if method == "PUT" {
		return qa05Body(p)
	}
	return ""
}
func qa05Wait(t *testing.T, ch <-chan struct{}) {
	t.Helper()
	select {
	case <-ch:
	case <-time.After(15 * time.Second):
		t.Fatal("QA05 barrier not reached")
	}
}
func TestQA05CanonicalHashVector(t *testing.T) {
	c := v.ValuationCommand{SubjectID: "11111111-1111-4111-8111-111111111111", PublicUserID: "11111111-1111-4111-8111-111111111111", PortfolioID: "22222222-2222-4222-8222-222222222222", Method: "PUT", Fence: "v2:0:1", Request: v.ManualValuationRequest{Price: v.Money{Amount: decimal.Must("400"), Currency: v.RUB}, AsOfDate: "2026-06-01"}}
	asset := "33333333-3333-4333-8333-333333333333"
	got, e := v.ValuationIntentHash(c, asset)
	if e != nil {
		t.Fatal(e)
	}
	if got != "45b77245275655894d37f915a4d0e5adb40174f3b089acc4a408f2adc25e44fe" {
		t.Fatalf("canonical digest=%s", got)
	}
}
func TestQA05RealHTTPPostgreSQL(t *testing.T) {
	url := requireQA05Disposable(t)
	h := newStage371Harness(t, "QA05 disposable commands")
	cleanupStage376Valuations(t, h)
	t.Cleanup(func() {
		if _, e := h.db.Exec(`DELETE FROM investment.manual_valuation_command_receipts WHERE portfolio_id=$1`, h.portfolioID); e != nil {
			t.Error(e)
		}
	})
	appendStage376Deposit(t, h, "10000", "2026-01-01")
	appendStage371Trade(t, h, stage371Trade(h.portfolioID, "BUY", "SBER", "10", "100", "2026-01-02"))
	t.Setenv("OPENINVEST_DEV_SUBJECT_ID", h.subjectID)
	store, e := postgres.Open(url)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { _ = store.Close() })
	base, stop := qa05Server(t, store)
	path := "/api/v1/portfolios/" + h.portfolioID + "/valuations/SBER"
	ctx := context.Background()
	send := func(method, p, id, f, body string) qa05HTTPResult { return qa05Send(ctx, base, method, p, id, f, body) }
	state := func() v.ValuationCommandState {
		q := send("GET", path+"/command-state", "", "", "")
		q.require(t, 200)
		return qa05Data[v.ValuationCommandState](t, q)
	}
	status := func(id string) v.ValuationReceipt {
		q := send("GET", path+"/commands/"+id, "", "", "")
		q.require(t, 200)
		return qa05Data[v.ValuationReceipt](t, q)
	}
	price := func() string {
		var p string
		if e := h.db.QueryRow(`SELECT coalesce((SELECT price_amount::text FROM investment.portfolio_manual_valuations WHERE portfolio_id=$1),'UNAVAILABLE')`, h.portfolioID).Scan(&p); e != nil {
			t.Fatal(e)
		}
		return p
	}
	ledger := func() string {
		var hash string
		if e := h.db.QueryRow(`SELECT md5(coalesce(string_agg(row_to_json(e)::text,E'\n' ORDER BY ledger_sequence,revision),'')) FROM investment.transaction_entries e WHERE portfolio_id=$1`, h.portfolioID).Scan(&hash); e != nil {
			t.Fatal(e)
		}
		return hash
	}
	baseline := ledger()
	defer func() {
		if ledger() != baseline {
			t.Error("ledger changed")
		}
	}()
	rev := func() int64 {
		f, e := v.ParseValuationFence(state().Fence)
		if e != nil {
			t.Fatal(e)
		}
		return f.Revision
	}
	count := func(id string) int {
		var n int
		if e := h.db.QueryRow(`SELECT count(*) FROM investment.manual_valuation_command_receipts WHERE principal_id=$1 AND command_id=$2`, h.subjectID, id).Scan(&n); e != nil {
			t.Fatal(e)
		}
		return n
	}
	assertReceipt := func(id, expected string) {
		r := status(id)
		if r.Status != expected || count(id) != 1 {
			t.Fatalf("id=%s receipt=%+v count=%d expected=%s", id, r, count(id), expected)
		}
	}
	cancelBody := func(id, method, fence, p string) string {
		st := state()
		c := v.ValuationCommand{SubjectID: h.subjectID, PublicUserID: h.subjectID, PortfolioID: h.portfolioID, CommandID: id, Method: method, Fence: fence}
		if method == "PUT" {
			c.Request = v.ManualValuationRequest{Price: v.Money{Amount: decimal.Must(p), Currency: v.RUB}, AsOfDate: "2026-01-04"}
		}
		hash, e := v.ValuationIntentHash(c, st.AssetID)
		if e != nil {
			t.Fatal(e)
		}
		b, e := json.Marshal(map[string]string{"method": method, "baseFence": fence, "intentHash": hash})
		if e != nil {
			t.Fatal(e)
		}
		return string(b)
	}
	// The migration itself must not activate the new writers. Attestation here is disposable-test-only.
	start := state()
	if start.LegacyCutoverID != nil {
		t.Fatal("fresh migration unexpectedly enabled writers")
	}
	send("PUT", path, uuid.NewString(), start.Fence, qa05Body("100")).require(t, 503)
	if _, e = h.db.Exec(`INSERT INTO investment.manual_valuation_cutover(singleton,cutover_id,attested_at,evidence_sha256,protocol_version) VALUES(true,$1,clock_timestamp(),decode(repeat('01',32),'hex'),2)`, uuid.NewString()); e != nil {
		t.Fatal(e)
	}
	send("PUT", path, "", "", qa05Body("100")).require(t, 400)
	id, f := uuid.NewString(), state().Fence
	first := send("PUT", path, id, f, qa05Body("160"))
	first.require(t, 200)
	assertReceipt(id, "COMMITTED")
	if rev() != 1 || price() != "160.00000000" {
		t.Fatal("first commit mismatch")
	}
	second := send("PUT", path, id, f, qa05Body("160.00000000"))
	second.require(t, 200)
	if !bytes.Equal(first.body, second.body) || first.requestID != second.requestID || first.traceID != second.traceID || rev() != 1 {
		t.Fatal("exact replay drift")
	}
	send("PUT", path, id, f, qa05Body("161")).require(t, 409)
	send("DELETE", path, id, f, "").require(t, 409)
	if rev() != 1 {
		t.Fatal("conflict advanced revision")
	}
	t.Log("QA05 identical replay and payload/method conflict PASS")
	// Restart the actual HTTP listener and store connection. The persisted replay survives both.
	stop()
	reopened, e := postgres.Open(url)
	if e != nil {
		t.Fatal(e)
	}
	t.Cleanup(func() { _ = reopened.Close() })
	base, _ = qa05Server(t, reopened)
	again := send("PUT", path, id, f, qa05Body("160"))
	again.require(t, 200)
	if !bytes.Equal(first.body, again.body) {
		t.Fatal("restart replay drift")
	}
	t.Log("QA05 server restart PASS")
	// Logical expiry fixture: advance persisted timestamps, not wall clock. Never delete durable receipts in this scenario.
	if _, e = h.db.Exec(`UPDATE investment.manual_valuation_command_receipts SET replay_expires_at=clock_timestamp()-interval '1 second' WHERE principal_id=$1 AND command_id=$2`, h.subjectID, id); e != nil {
		t.Fatal(e)
	}
	if _, e = h.db.Exec(`UPDATE investment.command_deduplication SET created_at=clock_timestamp()-interval '25 hours',expires_at=clock_timestamp()-interval '1 hour' WHERE principal_id=$1 AND idempotency_key=$2`, h.subjectID, id); e != nil {
		t.Fatal(e)
	}
	send("PUT", path, id, f, qa05Body("160")).require(t, 410)
	if r := status(id); r.Status != "COMMITTED" || r.ReplayAvailable {
		t.Fatalf("expired receipt=%+v", r)
	}
	// A fresh real command calls the existing bounded retention helper via
	// reserveReplayCommand, instead of deleting the short-lived row by hand.
	cleanupID, cleanupFence := uuid.NewString(), state().Fence
	send("PUT", path, cleanupID, cleanupFence, qa05Body("160")).require(t, 200)
	var remaining int
	if e = h.db.QueryRow(`SELECT count(*) FROM investment.command_deduplication WHERE principal_id=$1 AND idempotency_key=$2`, h.subjectID, id).Scan(&remaining); e != nil || remaining != 0 {
		t.Fatalf("retention did not remove expired artifact: %d %v", remaining, e)
	}
	if count(id) != 1 {
		t.Fatal("retention removed durable receipt")
	}
	var exactTTL bool
	if e = h.db.QueryRow(`SELECT d.expires_at-d.created_at=interval '24 hours' AND d.expires_at=r.replay_expires_at FROM investment.command_deduplication d JOIN investment.manual_valuation_command_receipts r ON r.principal_id=d.principal_id AND r.command_id::text=d.idempotency_key WHERE r.principal_id=$1 AND r.command_id=$2`, h.subjectID, cleanupID).Scan(&exactTTL); e != nil || !exactTTL {
		t.Fatalf("24-hour admission expiry mismatch: %v", e)
	}
	send("PUT", path, id, f, qa05Body("160")).require(t, 410)
	send("PUT", path, id, f, qa05Body("161")).require(t, 409)
	if rev() != 2 || price() != "160.00000000" {
		t.Fatal("expiry resurrected intent or same-price command did not advance once")
	}
	t.Log("QA05 logical expiry, actual retention cleanup, exact 24h duration and same-price advance PASS")
	// Deterministic before-transaction response loss. The late first request may never win over the new fence.
	for _, pair := range [][2]string{{"PUT", "PUT"}, {"PUT", "DELETE"}, {"DELETE", "PUT"}} {
		t.Run(pair[0]+"_"+pair[1], func(t *testing.T) {
			f := state().Fence
			before := rev()
			old, newID := uuid.NewString(), uuid.NewString()
			g := &qa05Gate{Store: store, id: old, entered: make(chan struct{}), release: make(chan struct{}), done: make(chan struct{})}
			g.armed.Store(true)
			b, closeGate := qa05Server(t, g)
			defer closeGate()
			defer g.unblock()
			cctx, cancel := context.WithCancel(ctx)
			defer cancel()
			result := make(chan qa05HTTPResult, 1)
			go func() { result <- qa05Send(cctx, b, pair[0], path, old, f, qa05Payload(pair[0], "170")) }()
			qa05Wait(t, g.entered)
			cancel()
			if q := <-result; q.err == nil {
				t.Fatal("expected disconnected client")
			}
			send(pair[1], path, newID, f, qa05Payload(pair[1], "200")).require(t, 200)
			g.unblock()
			qa05Wait(t, g.done)
			send(pair[0], path, old, f, qa05Payload(pair[0], "170")).require(t, 409)
			assertReceipt(old, "FENCED")
			assertReceipt(newID, "COMMITTED")
			want := "UNAVAILABLE"
			if pair[1] == "PUT" {
				want = "200.00000000"
			}
			if price() != want || rev() != before+1 {
				t.Fatal("late command changed newer result")
			}
		})
	}
	// Explicit cancellation while request is still before its transaction.
	f = state().Fence
	before := rev()
	id = uuid.NewString()
	g := &qa05Gate{Store: store, id: id, entered: make(chan struct{}), release: make(chan struct{}), done: make(chan struct{})}
	g.armed.Store(true)
	b, closeGate := qa05Server(t, g)
	defer closeGate()
	defer g.unblock()
	done := make(chan qa05HTTPResult, 1)
	go func() { done <- qa05Send(ctx, b, "PUT", path, id, f, qa05Body("300")) }()
	qa05Wait(t, g.entered)
	q := send("POST", path+"/commands/"+id+"/cancel", "", "", cancelBody(id, "PUT", f, "300"))
	q.require(t, 200)
	assertReceipt(id, "CANCELLED")
	g.unblock()
	qa05Wait(t, g.done)
	(<-done).require(t, 409)
	if rev() != before+1 || price() != "200.00000000" {
		t.Fatal("cancel changed price or revision drift")
	}
	send("POST", path+"/commands/"+id+"/cancel", "", "", cancelBody(id, "PUT", f, "300")).require(t, 200)
	send("POST", path+"/commands/"+id+"/cancel", "", "", cancelBody(id, "PUT", f, "301")).require(t, 409)
	if rev() != before+1 {
		t.Fatal("cancel replay or mismatch advanced revision")
	}
	t.Log("QA05 cancellation before execution, repeat cancel and mismatch PASS")
	// After commit, deliberately lose the HTTP response, then cancel/status/replay cannot undo it.
	f = state().Fence
	before = rev()
	id = uuid.NewString()
	g2 := &qa05Gate{Store: store, id: id, after: true, entered: make(chan struct{}), release: make(chan struct{}), done: make(chan struct{})}
	g2.armed.Store(true)
	b2, stop2 := qa05Server(t, g2)
	defer stop2()
	defer g2.unblock()
	cctx, cancel := context.WithCancel(ctx)
	defer cancel()
	result := make(chan qa05HTTPResult, 1)
	go func() { result <- qa05Send(cctx, b2, "PUT", path, id, f, qa05Body("400")) }()
	qa05Wait(t, g2.entered)
	cancel()
	if q := <-result; q.err == nil {
		t.Fatal("expected disconnected client after commit")
	}
	q = send("POST", path+"/commands/"+id+"/cancel", "", "", cancelBody(id, "PUT", f, "400"))
	q.require(t, 200)
	if r := qa05Data[v.ValuationReceipt](t, q); r.Status != "COMMITTED" {
		t.Fatalf("committed cancellation=%+v", r)
	}
	g2.unblock()
	qa05Wait(t, g2.done)
	send("PUT", path, id, f, qa05Body("400")).require(t, 200)
	if price() != "400.00000000" || rev() != before+1 {
		t.Fatal("committed command undone")
	}
	t.Log("QA05 after-commit response loss PASS")
	// Inject a failure after valuation SQL but before artifact creation, in the real store transaction.
	f = state().Fence
	before = rev()
	id = uuid.NewString()
	_, _, e = store.ExecuteValuationCommand(ctx, v.ValuationCommand{SubjectID: h.subjectID, PublicUserID: h.subjectID, PortfolioID: h.portfolioID, Ticker: "SBER", CommandID: id, Method: "PUT", Fence: f, Request: v.ManualValuationRequest{Price: v.Money{Amount: decimal.Must("500"), Currency: v.RUB}, AsOfDate: "2026-01-04"}}, func(v.PortfolioPositionsProjection) (v.CommandReplayArtifact, error) {
		return v.CommandReplayArtifact{}, errors.New("injected before commit")
	})
	if e == nil || count(id) != 0 || price() != "400.00000000" || rev() != before {
		t.Fatal("transaction rollback failed")
	}
	if r := status(id); r.Status != "UNKNOWN" {
		t.Fatal("rollback fabricated terminal state")
	}
	t.Log("QA05 transaction rollback PASS")
	// Ownership check uses distinct development test principals; signed JWT pairing is separately unverified.
	t.Setenv("OPENINVEST_DEV_SUBJECT_ID", uuid.NewString())
	send("GET", path+"/command-state", "", "", "").require(t, 404)
	send("GET", path+"/commands/"+id, "", "", "").require(t, 404)
	send("PUT", path, uuid.NewString(), f, qa05Body("999")).require(t, 404)
	t.Setenv("OPENINVEST_DEV_SUBJECT_ID", h.subjectID)
	if ledger() != baseline || price() != "400.00000000" {
		t.Fatal("foreign principal changed state")
	}
	t.Log("QA05 ownership (development subjects) and ledger integrity PASS")
	// Both DELETE of an existing value and DELETE of an already absent value
	// are durable commands; replay never advances the fence a second time.
	for i := 0; i < 2; i++ {
		f0, r0, cid := state().Fence, rev(), uuid.NewString()
		a := send("DELETE", path, cid, f0, "")
		a.require(t, 200)
		b := send("DELETE", path, cid, f0, "")
		b.require(t, 200)
		if !bytes.Equal(a.body, b.body) || a.requestID != b.requestID || a.traceID != b.traceID || rev() != r0+1 || price() != "UNAVAILABLE" {
			t.Fatal("DELETE replay/absent valuation drift")
		}
		assertReceipt(cid, "COMMITTED")
	}
	if ledger() != baseline {
		t.Fatal("DELETE changed ledger")
	}
	t.Log("QA05 DELETE replay including absent value PASS")
	// Hold the real write transaction in its artifact builder, after mutation
	// SQL and before commit. Prove the second session is blocked in PostgreSQL
	// rather than relying on scheduling or a sleep. A serialization rollback
	// is allowed by the contract; retry uses the SAME key and fence.
	for _, tc := range []struct {
		name, first, second string
		same, cancel        bool
	}{
		{"same_key_in_transaction", "PUT", "PUT", true, false},
		{"cancel_in_transaction", "PUT", "POST", true, true},
		{"concurrent_put_put", "PUT", "PUT", false, false},
		{"concurrent_put_delete", "PUT", "DELETE", false, false},
		{"concurrent_delete_put", "DELETE", "PUT", false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			baseFence, before, originalPrice := state().Fence, rev(), price()
			firstID, secondID := uuid.NewString(), uuid.NewString()
			if tc.same {
				secondID = firstID
			}
			firstBody := qa05Payload(tc.first, "420")
			secondBody := qa05Payload(tc.second, "430")
			secondPath := path
			secondFence := baseFence
			headerID := secondID
			if tc.same {
				secondBody = firstBody
			}
			if tc.cancel {
				secondPath = path + "/commands/" + firstID + "/cancel"
				secondBody = cancelBody(firstID, tc.first, baseFence, "420")
				headerID = ""
				secondFence = ""
			}
			g := &qa05Gate{Store: store, id: firstID, during: true, entered: make(chan struct{}), release: make(chan struct{}), done: make(chan struct{})}
			g.armed.Store(true)
			gateURL, stop := qa05Server(t, g)
			defer stop()
			defer g.unblock()
			firstResult, secondResult := make(chan qa05HTTPResult, 1), make(chan qa05HTTPResult, 1)
			go func() { firstResult <- qa05Send(ctx, gateURL, tc.first, path, firstID, baseFence, firstBody) }()
			qa05Wait(t, g.entered)
			go func() { secondResult <- qa05Send(ctx, base, tc.second, secondPath, headerID, secondFence, secondBody) }()
			deadline := time.Now().Add(5 * time.Second)
			blocked := false
			for time.Now().Before(deadline) {
				var err error
				if tc.same {
					err = h.db.QueryRow(`SELECT EXISTS (SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND classid::bigint=((hashtextextended($1,0)>>32)&4294967295) AND objid::bigint=(hashtextextended($1,0)&4294967295))`, "qa05:"+h.subjectID+":"+firstID).Scan(&blocked)
				} else {
					err = h.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND wait_event_type='Lock' AND cardinality(pg_blocking_pids(pid))>0 AND query LIKE '%FROM investment.portfolios%' AND query LIKE '%FOR UPDATE%')`).Scan(&blocked)
				}
				if err != nil {
					t.Fatal(err)
				}
				if blocked {
					break
				}
				time.Sleep(10 * time.Millisecond)
			}
			if !blocked {
				t.Fatal("second transaction never observed waiting in PostgreSQL")
			}
			if rev() != before || price() != originalPrice || count(firstID) != 0 {
				t.Fatal("uncommitted financial effect became visible")
			}
			g.unblock()
			qa05Wait(t, g.done)
			a, b := <-firstResult, <-secondResult
			a.require(t, 200)
			if b.err == nil && (b.code == 500 || b.code == 503) {
				b = send(tc.second, secondPath, headerID, secondFence, secondBody)
			}
			if tc.cancel {
				b.require(t, 200)
				if qa05Data[v.ValuationReceipt](t, b).Status != "COMMITTED" {
					t.Fatal("cancel changed committed terminal state")
				}
			} else if tc.same {
				b.require(t, 200)
				if !bytes.Equal(a.body, b.body) || a.requestID != b.requestID || a.traceID != b.traceID {
					t.Fatal("concurrent same-key replay drift")
				}
			} else {
				b.require(t, 409)
				assertReceipt(secondID, "FENCED")
			}
			assertReceipt(firstID, "COMMITTED")
			wantPrice := "UNAVAILABLE"
			if tc.first == "PUT" {
				wantPrice = "420.00000000"
			}
			if rev() != before+1 || price() != wantPrice || ledger() != baseline {
				t.Fatal("competing transaction changed committed result or ledger")
			}
		})
	}
	// Intentionally append financial transactions in a separate witness; no
	// mutation is made to the original ledger-hash fixture.
	t.Run("position_generation", func(t *testing.T) {
		x := newStage371Harness(t, "QA05 position generation")
		cleanupStage376Valuations(t, x)
		t.Cleanup(func() {
			if _, err := x.db.Exec(`DELETE FROM investment.manual_valuation_command_receipts WHERE portfolio_id=$1`, x.portfolioID); err != nil {
				t.Error(err)
			}
		})
		appendStage376Deposit(t, x, "10000", "2026-01-01")
		appendStage371Trade(t, x, stage371Trade(x.portfolioID, "BUY", "SBER", "10", "100", "2026-01-02"))
		t.Setenv("OPENINVEST_DEV_SUBJECT_ID", x.subjectID)
		p := "/api/v1/portfolios/" + x.portfolioID + "/valuations/SBER"
		st := func() v.ValuationCommandState {
			r := send("GET", p+"/command-state", "", "", "")
			r.require(t, 200)
			return qa05Data[v.ValuationCommandState](t, r)
		}
		old := st().Fence
		oldF, err := v.ParseValuationFence(old)
		if err != nil || oldF.Generation == nil {
			t.Fatal("missing initial generation")
		}
		appendStage371Trade(t, x, stage371Trade(x.portfolioID, "SELL", "SBER", "10", "100", "2026-01-03"))
		closed, err := v.ParseValuationFence(st().Fence)
		if err != nil || closed.Generation != nil || closed.Revision != oldF.Revision {
			t.Fatal("closed generation not fenced")
		}
		appendStage371Trade(t, x, stage371Trade(x.portfolioID, "BUY", "SBER", "10", "100", "2026-01-04"))
		newF, err := v.ParseValuationFence(st().Fence)
		if err != nil || newF.Generation == nil || *newF.Generation == *oldF.Generation || newF.Revision != oldF.Revision {
			t.Fatal("reopened generation not changed")
		}
		var beforeHash, afterHash string
		query := `SELECT md5(coalesce(string_agg(row_to_json(e)::text,E'\n' ORDER BY ledger_sequence,revision),'')) FROM investment.transaction_entries e WHERE portfolio_id=$1`
		if err = x.db.QueryRow(query, x.portfolioID).Scan(&beforeHash); err != nil {
			t.Fatal(err)
		}
		stale := uuid.NewString()
		send("PUT", p, stale, old, qa05Body("999")).require(t, 409)
		r := send("GET", p+"/commands/"+stale, "", "", "")
		r.require(t, 200)
		if qa05Data[v.ValuationReceipt](t, r).Status != "FENCED" {
			t.Fatal("old generation was not fenced")
		}
		send("PUT", p, uuid.NewString(), st().Fence, qa05Body("175")).require(t, 200)
		f1, err := v.ParseValuationFence(st().Fence)
		if err != nil || f1.Revision != newF.Revision+1 || f1.Generation == nil || *f1.Generation != *newF.Generation {
			t.Fatal("new generation commit mismatch")
		}
		if err = x.db.QueryRow(query, x.portfolioID).Scan(&afterHash); err != nil || beforeHash != afterHash {
			t.Fatal("valuation modified new generation ledger")
		}
	})
	t.Run("signed_identity", func(t *testing.T) {
		// The signed witness must exercise the real least-privilege runtime,
		// not the migration owner. The owner is used only for verification.
		runtimeURL := os.Getenv("OPENINVEST_DATABASE_RUNTIME_TEST_URL")
		if runtimeURL == "" {
			t.Fatal("QA05 disposable runtime role is required")
		}
		ownerDSN, err := urlpkg.Parse(url)
		if err != nil {
			t.Fatal(err)
		}
		runtimeDSN, err := urlpkg.Parse(runtimeURL)
		if err != nil || runtimeDSN.Host != ownerDSN.Host || runtimeDSN.Path != ownerDSN.Path || runtimeDSN.RawQuery != ownerDSN.RawQuery {
			t.Fatal("runtime must target the same disposable database as owner")
		}
		roleDB, err := sql.Open("pgx", runtimeURL)
		if err != nil {
			t.Fatal(err)
		}
		defer roleDB.Close()
		var name, role string
		if err = roleDB.QueryRow(`SELECT current_database(),session_user`).Scan(&name, &role); err != nil || name != "openinvest_qa05_disposable" || role != "qa05_runtime_login" {
			t.Fatal("wrong runtime fixture identity")
		}
		runtimeStore, err := postgres.OpenRuntime(runtimeURL)
		if err != nil {
			t.Fatal(err)
		}
		defer runtimeStore.Close()
		if err = runtimeStore.Stage376Ready(ctx); err != nil {
			t.Fatal(err)
		}
		for _, q := range []string{
			`UPDATE investment.manual_valuation_command_receipts SET terminal_state=terminal_state WHERE false`,
			`DELETE FROM investment.manual_valuation_command_receipts WHERE false`,
			`INSERT INTO investment.manual_valuation_cutover SELECT * FROM investment.manual_valuation_cutover WHERE false`,
			`UPDATE investment.manual_valuation_cutover SET singleton=singleton WHERE false`,
			`DELETE FROM investment.manual_valuation_cutover WHERE false`,
		} {
			if _, err = roleDB.Exec(q); err == nil || !strings.Contains(err.Error(), "SQLSTATE 42501") {
				t.Fatalf("unexpected privilege result for %s: %v", q, err)
			}
		}
		service, err := auth.NewService(runtimeStore, nil, auth.Config{AccessTokenSecret: []byte("qa05-disposable-test-signing-key-32-bytes")})
		if err != nil {
			t.Fatal(err)
		}
		fin := v.NewService(runtimeStore, v.SystemClock{})
		app, err := httpapi.NewReplay(fin, service, []byte("qa05-disposable-test-import-key-32-bytes"))
		if err != nil {
			t.Fatal(err)
		}
		url, stop := qa05Listen(t, app)
		defer stop()
		register := func() auth.AuthResult {
			a, err := service.Register(ctx, auth.RegistrationRequest{Email: "qa05-" + uuid.NewString() + "@example.test", Password: "synthetic-qa05-password-2026", Language: "en", Theme: "system", Timezone: "UTC"})
			if err != nil {
				t.Fatal(err)
			}
			return a
		}
		u, other := register(), register()
		if u.User.ID == u.User.InvestmentSubjectID {
			t.Fatal("distinct identity fixture required")
		}
		portfolio, err := fin.CreatePortfolio(ctx, v.RequestContext{}, u.User.InvestmentSubjectID, uuid.NewString(), "/api/v1/portfolios", v.CreatePortfolioRequest{Name: "QA05 signed witness", BaseCurrency: v.RUB})
		if err != nil {
			t.Fatal(err)
		}
		x := stage371Harness{ctx: ctx, db: h.db, service: fin, subjectID: u.User.InvestmentSubjectID, portfolioID: portfolio.ID}
		appendStage376Deposit(t, x, "10000", "2026-01-01")
		appendStage371Trade(t, x, stage371Trade(x.portfolioID, "BUY", "SBER", "10", "100", "2026-01-02"))
		p := "/api/v1/portfolios/" + portfolio.ID + "/valuations/SBER"
		call := func(token, method, path, id, fence, body string) qa05HTTPResult {
			return qa05SendToken(ctx, url, method, path, id, fence, body, token)
		}
		token := u.Session.AccessToken
		foreign := other.Session.AccessToken
		r := call(token, "GET", p+"/command-state", "", "", "")
		r.require(t, 200)
		st := qa05Data[v.ValuationCommandState](t, r)
		cid := uuid.NewString()
		call(token, "PUT", p, cid, st.Fence, qa05Body("125")).require(t, 200)
		r = call(token, "GET", p+"/commands/"+cid, "", "", "")
		r.require(t, 200)
		receipt := qa05Data[v.ValuationReceipt](t, r)
		want, err := v.ValuationIntentHash(v.ValuationCommand{SubjectID: u.User.InvestmentSubjectID, PublicUserID: u.User.ID, PortfolioID: portfolio.ID, Method: "PUT", Fence: st.Fence, Request: v.ManualValuationRequest{Price: v.Money{Amount: decimal.Must("125"), Currency: v.RUB}, AsOfDate: "2026-01-04"}}, st.AssetID)
		if err != nil || receipt.IntentHash != want || receipt.Status != "COMMITTED" {
			t.Fatal("public UUID digest mismatch")
		}
		var n int
		if err = h.db.QueryRow(`SELECT count(*) FROM investment.manual_valuation_command_receipts WHERE principal_id=$1 AND command_id=$2`, u.User.InvestmentSubjectID, cid).Scan(&n); err != nil || n != 1 {
			t.Fatal("financial principal mismatch")
		}
		appendStage371Trade(t, x, stage371Trade(x.portfolioID, "BUY", "GAZP", "10", "100", "2026-01-03"))
		otherAsset := strings.TrimSuffix(p, "SBER") + "GAZP"
		call(token, "GET", otherAsset+"/commands/"+cid, "", "", "").require(t, 409)
		call(token, "PUT", otherAsset, cid, st.Fence, qa05Body("125")).require(t, 409)
		otherPortfolio, err := fin.CreatePortfolio(ctx, v.RequestContext{}, u.User.InvestmentSubjectID, uuid.NewString(), "/api/v1/portfolios", v.CreatePortfolioRequest{Name: "QA05 second owned scope", BaseCurrency: v.RUB})
		if err != nil {
			t.Fatal(err)
		}
		otherPath := "/api/v1/portfolios/" + otherPortfolio.ID + "/valuations/SBER"
		call(token, "GET", otherPath+"/commands/"+cid, "", "", "").require(t, 409)
		call(token, "PUT", otherPath, cid, st.Fence, qa05Body("125")).require(t, 409)
		call(foreign, "GET", p+"/command-state", "", "", "").require(t, 404)
		call(foreign, "GET", p+"/commands/"+cid, "", "", "").require(t, 404)
		call(foreign, "PUT", p, uuid.NewString(), st.Fence, qa05Body("999")).require(t, 404)
		call(foreign, "DELETE", p, uuid.NewString(), st.Fence, "").require(t, 404)
		cb, err := json.Marshal(map[string]string{"method": "PUT", "baseFence": st.Fence, "intentHash": want})
		if err != nil {
			t.Fatal(err)
		}
		call(foreign, "POST", p+"/commands/"+cid+"/cancel", "", "", string(cb)).require(t, 404)
		call(token, "POST", p+"/commands/"+cid+"/cancel", "", "", string(cb)).require(t, 200)
		call("", "GET", p+"/command-state", "", "", "").require(t, 401)
		call("invalid-token", "GET", p+"/commands/"+cid, "", "", "").require(t, 401)
	})
}
