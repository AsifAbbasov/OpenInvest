#!/usr/bin/env python3
"""Read-only: Go routes.go <> approved CSV <> staged Next route-policy parity."""
import argparse
import csv
import pathlib
import re
import sys
from collections import Counter

EXPECTED_CATEGORIES = {"ALLOW-R": 9, "ALLOW-S": 4, "DENY-F": 11, "DENY-A": 3, "DENY-U": 2, "INTERNAL": 2}
GO_PATTERN = re.compile(r'app\.(Get|Post|Put|Patch|Delete)\("([^"\r\n]+)"')
TS_PATTERN = re.compile(r'\{ method:"(GET|POST|PUT|PATCH|DELETE)", template:"([^"\n]+)", category:"([A-Z-]+)"')

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('--repo-root',default='.')
    parser.add_argument('--go-routes',default=None,help='Optional pinned routes.go snapshot for offline verification')
    args=parser.parse_args()
    root=pathlib.Path(args.repo_root).resolve()
    go_file=pathlib.Path(args.go_routes) if args.go_routes else root/'backend-go/internal/httpapi/routes.go'
    policy_file=root/'frontend-next/src/features/demo/serverRoutePolicy.ts'
    matrix_file=root/'frontend-next/tests/fixtures/demo-route-policy.csv'
    go=go_file.read_text(encoding='utf8')
    policy=policy_file.read_text(encoding='utf8')
    with matrix_file.open(newline='',encoding='utf8') as h:
        csv_rows=list(csv.DictReader(h))
    from_go=[(method.upper(), route) for method,route in GO_PATTERN.findall(go)]
    from_ts=[(method,path,category) for method,path,category in TS_PATTERN.findall(policy)]
    from_csv=[(row['http_method'],row['full_path_template'],row['policy_category']) for row in csv_rows]
    go_set=set(from_go);ts_pairs={(m,p) for m,p,_ in from_ts};csv_pairs={(m,p) for m,p,_ in from_csv}
    errors=[]
    if len(from_go)!=31 or len(go_set)!=31:errors.append(f'Go count/duplicates: {len(from_go)} unique {len(go_set)}')
    if len(from_ts)!=31 or len(ts_pairs)!=31:errors.append(f'policy count/duplicates: {len(from_ts)} unique {len(ts_pairs)}')
    if len(from_csv)!=31 or len(csv_pairs)!=31:errors.append(f'CSV count/duplicates: {len(from_csv)} unique {len(csv_pairs)}')
    if go_set!=ts_pairs:errors.append(f'policy vs Go difference: {sorted(go_set^ts_pairs)}')
    if go_set!=csv_pairs:errors.append(f'CSV vs Go difference: {sorted(go_set^csv_pairs)}')
    if from_csv!=from_ts:errors.append('CSV/TS route/category ordering or values differ')
    if Counter(cat for _,_,cat in from_csv)!=EXPECTED_CATEGORIES:errors.append('policy categories do not match frozen distribution')
    if any('`' in row['full_path_template'] for row in csv_rows):errors.append('malformed backtick in CSV path')
    print(f'REGISTERED_GO_ROUTES={len(from_go)}')
    print(f'CSV_ROUTES={len(from_csv)}')
    print(f'NEXT_POLICY_ROUTES={len(from_ts)}')
    print(f'MATCHED_EXACT={len(go_set & csv_pairs & ts_pairs)}/31')
    print(f'DUPLICATES={len(from_go)-len(go_set)+len(from_csv)-len(csv_pairs)+len(from_ts)-len(ts_pairs)}')
    print(f'INVALID_CATEGORIES={sum(cat not in EXPECTED_CATEGORIES for _,_,cat in from_csv)}')
    print(f'ENDPOINT_MATRIX_VALID={"YES" if not errors else "NO"}')
    for error in errors:print('ERROR='+error)
    return 0 if not errors else 1

if __name__=='__main__':sys.exit(main())
