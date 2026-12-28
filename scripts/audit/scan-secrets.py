#!/usr/bin/env python3
"""Pinned local-only secret scan. Never publish raw scanner output or matches."""
import argparse
import csv
import hashlib
import io
import json
import os
from pathlib import Path
import platform
import re
import secrets
import shutil
import subprocess
import sys
import tarfile
import tempfile
import tomllib

VERSION = '8.30.1'
MODULE = 'github.com/zricethezav/gitleaks/v8'
GO_VERSION = 'go1.26.12'
ASSETS = {
    ('Linux', 'x86_64'): ('linux_x64', '551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb'),
    ('Darwin', 'arm64'): ('darwin_arm64', 'b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5'),
    ('Darwin', 'x86_64'): ('darwin_x64', 'dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709'),
}
CONFIG_BLOB = '256f64790ea6d954f0041024be2938089ae1e7a7'
LEAK_EXIT = 42
FIELDS = ['id', 'scan', 'classification', 'path', 'line', 'end_line', 'commit', 'blob', 'rule', 'reason', 'impact', 'action', 'remediation']

class Blocked(Exception):
    pass

def execute(args, cwd=None, timeout=1800):
    return subprocess.run(args, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=timeout, check=False)

def git(repo, *args):
    r = execute(['git', '-C', str(repo), *args])
    if r.returncode:
        raise Blocked('git_' + args[0])
    return r.stdout

class TransportUnavailable(Blocked):
    pass

def download(url, limit, tmp, label, attempts):
    # Use the system TLS trust store through curl. Never bypass certificate verification.
    destination = tmp / (label + '.download')
    if not shutil.which('curl'):
        attempts.append({'stage': label, 'method': 'curl', 'status': 'unavailable'})
        raise TransportUnavailable(label + '_curl_unavailable')
    try:
        r = execute(['curl', '--disable', '--proto', '=https', '--proto-redir', '=https',
                     '--fail', '--location', '--silent', '--show-error', '--connect-timeout', '20',
                     '--max-time', '120', '--max-filesize', str(limit), '--output', str(destination), url], timeout=135)
    except (OSError, subprocess.TimeoutExpired):
        attempts.append({'stage': label, 'method': 'curl', 'status': 'execution_error'})
        raise TransportUnavailable(label + '_curl_error')
    if r.returncode:
        attempts.append({'stage': label, 'method': 'curl', 'status': 'transport_error', 'exit': r.returncode})
        destination.unlink(missing_ok=True)
        # Oversized responses are policy failures, not a reason to switch sources.
        if r.returncode == 63:
            raise Blocked(label + '_download_size')
        raise TransportUnavailable(label + '_curl_transport')
    if not destination.is_file() or destination.stat().st_size > limit:
        raise Blocked(label + '_download_size')
    data = destination.read_bytes()
    destination.unlink()
    attempts.append({'stage': label, 'method': 'curl', 'status': 'downloaded'})
    return data

def go_command(tmp, args, attempts, label, timeout=900):
    if not shutil.which('go'):
        attempts.append({'stage': label, 'method': 'go', 'status': 'unavailable'})
        raise Blocked(label + '_go_unavailable')
    # Do not inherit local overrides that disable the public module checksum database.
    env = dict(os.environ, GOTOOLCHAIN=GO_VERSION, GOWORK='off', GOENV='off', GOFLAGS='',
               GOPROXY='https://proxy.golang.org', GOSUMDB='sum.golang.org', GONOSUMDB='',
               GOPRIVATE='', GONOPROXY='', GOINSECURE='', GOBIN=str(tmp), CGO_ENABLED='0')
    for name in ('GOOS', 'GOARCH', 'GOAMD64', 'GOARM64', 'GOEXPERIMENT'):
        env.pop(name, None)
    try:
        r = subprocess.run(['go', *args], cwd=tmp, env=env, stdout=subprocess.PIPE,
                           stderr=subprocess.PIPE, timeout=timeout, check=False)
    except (OSError, subprocess.TimeoutExpired):
        attempts.append({'stage': label, 'method': 'go', 'status': 'execution_error'})
        raise Blocked(label + '_go_execution')
    attempts.append({'stage': label, 'method': 'go', 'status': 'completed' if r.returncode == 0 else 'failed', 'exit': r.returncode})
    if r.returncode:
        raise Blocked(label + '_go_failed')
    return r.stdout

def verified_module(tmp, attempts):
    version = go_command(tmp, ['version'], attempts, 'go_toolchain', 120).decode()
    if not re.search(r'\b' + re.escape(GO_VERSION) + r'\b', version):
        raise Blocked('go_toolchain_identity')
    raw = go_command(tmp, ['mod', 'download', '-json', MODULE + '@v' + VERSION], attempts, 'go_module_download')
    meta = json.loads(raw)
    if (meta.get('Path') != MODULE or meta.get('Version') != 'v' + VERSION or meta.get('Error') or
            not re.fullmatch(r'h1:[A-Za-z0-9+/]{43}=', meta.get('Sum', '')) or
            not re.fullmatch(r'h1:[A-Za-z0-9+/]{43}=', meta.get('GoModSum', ''))):
        raise Blocked('go_module_identity')
    path = Path(meta['Dir']) / 'config/gitleaks.toml'
    if not path.is_file() or path.stat().st_size > 1_000_000:
        raise Blocked('go_module_config')
    return meta, path.read_bytes()

def source_binary(tmp, attempts, meta):
    go_command(tmp, ['install', '-tags=gore2regex',
                     '-ldflags=-s -w -X=' + MODULE + '/version.Version=' + VERSION,
                     MODULE + '@v' + VERSION], attempts, 'go_scanner_build', 1800)
    binary = tmp / 'gitleaks'
    if not binary.is_file() or binary.is_symlink():
        raise Blocked('go_scanner_missing')
    info = go_command(tmp, ['version', '-m', str(binary)], attempts, 'go_scanner_build_info', 120).decode().splitlines()
    fields = [l.strip().split('\t') for l in info[1:]]
    if ['path', MODULE] not in fields or ['mod', MODULE, 'v' + VERSION, meta['Sum']] not in fields:
        raise Blocked('go_scanner_build_identity')
    return binary

def strict_config(raw):
    """Remove path exclusions only; preserve all detection rules and remaining allowlists."""
    import copy
    expected = copy.deepcopy(tomllib.loads(raw))
    global_allow = expected['allowlist']
    count = len(global_allow.pop('paths'))
    removed = 0
    for rule in expected['rules']:
        if 'allowlists' in rule:
            prior = rule['allowlists']
            remaining = [a for a in prior if 'paths' not in a]
            removed += len(prior) - len(remaining)
            if remaining:
                rule['allowlists'] = remaining
            else:
                del rule['allowlists']
    sections = re.split(r'(?m)(?=^\[{1,2}[A-Za-z0-9_.-]+\]{1,2}\s*$)', raw)
    result = []
    for part in sections:
        if part.startswith('[allowlist]'):
            part, n = re.subn(r'(?ms)^paths\s*=\s*\[.*?^\]\s*\n', '', part, count=1)
            if n != 1:
                raise Blocked('config_global_paths')
        elif part.startswith('[[rules.allowlists]]') and re.search(r'(?m)^paths\s*=', part):
            # Removing the entire path-scoped exception avoids broadening AND conditions.
            continue
        result.append(part)
    strict = ''.join(result)
    if tomllib.loads(strict) != expected:
        raise Blocked('config_semantic_comparison')
    return strict, {'global_path_patterns_removed': count, 'rule_path_allowlists_removed': removed, 'rules': len(expected['rules'])}

def setup(tmp, attempts=None):
    if attempts is None:
        attempts = []
    key = (platform.system(), platform.machine())
    if key not in ASSETS:
        raise Blocked('unsupported_platform')
    asset, digest = ASSETS[key]
    binary = tmp / 'gitleaks'
    meta = None
    module_config = None
    provenance = {}
    try:
        data = download(f'https://github.com/gitleaks/gitleaks/releases/download/v{VERSION}/gitleaks_{VERSION}_{asset}.tar.gz', 50_000_000, tmp, 'release', attempts)
    except TransportUnavailable:
        # Network-only fallback, never a fallback for mismatching hashes or a corrupt binary.
        meta, module_config = verified_module(tmp, attempts)
        binary = source_binary(tmp, attempts, meta)
        provenance = {'installation': 'go_module_build', 'module': MODULE, 'module_version': meta['Version'],
                      'module_sum': meta['Sum'], 'go_mod_sum': meta['GoModSum'], 'go_toolchain': GO_VERSION,
                      'checksum_database': 'sum.golang.org', 'build_tags': 'gore2regex'}
    else:
        if hashlib.sha256(data).hexdigest() != digest:
            raise Blocked('scanner_checksum')
        with tarfile.open(fileobj=io.BytesIO(data), mode='r:gz') as tf:
            member = tf.getmember('gitleaks')
            if not member.isfile() or member.size > 100_000_000:
                raise Blocked('scanner_archive')
            binary.write_bytes(tf.extractfile(member).read())
        provenance = {'installation': 'upstream_release', 'release_archive_sha256': digest}
    binary.chmod(0o700)
    v = execute([str(binary), 'version'], timeout=30)
    if v.returncode or v.stdout.decode().strip().lstrip('v') != VERSION:
        raise Blocked('scanner_version')
    if module_config is not None:
        config_raw = module_config
        config_source = 'go_module'
    else:
        try:
            config_raw = download(f'https://raw.githubusercontent.com/gitleaks/gitleaks/v{VERSION}/config/gitleaks.toml', 1_000_000, tmp, 'rules', attempts)
            config_source = 'upstream_raw'
        except TransportUnavailable:
            _, config_raw = verified_module(tmp, attempts)
            config_source = 'go_module'
    if hashlib.sha1(b'blob ' + str(len(config_raw)).encode() + b'\0' + config_raw).hexdigest() != CONFIG_BLOB:
        raise Blocked('rules_checksum')
    strict, coverage = strict_config(config_raw.decode())
    config = tmp / 'rules.toml'; config.write_text(strict)
    ignore = tmp / 'empty.ignore'; ignore.write_text('')
    coverage.update({'version': VERSION, 'binary_sha256': hashlib.sha256(binary.read_bytes()).hexdigest(),
                     **provenance, 'config_source': config_source, 'upstream_config_blob': CONFIG_BLOB,
                     'strict_config_sha256': hashlib.sha256(config.read_bytes()).hexdigest(),
                     'archive_depth': 3, 'decode_depth': 2, 'inline_allow_comments': 'disabled',
                     'repository_ignore_file': 'presence rejected', 'remaining_rule_content_allowlists': 'upstream'})
    return binary, config, ignore, coverage

def safe_path(s):
    # Do not publish control characters or token-like filenames.
    if not isinstance(s, str) or len(s) > 1000 or re.search(r'[^\x20-\x7e]', s) or re.search(r'(?:gh[pousr]_|github_pat_|AKIA|xox[baprs]-|sk-[A-Za-z0-9])', s):
        return 'PATH_REDACTED_SHA256_' + hashlib.sha256(str(s).encode()).hexdigest()
    return s

def findings(rows, label, target, mapping=None):
    output = []
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get('File'), str) or not isinstance(row.get('RuleID'), str):
            raise Blocked('report_schema')
        file = row['File']
        prefix = str(target) + os.sep
        if file.startswith(prefix): file = file[len(prefix):]
        blob = ''
        if mapping is not None:
            # Object snapshots are <blob>/<basename>. Map back to first path from rev-list.
            m = re.match(r'^([0-9a-f]{40})/', file)
            if not m or m[1] not in mapping:
                raise Blocked('object_finding_path')
            blob = m[1]; file = mapping[blob]
        rule = row['RuleID']
        if not re.fullmatch(r'[A-Za-z0-9_-]{1,120}', rule): raise Blocked('rule_id')
        commit = row.get('Commit', '')
        if not re.fullmatch(r'(?:[0-9a-f]{40})?', commit): raise Blocked('commit_id')
        line = row.get('StartLine'); end = row.get('EndLine')
        if type(line) is not int or type(end) is not int or line < 0 or end < line: raise Blocked('line_range')
        identity = hashlib.sha256(json.dumps([label, file, line, end, commit, blob, rule], ensure_ascii=True).encode()).hexdigest()[:24]
        output.append(dict(id=identity, scan=label, classification='UNRESOLVED', path=safe_path(file), line=line,
                           end_line=end, commit=commit, blob=blob, rule=rule, reason='Manual contextual classification required',
                           impact='Potential credential exposure; not confirmed', action='Review context without testing credential', remediation='OPEN'))
    return output

def scan(tool, target, mode, label, log_opts=None, mapping=None):
    binary, config, ignore, _ = tool
    if (target / '.gitleaksignore').exists():
        raise Blocked('unreviewed_repository_ignore')
    # Raw report and diagnostics remain private and are deleted regardless of outcome.
    with tempfile.TemporaryDirectory(prefix='report-', dir=binary.parent) as d:
        report = Path(d) / 'report.json'
        args = [str(binary), mode, str(target), '--config', str(config), '--gitleaks-ignore-path', str(ignore),
                '--ignore-gitleaks-allow', '--redact=100', '--no-banner', '--exit-code', str(LEAK_EXIT),
                '--max-archive-depth', '3', '--max-decode-depth', '2', '--report-format', 'json', '--report-path', str(report)]
        if log_opts: args += ['--log-opts', log_opts]
        r = execute(args, timeout=3600)
        if r.returncode not in (0, LEAK_EXIT) or re.search(rb'(?:\bERR\b|\bFTL\b|\bERROR\b)', r.stderr):
            return {'scan': label, 'status': 'BLOCKED', 'exit': r.returncode, 'reason': 'scanner execution error'}, []
        # Gitleaks may write JSON null for a successful empty result.
        if not report.is_file():
            return {'scan': label, 'status': 'BLOCKED', 'exit': r.returncode, 'reason': 'missing report'}, []
        data = json.loads(report.read_text())
        if data is None: data = []
        if not isinstance(data, list) or bool(data) != (r.returncode == LEAK_EXIT):
            return {'scan': label, 'status': 'BLOCKED', 'exit': r.returncode, 'reason': 'report/exit mismatch'}, []
        rows = findings(data, label, target, mapping)
        return {'scan': label, 'status': 'FINDINGS' if rows else 'PASS', 'exit': r.returncode, 'findings': len(rows)}, rows

REVIEWED_CLASSES = frozenset(('TEST_FIXTURE', 'DOCUMENTATION_EXAMPLE', 'FALSE_POSITIVE', 'LOCAL_DEVELOPMENT_PLACEHOLDER'))


def git_blob_id(data):
    return hashlib.sha1(b'blob ' + str(len(data)).encode() + b'\0' + data).hexdigest()


def load_reviewed_policy(path, tool):
    """A reviewed inventory, not a scanner allowlist. Raw findings remain reportable."""
    raw = json.loads(path.read_text())
    if (not isinstance(raw, dict) or raw.get('schema') != 1 or
            raw.get('scanner_version') != tool.get('version') or
            raw.get('strict_config_sha256') != tool.get('strict_config_sha256') or
            not isinstance(raw.get('entries'), list)):
        raise Blocked('reviewed_policy_identity')
    entries = {}
    for entry in raw['entries']:
        if not isinstance(entry, dict): raise Blocked('reviewed_policy_schema')
        path = entry.get('path', '')
        if (not isinstance(path, str) or not path or Path(path).is_absolute() or
                '..' in Path(path).parts or safe_path(path) != path or
                not re.fullmatch(r'[0-9a-f]{40}', str(entry.get('blob', ''))) or
                not re.fullmatch(r'[A-Za-z0-9_-]{1,120}', str(entry.get('rule', ''))) or
                type(entry.get('line')) is not int or entry['line'] < 1 or
                type(entry.get('end_line')) is not int or entry['end_line'] < entry['line'] or
                type(entry.get('max_matches')) is not int or entry['max_matches'] < 1 or
                entry.get('classification') not in REVIEWED_CLASSES or
                not isinstance(entry.get('reason'), str) or not entry['reason']):
            raise Blocked('reviewed_policy_entry')
        key = (entry['blob'], path, entry['line'], entry['end_line'], entry['rule'])
        if key in entries: raise Blocked('reviewed_policy_duplicate')
        entries[key] = entry
    return entries


def finding_blob(row, current, repo):
    path = row['path']
    rel = Path(path)
    if rel.is_absolute() or '..' in rel.parts or safe_path(path) != path or path.startswith('PATH_REDACTED_'):
        return None
    if row['scan'] == 'current':
        f = current / rel
        if not f.is_file() or f.is_symlink() or not f.resolve().is_relative_to(current.resolve()): return None
        return git_blob_id(f.read_bytes())
    if row['scan'] == 'history':
        commit = row['commit']
        if not re.fullmatch(r'[0-9a-f]{40}', commit): return None
        try:
            # Both object ID and path are passed as arguments, never interpolated into a shell.
            oid = git(repo, 'rev-parse', '--verify', commit + ':' + path).decode().strip()
            if not re.fullmatch(r'[0-9a-f]{40}', oid) or git(repo, 'cat-file', '-t', oid).strip() != b'blob': return None
            return oid
        except (Blocked, UnicodeError, OSError, subprocess.TimeoutExpired): return None
    if row['scan'] == 'reachable_blob_sweep':
        return row['blob'] if re.fullmatch(r'[0-9a-f]{40}', row['blob']) else None
    return None


def reconcile_reviewed(result, rows, current, repo, policy):
    from collections import Counter
    # Keep all findings visible. An exact reviewed match is never removed from the raw scan count.
    keys = []
    for row in rows:
        oid = finding_blob(row, current, repo)
        if oid is not None: row['blob'] = oid
        keys.append((oid, row['path'], row['line'], row['end_line'], row['rule']))
    counts = Counter((row['scan'], key) for row, key in zip(rows, keys))
    approved = Counter(); unresolved = Counter()
    for row, key in zip(rows, keys):
        entry = policy.get(key)
        if (entry and counts[(row['scan'], key)] <= entry['max_matches'] and
                not (row['scan'] == 'current' and row['path'] == '.env.example')):
            row.update(classification=entry['classification'], reason=entry['reason'],
                       impact='Reviewed nonsecret context; no external credential established',
                       action='Preserve exact reviewed identity; changed bytes/path/rule require new review',
                       remediation='REVIEWED_NONSECRET')
            approved[row['scan']] += 1
        else:
            unresolved[row['scan']] += 1
    for scan in result['scans']:
        name = scan['scan']; scan['reviewed_nonsecret'] = approved[name]; scan['unresolved'] = unresolved[name]
        if scan['status'] == 'BLOCKED': scan['effective_status'] = 'BLOCKED'
        elif scan.get('findings', 0) != approved[name] + unresolved[name]: scan['effective_status'] = 'BLOCKED'
        else: scan['effective_status'] = 'FINDINGS' if unresolved[name] else 'PASS'
    effective = {s['effective_status'] for s in result['scans']}
    result['raw_overall'] = result['overall']
    result['overall'] = ('BLOCKED' if not effective or 'BLOCKED' in effective else
                         'FINDINGS' if 'FINDINGS' in effective else 'PASS')
    result['reviewed_policy'] = {'entries': len(policy), 'reviewed_nonsecret': sum(approved.values()),
                                 'unresolved': sum(unresolved.values()), 'binding': 'exact blob/path/line/rule/count; no scanner exclusions'}


def selftest(tool, tmp):
    fixture = tmp / 'synthetic'; fixture.mkdir()
    token = 'gh' + 'p_' + ''.join(secrets.SystemRandom().sample('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 36))
    cloud = 'AK' + 'IA' + ''.join(secrets.SystemRandom().sample('ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', 16))
    (fixture / 'fixture.txt').write_text('token = "' + token + '"\ncloud = "' + cloud + '"\n')
    positive, rows = scan(tool, fixture, 'dir', 'synthetic_positive')
    if positive['status'] != 'FINDINGS' or not {'github-pat', 'aws-access-token'}.issubset({r['rule'] for r in rows}) or any(v in json.dumps(rows) for v in (token, cloud)):
        raise Blocked('synthetic_detection')
    (fixture / 'fixture.txt').write_text('token = os.getenv("TOKEN")\n')
    negative, rows = scan(tool, fixture, 'dir', 'synthetic_negative')
    if negative['status'] != 'PASS' or rows:
        raise Blocked('synthetic_negative')
    return {'positive': positive, 'negative': negative, 'synthetic_secret_exported': False}

def tracked_snapshot(repo, dest):
    paths = git(repo, 'ls-files', '-z').split(b'\0')
    count = 0
    for raw in filter(None, paths):
        rel = Path(os.fsdecode(raw)); src = repo / rel
        if rel.is_absolute() or '..' in rel.parts or src.is_symlink() or not src.is_file():
            raise Blocked('unsupported_tracked_file')
        target = dest / rel; target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, target); count += 1
    return count

def history_objects(repo, dest):
    # Every reachable blob, not merely added lines in the Git patch stream.
    records = git(repo, 'rev-list', '--objects', '--all').splitlines()
    mapping = {}
    for line in records:
        sha, _, name = line.partition(b' ')
        if not re.fullmatch(rb'[0-9a-f]{40}', sha): raise Blocked('object_inventory')
        mapping[sha.decode()] = os.fsdecode(name)
    ids = ('\n'.join(mapping) + '\n').encode()
    check = subprocess.run(['git', '-C', str(repo), 'cat-file', '--batch-check'], input=ids, capture_output=True, timeout=1800)
    if check.returncode: raise Blocked('object_batch_check')
    blobs = {}; total = 0
    for line in check.stdout.decode().splitlines():
        sha, kind, size = line.split()
        if sha not in mapping: raise Blocked('object_batch_identity')
        if kind == 'blob': blobs[sha] = mapping[sha]; total += int(size)
    if len(check.stdout.splitlines()) != len(mapping): raise Blocked('object_count')
    if total > 2_000_000_000: raise Blocked('object_sweep_size_limit')
    binary_count = 0
    with tempfile.TemporaryFile() as request:
        request.write(('\n'.join(blobs) + '\n').encode()); request.seek(0)
        with subprocess.Popen(['git', '-C', str(repo), 'cat-file', '--batch'], stdin=request, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as proc:
            try:
                for expected in blobs:
                    header = proc.stdout.readline().decode().split()
                    if len(header) != 3 or header[0] != expected or header[1] != 'blob': raise Blocked('object_read')
                    size = int(header[2]); data = proc.stdout.read(size)
                    if len(data) != size or proc.stdout.read(1) != b'\n': raise Blocked('object_truncated')
                    if hashlib.sha1(b'blob ' + str(size).encode() + b'\0' + data).hexdigest() != expected: raise Blocked('object_hash')
                    name = Path(blobs[expected]).name or 'blob'
                    if name in ('.', '..') or '\0' in name: name = 'blob'
                    folder = dest / expected; folder.mkdir(); (folder / name).write_bytes(data)
                    if b'\0' in data: binary_count += 1
                if proc.wait(timeout=60): raise Blocked('object_batch_exit')
            finally:
                if proc.poll() is None: proc.kill(); proc.wait()
    return blobs, {'reachable_objects': len(mapping), 'unique_blobs': len(blobs), 'blob_bytes': total, 'binary_nul_blobs': binary_count,
                   'scope': 'all reachable objects of cloned refs; dangling/unadvertised remote objects not available'}

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--ci', action='store_true'); parser.add_argument('--full', action='store_true')
    parser.add_argument('--repo', type=Path, default=Path.cwd()); parser.add_argument('--source', type=Path)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    if args.ci == args.full or (args.full and (not args.source or not args.output)):
        parser.error('use --ci or --full --repo MIRROR --source CANDIDATE --output EVIDENCE')
    result = {'scans': [], 'overall': 'BLOCKED', 'setup_attempts': []}; all_rows = []
    try:
        with tempfile.TemporaryDirectory(prefix='openinvest-secret-scan-') as d:
            tmp = Path(d); tool = setup(tmp, result['setup_attempts']); result['tool'] = tool[3]
            result['synthetic'] = selftest(tool, tmp)
            if git(args.repo, 'rev-parse', '--is-shallow-repository').strip() != b'false': raise Blocked('shallow_repository')
            current = tmp / 'tracked'; current.mkdir()
            if args.ci:
                result['current_files'] = tracked_snapshot(args.repo, current)
            else:
                # Caller supplies an isolated, manifest-verified candidate, without Git metadata.
                shutil.copytree(args.source, current, dirs_exist_ok=True)
                result['current_files'] = sum(p.is_file() for p in current.rglob('*'))
            if (current / '.gitleaksignore').exists(): raise Blocked('unreviewed_repository_ignore')
            specs = [(current, 'dir', 'current', None, None)]
            if args.ci and os.environ.get('B02_EVENT') == 'pull_request':
                base = os.environ.get('B02_BASE_SHA', '')
                if not re.fullmatch(r'[0-9a-f]{40}', base): raise Blocked('base_sha')
                git(args.repo, 'cat-file', '-e', base + '^{commit}')
                opts = base + '..HEAD --full-history --diff-merges=first-parent'
            else: opts = '--all --full-history --diff-merges=first-parent'
            result['history_log_opts'] = opts
            result['refs'] = len(git(args.repo, 'for-each-ref', '--format=%(objectname)').splitlines())
            specs.append((args.repo, 'git', 'history', opts, None))
            for target, mode, label, options, mapping in specs:
                try:
                    summary, rows = scan(tool, target, mode, label, options, mapping)
                except Exception as exc:
                    summary, rows = {'scan': label, 'status': 'BLOCKED', 'reason': type(exc).__name__}, []
                result['scans'].append(summary); all_rows.extend(rows)
            if args.full:
                try:
                    git(args.repo, 'fsck', '--full', '--no-reflogs', '--connectivity-only')
                    objects = tmp / 'objects'; objects.mkdir()
                    mapping, coverage = history_objects(args.repo, objects); result['object_coverage'] = coverage
                    summary, rows = scan(tool, objects, 'dir', 'reachable_blob_sweep', mapping=mapping)
                except Exception as exc:
                    summary, rows = {'scan': 'reachable_blob_sweep', 'status': 'BLOCKED', 'reason': type(exc).__name__}, []
                result['scans'].append(summary); all_rows.extend(rows)
            statuses = {s['status'] for s in result['scans']}
            result['overall'] = 'BLOCKED' if 'BLOCKED' in statuses else 'FINDINGS' if 'FINDINGS' in statuses else 'PASS'
            policy_path = current / 'scripts/audit/secret-reviewed-findings.json'
            policy = load_reviewed_policy(policy_path, result['tool'])
            result['reviewed_policy_sha256'] = hashlib.sha256(policy_path.read_bytes()).hexdigest()
            reconcile_reviewed(result, all_rows, current, args.repo, policy)
    except Exception as exc:
        # Exception text can contain file content, URLs or credentials. Export only a controlled reason.
        result['overall'] = 'BLOCKED'
        result['blocker'] = str(exc) if isinstance(exc, Blocked) else type(exc).__name__
    if args.output:
        args.output.mkdir(parents=True, exist_ok=True)
        (args.output / 'R19_SCAN_COVERAGE.json').write_text(json.dumps(result, indent=2) + '\n')
        with (args.output / 'R19_FINDINGS_REDACTED.csv').open('w', newline='') as f:
            writer = csv.DictWriter(f, fieldnames=FIELDS); writer.writeheader(); writer.writerows(all_rows)
    print(json.dumps({'overall': result['overall'], 'scans': result['scans'], 'blocker': result.get('blocker'), 'unresolved': result.get('reviewed_policy', {}).get('unresolved', len(all_rows))}, ensure_ascii=True))
    return 0 if result['overall'] == 'PASS' else LEAK_EXIT if result['overall'] == 'FINDINGS' else 2

if __name__ == '__main__':
    sys.exit(main())
