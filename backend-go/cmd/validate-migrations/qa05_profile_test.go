package main

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"
)

func qa05Fixture(t *testing.T) (pair, EnforcedMigration) {
	t.Helper()
	root, err := repoRoot()
	if err != nil {
		t.Fatal(err)
	}
	m := loadManifestT(t, root)
	for _, e := range m.Enforced {
		if e.ID != qa05MigrationID {
			continue
		}
		u, err := os.ReadFile(filepath.Join(root, migrationsRel, e.ID+"_"+e.Name+".up.sql"))
		if err != nil {
			t.Fatal(err)
		}
		d, err := os.ReadFile(filepath.Join(root, migrationsRel, e.ID+"_"+e.Name+".down.sql"))
		if err != nil {
			t.Fatal(err)
		}
		return pair{id: e.ID, name: e.Name, up: u, down: d}, e
	}
	t.Fatal("QA05 migration absent")
	return pair{}, EnforcedMigration{}
}
func TestQA05ExactMigrationProfile(t *testing.T) {
	p, m := qa05Fixture(t)
	up, down, err := qa05MigrationEffects(p, &m)
	if err != nil {
		t.Fatal(err)
	}
	if len(up) != 3 || len(down) != 3 {
		t.Fatal("wrong effect count")
	}
	for i := range up {
		if !inverseMatches(up[i], down[len(down)-1-i]) {
			t.Fatal("noninverse")
		}
	}
	if err := validateImpact(m.UpImpact, up); err != nil {
		t.Fatal(err)
	}
	if err := validateImpact(m.DownImpact, down); err != nil {
		t.Fatal(err)
	}
}
func TestQA05ExactMigrationProfileRejectsMutants(t *testing.T) {
	p, m := qa05Fixture(t)
	for _, c := range []struct {
		name     string
		up       bool
		old, new string
	}{
		{"weaken_hash", true, "octet_length(request_hash) = 32", "octet_length(request_hash) > 0"},
		{"remove_unique", true, "CREATE UNIQUE INDEX", "CREATE INDEX"},
		{"different_table", true, "investment.manual_valuation_cutover", "investment.some_other_table"},
		{"remove_lock", false, "ACCESS EXCLUSIVE", "ACCESS SHARE"},
		{"remove_guard", false, "OR EXISTS (SELECT 1 FROM investment.manual_valuation_command_receipts)", "OR FALSE"},
		{"arbitrary_DO", false, "RAISE EXCEPTION", "RAISE NOTICE"},
		{"extra_DML", true, "COMMIT;", "DELETE FROM investment.transaction_entries;\nCOMMIT;"},
	} {
		t.Run(c.name, func(t *testing.T) {
			q, n := p, m
			if c.up {
				q.up = bytes.ReplaceAll(q.up, []byte(c.old), []byte(c.new))
				if bytes.Equal(q.up, p.up) {
					t.Fatal("mutation not applied")
				}
				n.UpSHA = hashBytes(q.up)
			} else {
				q.down = bytes.ReplaceAll(q.down, []byte(c.old), []byte(c.new))
				if bytes.Equal(q.down, p.down) {
					t.Fatal("mutation not applied")
				}
				n.DownSHA = hashBytes(q.down)
			}
			if _, _, err := qa05MigrationEffects(q, &n); err == nil {
				t.Fatal("mutant admitted despite rewritten manifest hash")
			}
		})
	}
	q, n := p, m
	q.id = "000017"
	n.ID = q.id
	if _, _, err := qa05MigrationEffects(q, &n); err == nil {
		t.Fatal("profile not bound to migration ID")
	}
	q, n = p, m
	q.name = "unrelated"
	n.Name = q.name
	if _, _, err := qa05MigrationEffects(q, &n); err == nil {
		t.Fatal("profile not bound to migration name")
	}
	q, n = p, m
	v := *m.UpExecution
	v.LockTimeout++
	n.UpExecution = &v
	if _, _, err := qa05MigrationEffects(q, &n); err == nil {
		t.Fatal("wrong timeout metadata accepted")
	}
	// Ordinary migrations do not acquire any new DO/partial-index permission.
	st := &upState{created: map[string]map[string]sqlType{}, added: map[string]sqlType{}}
	if _, err := directionEffects(p.up, m.UpTransactionMode, m.UpExecution, true, st); err == nil {
		t.Fatal("generic SQL grammar broadened")
	}
	if _, err := directionEffects(p.down, m.DownTransactionMode, m.DownExecution, false, st); err == nil {
		t.Fatal("generic DOWN grammar broadened")
	}
}
