package main

// A narrow, reviewed-candidate profile for the single QA05 migration pair. It
// does not generalize the frozen v1 SQL grammar to procedural SQL, composite
// constraints or partial indexes. The exact bytes are required independently
// of the manifest, so editing SQL and regenerating its manifest cannot bypass
// this boundary. Any new profile or changed bytes need separate policy review.
const (
	qa05MigrationID   = "000016"
	qa05MigrationName = "qa05_manual_valuation_commands"
	qa05UpSHA         = "cd0a20c5c96aa82f97a37c956c826d973fc44ee5e7e3df2e384d870c51224de7"
	qa05DownSHA       = "af50f0f105a2b534be99e77648afeafd0aa6c88d60f813ce8fe4e0b06dd4c2d2"
)

func qa05MigrationEffects(p pair, m *EnforcedMigration) ([]effect, []effect, error) {
	bad := func(detail string) ([]effect, []effect, error) {
		return nil, nil, verr("MIG012_STATEMENT_CLASS", "R048", "QA05 exact profile: "+detail)
	}
	if p.id != qa05MigrationID || p.name != qa05MigrationName || m.ID != p.id || m.Name != p.name || hashBytes(p.up) != qa05UpSHA || hashBytes(p.down) != qa05DownSHA {
		return bad("migration identity or byte hash mismatch")
	}
	if m.UpTransactionMode != "transactional" || m.DownTransactionMode != "transactional" || m.UpExecution == nil || m.DownExecution == nil {
		return bad("transactional framing required")
	}
	up, err := scanSQL(p.up)
	if err != nil {
		return nil, nil, err
	}
	down, err := scanSQL(p.down)
	if err != nil {
		return nil, nil, err
	}
	frame := func(s []statement, n int, meta *ExecutionMetadata) bool {
		return len(s) == n && isSimple(s[0], "BEGIN") && isSimple(s[n-1], "COMMIT") && isTimeout(s[1], true, "lock_timeout", int64(meta.LockTimeout)) && isTimeout(s[2], true, "statement_timeout", int64(meta.StatementTimeout))
	}
	// DOWN has exactly two additional non-DDL statements: ACCESS EXCLUSIVE
	// locks on both new relations and the nonempty/attested refusal guard.
	// Their byte identity is bound by qa05DownSHA; neither is optional.
	if !frame(up, 7, m.UpExecution) || !frame(down, 9, m.DownExecution) {
		return bad("statement count or timeout mismatch")
	}
	ups := []effect{
		{class: "create_table", key: "table:investment.manual_valuation_command_receipts", schema: "investment", minRisk: 2, stmtSHA: hashBytes(up[3].raw)},
		{class: "create_unique_index", key: "index:investment.manual_valuation_command_revision_uidx", schema: "investment", minRisk: 2, stmtSHA: hashBytes(up[4].raw)},
		{class: "create_table", key: "table:investment.manual_valuation_cutover", schema: "investment", minRisk: 2, stmtSHA: hashBytes(up[5].raw)},
	}
	var downs []effect
	for _, s := range down[5:8] {
		e, err := parseDownDDL(s)
		if err != nil {
			return nil, nil, err
		}
		downs = append(downs, e)
	}
	// Common validator still verifies exact reverse ordering, DDL impact,
	// minimum risk, dependencies, authority references, ownership and rollout.
	return ups, downs, nil
}
