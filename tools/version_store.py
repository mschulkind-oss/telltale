#!/usr/bin/env python3
"""Stdlib-only flat-file version store for lab-journal.version/v1 (zero SQLite)."""

from __future__ import annotations

from datetime import datetime, timezone
import json
import os
from pathlib import Path
from typing import Any

VERSION_SCHEMA = "lab-journal.version/v1"
VERSION_INDEX_SCHEMA = "lab-journal.version-index/v1"


def _atomic_write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.parent / f".{path.name}.{os.getpid()}.tmp"
    tmp.write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
    tmp.replace(path)


def validate_version(raw: dict[str, Any], hint: str = "<memory>") -> dict[str, Any]:
    if raw.get("schema") != VERSION_SCHEMA:
        raise ValueError(f"{hint}: expected schema {VERSION_SCHEMA}, got {raw.get('schema')!r}")
    if not isinstance(raw.get("id"), str) or not raw["id"].strip():
        raise ValueError(f"{hint}: missing non-empty id")
    if raw.get("status") not in ("locked", "active"):
        raise ValueError(f"{hint}: status must be 'locked' or 'active', got {raw.get('status')!r}")
    if not isinstance(raw.get("created_at"), str) or not raw["created_at"].strip():
        raise ValueError(f"{hint}: missing non-empty created_at")
    return raw


def order_versions(versions: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_id = {v["id"]: v for v in versions}
    children: dict[str, list[dict[str, Any]]] = {}
    indegree = {v["id"]: 0 for v in versions}
    for v in versions:
        pred = v.get("predecessor")
        if pred and pred in by_id and pred != v["id"]:
            children.setdefault(pred, []).append(v)
            indegree[v["id"]] += 1

    def sort_key(v: dict[str, Any]) -> tuple[str, str]:
        return (v.get("created_at", ""), v["id"])

    ready = sorted([v for v in versions if indegree[v["id"]] == 0], key=sort_key)
    ordered: list[dict[str, Any]] = []
    seen: set[str] = set()
    while ready:
        cur = ready.pop(0)
        if cur["id"] in seen:
            continue
        seen.add(cur["id"])
        ordered.append(cur)
        added = False
        for nxt in children.get(cur["id"], ()):
            indegree[nxt["id"]] -= 1
            if indegree[nxt["id"]] == 0 and nxt["id"] not in seen:
                ready.append(nxt)
                added = True
        if added:
            ready.sort(key=sort_key)

    if len(ordered) < len(versions):
        ordered.extend(sorted([v for v in versions if v["id"] not in seen], key=sort_key))
    return ordered


def _safe_filename(version_id: str) -> str:
    return "".join(ch if ch.isalnum() or ch in ("-", "_", ".") else "_" for ch in version_id) + ".json"


def write_version(directory: Path | str, record: dict[str, Any], *, rebuild: bool = True) -> Path:
    d = Path(directory)
    validate_version(record, record.get("id", "<new>"))
    out = d / _safe_filename(record["id"])
    _atomic_write_json(out, record)
    if rebuild:
        rebuild_index(d)
    return out


def diff_versions(v_from: dict[str, Any], v_to: dict[str, Any]) -> dict[str, Any]:
    fp = v_from.get("parameters") or {}
    tp = v_to.get("parameters") or {}
    param_keys = sorted(set(fp) | set(tp))
    params_added = [{"key": k, "after": tp[k]} for k in param_keys if k not in fp and k in tp]
    params_removed = [{"key": k, "before": fp[k]} for k in param_keys if k in fp and k not in tp]
    params_changed = [
        {"key": k, "before": fp[k], "after": tp[k]}
        for k in param_keys
        if k in fp and k in tp and fp[k] != tp[k]
    ]

    fi = v_from.get("items") or {}
    ti = v_to.get("items") or {}
    item_keys = sorted(set(fi) | set(ti))
    items_added = [{"id": k, "after": ti[k]} for k in item_keys if k not in fi and k in ti]
    items_removed = [{"id": k, "before": fi[k]} for k in item_keys if k in fi and k not in ti]
    items_changed = [
        {"id": k, "before": fi[k], "after": ti[k]}
        for k in item_keys
        if k in fi and k in ti and fi[k] != ti[k]
    ]

    fr = v_from.get("renders") or {}
    tr = v_to.get("renders") or {}
    render_keys = sorted(set(fr) | set(tr))
    renders_paired = [
        {"slot": k, "before": fr[k], "after": tr[k], "changed": fr[k] != tr[k]}
        for k in render_keys
        if k in fr and k in tr
    ]
    renders_added = [{"slot": k, "after": tr[k]} for k in render_keys if k not in fr and k in tr]
    renders_removed = [{"slot": k, "before": fr[k]} for k in render_keys if k in fr and k not in tr]

    return {
        "from_id": v_from["id"],
        "to_id": v_to["id"],
        "parameters": {"added": params_added, "removed": params_removed, "changed": params_changed},
        "items": {"added": items_added, "removed": items_removed, "changed": items_changed},
        "renders": {"paired": renders_paired, "added": renders_added, "removed": renders_removed},
    }


def _list_version_files(d: Path) -> list[tuple[str, Path, float]]:
    if not d.is_dir():
        return []
    out: list[tuple[str, Path, float]] = []
    for p in sorted(d.iterdir(), key=lambda x: x.name):
        if not p.is_file() or p.suffix != ".json" or p.name == "index.json" or p.name.startswith("."):
            continue
        out.append((p.name, p, p.stat().st_mtime * 1000.0))
    return out


def rebuild_index(directory: Path | str) -> dict[str, Any]:
    d = Path(directory)
    d.mkdir(parents=True, exist_ok=True)
    files = _list_version_files(d)
    file_by_id: dict[str, str] = {}
    records: list[dict[str, Any]] = []
    max_mtime_ms = 0.0
    for name, path, mtime_ms in files:
        if mtime_ms > max_mtime_ms:
            max_mtime_ms = mtime_ms
        rec = validate_version(json.loads(path.read_text(encoding="utf-8")), str(path))
        file_by_id[rec["id"]] = name
        records.append(rec)

    ordered = order_versions(records)
    by_id = {v["id"]: v for v in ordered}
    latest_locked_id: str | None = None
    entries: list[dict[str, Any]] = []
    for v in ordered:
        if v["status"] == "locked":
            latest_locked_id = v["id"]
        pred = by_id.get(v.get("predecessor")) if v.get("predecessor") else None
        dv = diff_versions(pred, v) if pred else None
        entries.append({
            "id": v["id"],
            "file": file_by_id.get(v["id"], _safe_filename(v["id"])),
            "status": v["status"],
            **({"kind": v["kind"]} if v.get("kind") else {}),
            **({"label": v["label"]} if v.get("label") else {}),
            **({"title": v["title"]} if v.get("title") else {}),
            "created_at": v["created_at"],
            "predecessor": v.get("predecessor"),
            **({"source": v["source"]} if v.get("source") else {}),
            "render_slots": sorted((v.get("renders") or {}).keys()),
            "param_count": len(v.get("parameters") or {}),
            "item_count": len(v.get("items") or {}),
            "commit_count": len(v.get("commits") or []) + (1 if (v.get("source") or {}).get("commit") else 0),
            "changed_from_predecessor": (
                {
                    "params": len(dv["parameters"]["added"]) + len(dv["parameters"]["removed"]) + len(dv["parameters"]["changed"]),
                    "items": len(dv["items"]["added"]) + len(dv["items"]["removed"]) + len(dv["items"]["changed"]),
                    "renders": len(dv["renders"]["added"]) + len(dv["renders"]["removed"]) + sum(1 for r in dv["renders"]["paired"] if r["changed"]),
                }
                if dv
                else {"params": 0, "items": 0, "renders": 0}
            ),
        })

    index = {
        "schema": VERSION_INDEX_SCHEMA,
        "generated_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "count": len(ordered),
        "max_mtime_ms": max_mtime_ms,
        "latest_id": ordered[-1]["id"] if ordered else None,
        "latest_locked_id": latest_locked_id,
        "order": [v["id"] for v in ordered],
        "entries": entries,
    }
    _atomic_write_json(d / "index.json", index)
    return index


def load_index(directory: Path | str, *, auto_rebuild: bool = True) -> dict[str, Any]:
    d = Path(directory)
    index_path = d / "index.json"
    if index_path.is_file():
        try:
            cached = json.loads(index_path.read_text(encoding="utf-8"))
            if cached.get("schema") == VERSION_INDEX_SCHEMA:
                if not auto_rebuild:
                    return cached
                files = _list_version_files(d)
                max_mtime_ms = max((m for _, _, m in files), default=0.0)
                if len(files) == cached.get("count") and abs(max_mtime_ms - cached.get("max_mtime_ms", -1)) < 0.001:
                    return cached
        except (OSError, json.JSONDecodeError):
            if not auto_rebuild:
                raise
    if not auto_rebuild:
        raise FileNotFoundError(f"Missing version index: {index_path}")
    return rebuild_index(d)
