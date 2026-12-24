#!/usr/bin/env python3
"""Stdlib-only validator and scaffolder for per-item experiment manifests.

Per-item manifests live under `docs/experiments/<slug>.json` so parallel agent
lanes never collide on a single shared registry file.

Subcommands:
  validate  Check manifest structure, optional stream allowlist, report targets,
            and prose overview presence.
  scaffold  Create a new `docs/experiments/<id>.json` manifest from CLI flags.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sys
from pathlib import Path
from typing import Any, Collection
from urllib.parse import unquote

ROOT = Path.cwd()
DEFAULT_EXPERIMENTS_DIR = Path("docs/experiments")
DEFAULT_REPORTS_DIR = Path("renders")

VALID_STATUSES = ("done", "in_progress", "pending", "skipped")
VALID_SCOPES = ("study", "integrated")
VALID_DISPOSITIONS = ("good", "active", "superseded", "rejected", "archived")

KEBAB_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
PROSE_OVERVIEW_RE = re.compile(
    r"""class\s*=\s*(?:"[^"]*\bprose-overview\b[^"]*"|'[^']*\bprose-overview\b[^']*')""",
    re.IGNORECASE,
)


def _is_within(candidate: Path, root: Path) -> bool:
    try:
        candidate.resolve().relative_to(root.resolve())
        return True
    except ValueError:
        return False


def _is_non_empty_str(val: Any) -> bool:
    return isinstance(val, str) and bool(val.strip())


def resolve_report_target(
    rel: str,
    reports_dir: Path,
    repo_root: Path | None = None,
) -> tuple[str, Path | None]:
    """Resolve a report path to `(kind, disk_path)`.

    Kinds:
    - `"local_html"`: relative path inside `reports_dir`
    - `"site_route"`: absolute site-root route such as `/docs/...` or `/renders/...`
    - `"external"`: http(s) URL (not checked on disk)
    """
    raw = (rel or "").strip()
    if not raw:
        return "local_html", None

    if re.match(r"^https?://", raw, re.IGNORECASE):
        return "external", None

    if not raw.startswith("/"):
        target = reports_dir / raw
        if not _is_within(target, reports_dir):
            return "local_html", None
        return "local_html", target

    root = (repo_root if repo_root is not None else ROOT).resolve()
    clean = unquote(raw.split("?", 1)[0].split("#", 1)[0]).strip("/")
    if not clean:
        index_cand = root / "site" / "src" / "pages" / "index.astro"
        if index_cand.is_file() and _is_within(index_cand, root):
            return "site_route", index_cand
        return "site_route", None

    candidates: list[Path] = [
        root / clean,
        root / f"{clean}.md",
        root / f"{clean}.html",
        root / clean / "report.md",
        root / clean / "index.md",
        root / "site" / "src" / "pages" / f"{clean}.astro",
        root / "site" / "src" / "pages" / clean / "index.astro",
        root / "site" / "dist" / f"{clean}.html",
        root / "site" / "dist" / clean / "index.html",
        root / "site" / "public" / clean,
    ]

    for cand in candidates:
        if not _is_within(cand, root):
            continue
        if cand.is_file():
            return "site_route", cand

    return "site_route", None


def resolve_repo_file(rel_path: str, repo_root: Path) -> Path | None:
    raw = (rel_path or "").strip()
    if not raw:
        return None
    cand = repo_root / raw.lstrip("/")
    if not _is_within(cand, repo_root):
        return None
    return cand


def validate_manifest_dict(
    data: Any,
    *,
    manifest_label: str = "<manifest>",
    repo_root: Path = ROOT,
    reports_dir: Path | None = None,
    allowed_streams: Collection[str] | None = None,
    strict: bool = False,
    legacy_allow_no_prose: bool = False,
    strict_prose: bool = False,
) -> list[str]:
    """Validate a single experiment manifest dict. Returns a list of errors."""
    errors: list[str] = []
    root_resolved = repo_root.resolve()
    reports_root = (
        reports_dir if reports_dir is not None else root_resolved / DEFAULT_REPORTS_DIR
    ).resolve()

    if not isinstance(data, dict):
        return [f"{manifest_label}: root JSON value must be an object"]

    for key in ("id", "name", "stream", "started_at", "status", "summary"):
        if not _is_non_empty_str(data.get(key)):
            errors.append(f"{manifest_label}: missing or empty required string field '{key}'")

    stream = data.get("stream")
    if isinstance(stream, str) and stream.strip():
        stream_clean = stream.strip()
        if allowed_streams:
            if stream_clean not in allowed_streams:
                allowed_list = ", ".join(sorted(allowed_streams))
                errors.append(
                    f"{manifest_label}: invalid stream '{stream_clean}'; expected one of {allowed_list}"
                )
        elif not KEBAB_RE.match(stream_clean):
            errors.append(
                f"{manifest_label}: stream '{stream_clean}' must be lowercase kebab-case"
            )

    status = data.get("status")
    status_norm = status.strip().lower() if isinstance(status, str) else ""
    if status_norm and status_norm not in VALID_STATUSES:
        errors.append(
            f"{manifest_label}: invalid status '{status}'; expected one of {', '.join(VALID_STATUSES)}"
        )

    if "ended_at" not in data:
        errors.append(f"{manifest_label}: missing required field 'ended_at' (string or null)")
    else:
        ended_at = data.get("ended_at")
        if ended_at is None:
            if status_norm not in {"in_progress", "pending"}:
                errors.append(
                    f"{manifest_label}: 'ended_at' may only be null when status is in_progress or pending"
                )
        elif not _is_non_empty_str(ended_at):
            errors.append(f"{manifest_label}: 'ended_at' must be a non-empty string or null")

    if "scope" in data and data["scope"] is not None:
        scope = data.get("scope")
        if not _is_non_empty_str(scope) or str(scope).strip() not in VALID_SCOPES:
            errors.append(
                f"{manifest_label}: invalid 'scope'; expected one of {', '.join(VALID_SCOPES)}"
            )

    commits = data.get("commits", [])
    if not isinstance(commits, list) or not all(_is_non_empty_str(c) for c in commits):
        errors.append(f"{manifest_label}: 'commits' must be a list of non-empty strings")

    reports = data.get("reports", [])
    if not isinstance(reports, list):
        errors.append(f"{manifest_label}: 'reports' must be a list of {{label, path}} objects")
        reports = []
    else:
        for idx, rep in enumerate(reports):
            if not isinstance(rep, dict):
                errors.append(f"{manifest_label}: reports[{idx}] must be an object")
                continue
            if not _is_non_empty_str(rep.get("label")):
                errors.append(f"{manifest_label}: reports[{idx}].label must be a non-empty string")
            if not _is_non_empty_str(rep.get("path")):
                errors.append(f"{manifest_label}: reports[{idx}].path must be a non-empty string")

    # Optional cross-repo and domain-agnostic metadata fields
    for opt_str in (
        "target",
        "details",
        "prose_doc",
        "cost_note",
        "source_repo",
        "seat",
        "rounds_path",
    ):
        if opt_str in data and data[opt_str] is not None and not isinstance(data[opt_str], str):
            errors.append(f"{manifest_label}: optional field '{opt_str}' must be a string")

    if "disposition" in data and data["disposition"] is not None:
        disp = data["disposition"]
        if not _is_non_empty_str(disp) or disp.strip().lower() not in VALID_DISPOSITIONS:
            errors.append(
                f"{manifest_label}: invalid 'disposition'; expected one of {', '.join(VALID_DISPOSITIONS)}"
            )

    if "tags" in data and data["tags"] is not None:
        tags = data["tags"]
        if not isinstance(tags, list) or not all(_is_non_empty_str(t) for t in tags):
            errors.append(f"{manifest_label}: optional field 'tags' must be a list of non-empty strings")

    if "provenance" in data and data["provenance"] is not None:
        if not isinstance(data["provenance"], dict):
            errors.append(f"{manifest_label}: optional field 'provenance' must be an object")

    if "cost_usd" in data and data["cost_usd"] is not None:
        if isinstance(data["cost_usd"], bool) or not isinstance(data["cost_usd"], (int, float)):
            errors.append(f"{manifest_label}: optional field 'cost_usd' must be a number or null")

    if "allow_legacy_no_prose" in data and not isinstance(data["allow_legacy_no_prose"], bool):
        errors.append(f"{manifest_label}: optional field 'allow_legacy_no_prose' must be a boolean")

    # Validate companion prose_doc if specified
    has_valid_prose_doc = False
    prose_doc_raw = data.get("prose_doc")
    if isinstance(prose_doc_raw, str) and prose_doc_raw.strip():
        prose_target = resolve_repo_file(prose_doc_raw, root_resolved)
        if prose_target is None or not prose_target.is_file():
            errors.append(f"{manifest_label}: prose_doc not found on disk: {prose_doc_raw}")
        else:
            has_valid_prose_doc = True

    allow_no_prose = (not strict_prose) and (
        legacy_allow_no_prose or bool(data.get("allow_legacy_no_prose"))
    )

    # Validate report targets and HTML prose-overview requirement
    for idx, rep in enumerate(reports):
        if not isinstance(rep, dict):
            continue
        rel = rep.get("path")
        if not _is_non_empty_str(rel):
            continue
        rep_status = str(rep.get("status") or status_norm).strip().lower()
        kind, target = resolve_report_target(rel, reports_root, repo_root=root_resolved)
        if kind == "external":
            continue
        if target is None or not target.is_file():
            if rep_status in {"in_progress", "pending"} and not strict:
                continue
            errors.append(f"{manifest_label}: reports[{idx}] target not found on disk: {rel}")
            continue

        if target.suffix.lower() in {".html", ".htm"} and not allow_no_prose and not has_valid_prose_doc:
            try:
                html_text = target.read_text(encoding="utf-8", errors="replace")
            except OSError as exc:
                errors.append(f"{manifest_label}: unable to read HTML report {rel}: {exc}")
                continue
            if not PROSE_OVERVIEW_RE.search(html_text):
                errors.append(
                    f"{manifest_label}: HTML report '{rel}' is missing a prose overview "
                    f'(expected class="prose-overview" in HTML or an existing companion prose_doc)'
                )

    return errors


def list_manifest_files(experiments_dir: Path = DEFAULT_EXPERIMENTS_DIR) -> list[Path]:
    if not experiments_dir.exists() or not experiments_dir.is_dir():
        return []
    return sorted(
        p
        for p in experiments_dir.iterdir()
        if p.is_file()
        and p.suffix.lower() == ".json"
        and not p.name.startswith(".")
        and not p.name.startswith("_")
    )


def _parse_allowed_streams(args: argparse.Namespace) -> set[str] | None:
    allowed: set[str] = set()
    if getattr(args, "streams", None):
        for item in args.streams:
            for part in item.split(","):
                part = part.strip()
                if part:
                    allowed.add(part)
    if getattr(args, "streams_config", None):
        cfg = json.loads(Path(args.streams_config).read_text(encoding="utf-8"))
        if isinstance(cfg, list):
            for entry in cfg:
                if isinstance(entry, str) and entry.strip():
                    allowed.add(entry.strip())
                elif isinstance(entry, dict) and _is_non_empty_str(entry.get("id")):
                    allowed.add(entry["id"].strip())
    return allowed or None


def cmd_validate(args: argparse.Namespace) -> int:
    files = [Path(p) for p in args.paths] if args.paths else list_manifest_files(args.experiments_dir)
    allowed_streams = _parse_allowed_streams(args)

    all_errors: list[str] = []
    seen_ids: dict[str, Path] = {}

    for path in files:
        if not path.is_file():
            all_errors.append(f"{path}: file not found")
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            all_errors.append(f"{path}: invalid JSON ({exc})")
            continue

        errs = validate_manifest_dict(
            data,
            manifest_label=str(path),
            repo_root=args.repo_root,
            reports_dir=args.reports_dir,
            allowed_streams=allowed_streams,
            strict=args.strict,
            legacy_allow_no_prose=args.legacy_allow_no_prose,
            strict_prose=args.strict_prose,
        )
        all_errors.extend(errs)

        if isinstance(data, dict) and _is_non_empty_str(data.get("id")):
            eid = data["id"].strip()
            if eid in seen_ids:
                all_errors.append(f"{path}: duplicate experiment id '{eid}' (already in {seen_ids[eid]})")
            else:
                seen_ids[eid] = path

    if all_errors:
        for err in all_errors:
            print(f"ERROR: {err}", file=sys.stderr)
        print(f"Validation failed: {len(all_errors)} error(s) across {len(files)} manifest(s).", file=sys.stderr)
        return 1

    print(f"Validated {len(files)} experiment manifest(s): OK")
    return 0


def _now_utc_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def cmd_scaffold(args: argparse.Namespace) -> int:
    out_dir: Path = args.experiments_dir
    out_dir.mkdir(parents=True, exist_ok=True)
    filename = args.filename or f"{args.id}.json"
    if not filename.endswith(".json"):
        filename += ".json"
    out_path = out_dir / filename

    if out_path.exists() and not args.overwrite:
        print(f"ERROR: manifest already exists: {out_path} (pass --overwrite to replace)", file=sys.stderr)
        return 1

    now_iso = _now_utc_iso()
    reports: list[dict[str, str]] = []
    if args.report:
        label = args.report_label or Path(args.report).name
        reports.append({"label": label, "path": args.report})

    manifest: dict[str, Any] = {
        "id": args.id,
        "name": args.name,
        "stream": args.stream,
        "started_at": args.started_at or now_iso,
        "ended_at": None if args.status in {"in_progress", "pending"} else (args.ended_at or now_iso),
        "status": args.status,
        "summary": args.summary,
        "commits": list(args.commit or []),
        "reports": reports,
        "scope": args.scope,
    }
    if args.target:
        manifest["target"] = args.target
    if args.details:
        manifest["details"] = args.details
    if args.prose_doc:
        manifest["prose_doc"] = args.prose_doc
    if args.source_repo:
        manifest["source_repo"] = args.source_repo
    if args.seat:
        manifest["seat"] = args.seat
    if args.disposition:
        manifest["disposition"] = args.disposition
    if args.tag:
        manifest["tags"] = list(args.tag)

    out_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {out_path}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Validate and scaffold per-item experiment manifests in docs/experiments/*.json."
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_val = sub.add_parser("validate", help="Validate docs/experiments/*.json manifests")
    p_val.add_argument("paths", nargs="*", help="Specific manifest JSON paths (defaults to --experiments-dir)")
    p_val.add_argument("--experiments-dir", type=Path, default=DEFAULT_EXPERIMENTS_DIR)
    p_val.add_argument("--reports-dir", type=Path, default=DEFAULT_REPORTS_DIR)
    p_val.add_argument("--repo-root", type=Path, default=ROOT)
    p_val.add_argument(
        "--streams",
        action="append",
        default=[],
        help="Optional comma-separated stream allowlist (repeatable)",
    )
    p_val.add_argument(
        "--streams-config",
        type=Path,
        default=None,
        help="Optional JSON file listing allowed stream IDs or {id} objects",
    )
    p_val.add_argument("--strict", action="store_true", help="Fail even if in_progress/pending report targets are missing")
    p_val.add_argument(
        "--legacy-allow-no-prose",
        action="store_true",
        help="Allow HTML reports without class='prose-overview' or prose_doc",
    )
    p_val.add_argument(
        "--strict-prose",
        action="store_true",
        help="Ignore per-manifest allow_legacy_no_prose overrides",
    )
    p_val.set_defaults(func=cmd_validate)

    p_scaf = sub.add_parser("scaffold", help="Create a new docs/experiments/<id>.json manifest")
    p_scaf.add_argument("--id", required=True, help="Unique experiment ID (kebab-case)")
    p_scaf.add_argument("--name", required=True, help="Human-readable experiment title")
    p_scaf.add_argument("--stream", required=True, help="Workstream ID (kebab-case)")
    p_scaf.add_argument("--scope", default="study", choices=VALID_SCOPES, help="study or integrated")
    p_scaf.add_argument("--summary", required=True, help="Concise 1-2 sentence summary")
    p_scaf.add_argument("--status", default="done", choices=VALID_STATUSES)
    p_scaf.add_argument("--target", default="", help="Optional target subsystem")
    p_scaf.add_argument("--details", default="", help="Optional implementation/verification details")
    p_scaf.add_argument("--prose-doc", default="", help="Optional companion Markdown doc")
    p_scaf.add_argument("--source-repo", default="", help="Optional originating repository slug")
    p_scaf.add_argument("--seat", default="", help="Optional model/agent seat identifier")
    p_scaf.add_argument("--disposition", default="", choices=("", *VALID_DISPOSITIONS))
    p_scaf.add_argument("--tag", action="append", default=[], help="Optional tag (repeatable)")
    p_scaf.add_argument("--report", default="", help="Optional report path")
    p_scaf.add_argument("--report-label", default="", help="Optional label for --report")
    p_scaf.add_argument("--commit", action="append", default=[], help="Commit SHA (repeatable)")
    p_scaf.add_argument("--started-at", default="")
    p_scaf.add_argument("--ended-at", default="")
    p_scaf.add_argument("--filename", default="", help="Optional output filename under --experiments-dir")
    p_scaf.add_argument("--experiments-dir", type=Path, default=DEFAULT_EXPERIMENTS_DIR)
    p_scaf.add_argument("--overwrite", action="store_true")
    p_scaf.set_defaults(func=cmd_scaffold)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
