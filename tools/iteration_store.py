#!/usr/bin/env python3
"""Stdlib-only immutable flat-file DAG store for lab-journal.iteration/v1."""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
from typing import Any

ITERATION_SCHEMA = "lab-journal.iteration/v1"
ITERATION_INDEX_SCHEMA = "lab-journal.iteration-index/v1"
VALID_STATUSES = (
    "passed",
    "iterated",
    "converged",
    "blocked",
    "superseded",
    "owner_pinned",
)


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.parent / f".{path.name}.{os.getpid()}.tmp"
    tmp.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    tmp.replace(path)


def _safe_filename(node_id: str) -> str:
    return "".join(ch if ch.isalnum() or ch in ("-", "_", ".") else "_" for ch in node_id) + ".json"


def validate_iteration(raw: dict[str, Any], hint: str = "<memory>") -> dict[str, Any]:
    """Validate required fields and types for a lab-journal.iteration/v1 record."""
    if not isinstance(raw, dict):
        raise ValueError(f"{hint}: expected JSON object")
    if raw.get("schema") != ITERATION_SCHEMA:
        raise ValueError(f"{hint}: expected schema {ITERATION_SCHEMA!r}, got {raw.get('schema')!r}")
    for field in ("id", "chain_id", "created_at", "summary"):
        if not isinstance(raw.get(field), str) or not raw[field].strip():
            raise ValueError(f"{hint}: missing non-empty {field!r}")
    parent_id = raw.get("parent_id")
    if parent_id is not None and (not isinstance(parent_id, str) or not parent_id.strip()):
        raise ValueError(f"{hint}: parent_id must be a non-empty string or null")
    if parent_id == raw["id"]:
        raise ValueError(f"{hint}: parent_id cannot reference itself ({raw['id']!r})")
    if raw.get("status") not in VALID_STATUSES:
        raise ValueError(
            f"{hint}: status must be one of {VALID_STATUSES}, got {raw.get('status')!r}"
        )
    return raw


def write_iteration(
    directory: Path | str,
    record: dict[str, Any],
    *,
    force: bool = False,
    rebuild: bool = True,
) -> Path:
    """Write an immutable iteration node. Refuses to overwrite unless force=True."""
    d = Path(directory)
    validate_iteration(record, str(record.get("id", "<new>")))
    out = d / _safe_filename(record["id"])
    if out.exists() and not force:
        raise FileExistsError(
            f"Iteration node {record['id']!r} already exists at {out}; "
            "iterations are immutable (pass force=True only for deliberate migration)."
        )
    _atomic_write_json(out, record)
    if rebuild:
        build_iteration_index(d, write=True)
    return out


def load_iterations(directory: Path | str) -> list[dict[str, Any]]:
    """Load and validate all iteration JSON files in directory (excluding index.json)."""
    d = Path(directory)
    if not d.exists():
        return []
    out: list[dict[str, Any]] = []
    for p in sorted(d.glob("*.json")):
        if p.name == "index.json":
            continue
        data = json.loads(p.read_text(encoding="utf-8"))
        out.append(validate_iteration(data, str(p)))
    return out


def _ancestry_path(node_id: str, by_id: dict[str, dict[str, Any]]) -> list[str]:
    chain: list[str] = []
    seen: set[str] = set()
    cur: str | None = node_id
    while cur is not None and cur in by_id and cur not in seen:
        seen.add(cur)
        chain.append(cur)
        cur = by_id[cur].get("parent_id")
    chain.reverse()
    return chain


def build_iteration_index(
    directory: Path | str,
    *,
    records: list[dict[str, Any]] | None = None,
    write: bool = False,
) -> dict[str, Any]:
    """Compute per-chain DAG topology, fork points, ancestry, and topological order."""
    d = Path(directory)
    items = records if records is not None else load_iterations(d)
    for rec in items:
        validate_iteration(rec, rec.get("id", "<memory>"))

    by_id: dict[str, dict[str, Any]] = {r["id"]: r for r in items}
    children_map: dict[str, list[str]] = {r["id"]: [] for r in items}
    indegree: dict[str, int] = {r["id"]: 0 for r in items}

    for r in items:
        pid = r.get("parent_id")
        if pid and pid in by_id:
            children_map[pid].append(r["id"])
            indegree[r["id"]] += 1

    def sort_key(nid: str) -> tuple[str, str]:
        r = by_id[nid]
        return (r.get("created_at", ""), nid)

    for nid in children_map:
        children_map[nid].sort(key=sort_key)

    ready = sorted([nid for nid, deg in indegree.items() if deg == 0], key=sort_key)
    order: list[str] = []
    seen: set[str] = set()
    while ready:
        cur = ready.pop(0)
        if cur in seen:
            continue
        seen.add(cur)
        order.append(cur)
        added = False
        for nxt in children_map[cur]:
            indegree[nxt] -= 1
            if indegree[nxt] == 0 and nxt not in seen:
                ready.append(nxt)
                added = True
        if added:
            ready.sort(key=sort_key)

    if len(order) < len(items):
        for nid in sorted([r["id"] for r in items if r["id"] not in seen], key=sort_key):
            order.append(nid)

    chains: dict[str, dict[str, Any]] = {}
    for nid in order:
        r = by_id[nid]
        cid = r["chain_id"]
        c = chains.setdefault(
            cid,
            {
                "chain_id": cid,
                "roots": [],
                "order": [],
                "fork_points": [],
                "leaves": [],
                "count": 0,
            },
        )
        c["order"].append(nid)
        c["count"] += 1
        pid = r.get("parent_id")
        if not pid or pid not in by_id or by_id[pid]["chain_id"] != cid:
            c["roots"].append(nid)
        ch = [x for x in children_map[nid] if by_id[x]["chain_id"] == cid]
        if len(ch) > 1:
            c["fork_points"].append(nid)
        if len(ch) == 0:
            c["leaves"].append(nid)

    entries: list[dict[str, Any]] = []
    for nid in order:
        r = by_id[nid]
        judge = r.get("judge") or {}
        mp = judge.get("media_proof") or {}
        preflight = r.get("preflight") or {}
        defects = judge.get("defects") or []
        entries.append(
            {
                "id": nid,
                "file": _safe_filename(nid),
                "chain_id": r["chain_id"],
                "parent_id": r.get("parent_id"),
                "fork_label": r.get("fork_label"),
                "created_at": r["created_at"],
                "status": r["status"],
                "summary": r["summary"],
                "workflow": r.get("workflow"),
                "tillr_item_id": r.get("tillr_item_id"),
                "commit": r.get("commit"),
                "children": children_map[nid],
                "is_fork": len(children_map[nid]) > 1,
                "ancestry": _ancestry_path(nid, by_id),
                "preflight_overall": preflight.get("overall"),
                "verdict": judge.get("verdict"),
                "media_verified": bool(mp.get("verified", False)),
                "owner_ready": bool(judge.get("owner_ready", False)),
                "defect_count": len(defects),
                "tags": r.get("tags") or [],
            }
        )

    index: dict[str, Any] = {
        "schema": ITERATION_INDEX_SCHEMA,
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "count": len(items),
        "order": order,
        "chains": chains,
        "children": children_map,
        "fork_points": sorted([nid for nid, ch in children_map.items() if len(ch) > 1], key=sort_key),
        "entries": entries,
    }
    if write:
        _atomic_write_json(d / "index.json", index)
    return index


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Manage immutable lab-journal.iteration/v1 DAG store.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_idx = sub.add_parser("index", help="Rebuild index.json from iteration JSON files")
    p_idx.add_argument("directory", type=Path)

    p_val = sub.add_parser("validate", help="Validate all iteration JSON files in directory")
    p_val.add_argument("directory", type=Path)

    args = parser.parse_args(argv)
    if args.cmd == "index":
        idx = build_iteration_index(args.directory, write=True)
        print(json.dumps({"ok": True, "count": idx["count"], "fork_points": idx["fork_points"]}))
        return 0
    if args.cmd == "validate":
        items = load_iterations(args.directory)
        print(json.dumps({"ok": True, "count": len(items)}))
        return 0
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
