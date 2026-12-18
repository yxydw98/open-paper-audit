#!/usr/bin/env python3
"""Zero-dependency CLI for OpenAudit Desk (modeled on goldbach-proofs-cli).

Supports Python 3.9+ standard library only.
Stores cached 90-day contributor pass in ~/.open-paper-audit/auth.json (0600).
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, Optional

DEFAULT_SITE = "https://openaudit.tech"
AUTH_PATH = Path.home() / ".open-paper-audit" / "auth.json"
AUDITOR_DIR = Path(__file__).resolve().parent.parent / "auditor"


def http_json(url: str, method: str = "GET", payload: Optional[Dict[str, Any]] = None, token: Optional[str] = None) -> Any:
    headers = {"Accept": "application/json", "User-Agent": "OpenAuditDesk-CLI/0.1"}
    data = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(payload).encode("utf-8")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="ignore")
        raise SystemExit(f"HTTP {exc.code} from {url}: {body}")


def load_token() -> Optional[str]:
    if not AUTH_PATH.exists():
        return None
    try:
        data = json.loads(AUTH_PATH.read_text(encoding="utf-8"))
        return data.get("contributor_pass")
    except Exception:
        return None


def save_token(site: str, handle: str, contributor_pass: str, expires_at: int) -> None:
    AUTH_PATH.parent.mkdir(parents=True, exist_ok=True)
    AUTH_PATH.write_text(
        json.dumps({"site": site, "handle": handle, "contributor_pass": contributor_pass, "expires_at": expires_at}, indent=2),
        encoding="utf-8",
    )
    try:
        os.chmod(AUTH_PATH, 0o600)
    except OSError:
        pass


def cmd_auth(args: argparse.Namespace) -> int:
    site = args.site.rstrip("/")
    if args.method == "gist":
        ch = http_json(f"{site}/api/auth/github/gist/challenge", "POST", {"handle": args.handle})
        print("\n=== GitHub Gist Identity Proof ===")
        print(f"Create a public GitHub Gist named: {ch['filename']}")
        print(f"With exact content:\n\n  {ch['proof_text']}\n")
        gist_url = input("Paste the Gist URL (or 32-hex ID): ").strip()
        res = http_json(f"{site}/api/auth/github/gist/verify", "POST", {"challenge_id": ch["challenge_id"], "gist_url": gist_url})
        save_token(site, res["user"]["handle"], res["contributor_pass"], int(res["expires_at"]))
        print(f"Authenticated as @{res['user']['handle']}. Saved 90-day contributor pass to {AUTH_PATH}")
        return 0

    # Device Flow (Goldbach.tech parity)
    start = http_json(f"{site}/api/auth/github/device/start", "POST", {"handle": args.handle})
    print("\n=== GitHub Device Flow ===")
    print(f"Open: {start['verification_uri']}")
    print(f"Enter code: {start['user_code']}\n")
    interval = max(2, int(start.get("interval", 5)))
    while True:
        time.sleep(interval)
        res = http_json(f"{site}/api/auth/github/device/poll", "POST", {"ticket": start["ticket"]})
        if res.get("state") == "authorized":
            save_token(site, res["user"]["handle"], res["contributor_pass"], int(res["expires_at"]))
            print(f"Authenticated as @{res['user']['handle']}. Saved 90-day contributor pass to {AUTH_PATH}")
            return 0
        sys.stdout.write(".")
        sys.stdout.flush()


def cmd_scan(args: argparse.Namespace) -> int:
    sys.path.insert(0, str(AUDITOR_DIR.parent))
    from auditor.forensic_scan import run_scan

    res = run_scan(doi=args.doi, xlsx_paths=args.xlsx, max_files=args.max_files)
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0


def cmd_submit(args: argparse.Namespace) -> int:
    token = args.token or load_token()
    if not token:
        raise SystemExit("Not authenticated. Run `python3 cli/audit_cli.py auth --method gist --handle <gh>` first.")
    site = args.site.rstrip("/")
    res = http_json(
        f"{site}/api/papers/submit",
        "POST",
        {
            "doi": args.doi,
            "source_channel": args.source,
            "source_url": args.source_url,
            "notes": args.notes,
            "organization": args.org,
            "author": args.author,
            "sync": args.sync,
        },
        token=token,
    )
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0


def cmd_list(args: argparse.Namespace) -> int:
    site = args.site.rstrip("/")
    data = http_json(f"{site}/api/papers")
    items = data.get("items", [])
    print(f"{'ID':>3}  {'STATUS':<14}  {'JOURNAL_STAT':<13}  {'SCORE':>5}  {'DOI':<30}  TITLE")
    print("-" * 110)
    for p in items:
        title = (p.get("title") or "")[:45]
        print(
            f"{p['id']:>3}  {p.get('audit_status',''):<14}  {p.get('journal_status',''):<13}  "
            f"{p.get('consensus_severity',0):>5}  {p.get('doi',''):<30}  {title}"
        )
    return 0


def cmd_show(args: argparse.Namespace) -> int:
    site = args.site.rstrip("/")
    data = http_json(f"{site}/api/papers/{args.id}")
    print(json.dumps(data, ensure_ascii=False, indent=2))
    return 0


def cmd_rankings(args: argparse.Namespace) -> int:
    site = args.site.rstrip("/")
    endpoint = "organizations" if args.kind == "orgs" else "authors"
    data = http_json(f"{site}/api/rankings/{endpoint}")
    items = data.get("items", [])
    print(f"{'#':>2}  {'SCORE':>6}  {'PAPERS':>6}  {'RET':>3}  {'ED_NOTE':>7}  {'NAME (EN / ZH)'}")
    print("-" * 80)
    for idx, row in enumerate(items, 1):
        name = f"{row['name_en']} / {row['name_zh']}"
        print(
            f"{idx:>2}  {row['weighted_score']:>6.1f}  {row['total_papers']:>6}  "
            f"{row['retracted_count']:>3}  {row['editors_note_count']:>7}  {name}"
        )
    return 0


def main(argv: Optional[list] = None) -> int:
    parser = argparse.ArgumentParser(description="OpenAudit Desk CLI")
    parser.add_argument("--site", default=DEFAULT_SITE, help="OpenAudit Desk server base URL")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_auth = sub.add_parser("auth", help="Authenticate with GitHub Device Flow or Gist proof")
    p_auth.add_argument("--method", choices=["device", "gist"], default="gist")
    p_auth.add_argument("--handle", required=True)
    p_auth.set_defaults(func=cmd_auth)

    p_scan = sub.add_parser("scan", help="Run local deterministic XLSX forensic scan")
    p_scan.add_argument("--doi")
    p_scan.add_argument("--xlsx", action="append", default=[])
    p_scan.add_argument("--max-files", type=int, default=16)
    p_scan.set_defaults(func=cmd_scan)

    p_sub = sub.add_parser("submit", help="Submit a questionable paper for audit")
    p_sub.add_argument("--doi", required=True)
    p_sub.add_argument("--source", default="cli")
    p_sub.add_argument("--source-url", default="")
    p_sub.add_argument("--org", default="")
    p_sub.add_argument("--author", default="")
    p_sub.add_argument("--notes", default="")
    p_sub.add_argument("--sync", action="store_true")
    p_sub.add_argument("--token")
    p_sub.set_defaults(func=cmd_submit)

    p_list = sub.add_parser("list", help="List audited papers")
    p_list.set_defaults(func=cmd_list)

    p_show = sub.add_parser("show", help="Show full paper audit JSON")
    p_show.add_argument("id")
    p_show.set_defaults(func=cmd_show)

    p_rank = sub.add_parser("rankings", help="Show organization or author rankings")
    p_rank.add_argument("--kind", choices=["orgs", "authors"], default="orgs")
    p_rank.set_defaults(func=cmd_rankings)

    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
