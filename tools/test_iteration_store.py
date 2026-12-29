import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import iteration_store as store  # noqa: E402


def _node(node_id: str, parent_id: str | None, ts: str, *, fork_label: str | None = None, status: str = "iterated") -> dict:
    return {
        "schema": store.ITERATION_SCHEMA,
        "id": node_id,
        "chain_id": "piano-rescue",
        "parent_id": parent_id,
        "fork_label": fork_label,
        "created_at": ts,
        "status": status,
        "summary": f"Summary for {node_id}",
        "judge": {
            "verdict": "iterate",
            "media_proof": {"verified": True, "method": "transcript_jsonl", "clips": []},
            "literal_observations": [{"anchor": "0:01-0:04", "note": "clear attack"}],
            "defects": [{"severity": "P1", "anchor": "0:18-0:27", "description": "light bass"}],
            "owner_ready": False,
        },
    }


class TestIterationStore(unittest.TestCase):
    def test_write_is_immutable_unless_forced(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            rec = _node("p4-iter-0", None, "2026-12-29T10:00:00Z", status="passed")
            store.write_iteration(d, rec)
            with self.assertRaises(FileExistsError):
                store.write_iteration(d, {**rec, "summary": "overwrite attempt"})
            store.write_iteration(d, {**rec, "summary": "migrated"}, force=True)
            loaded = store.load_iterations(d)
            self.assertEqual(len(loaded), 1)
            self.assertEqual(loaded[0]["summary"], "migrated")

    def test_builds_fork_dag_index_and_ancestry(self):
        with tempfile.TemporaryDirectory() as td:
            d = Path(td)
            store.write_iteration(d, _node("iter-0", None, "2026-12-29T10:00:00Z", status="passed"), rebuild=False)
            store.write_iteration(d, _node("iter-1", "iter-0", "2026-12-29T10:10:00Z"), rebuild=False)
            store.write_iteration(d, _node("iter-2a", "iter-1", "2026-12-29T10:20:00Z", fork_label="soft-felt"), rebuild=False)
            store.write_iteration(d, _node("iter-2b", "iter-1", "2026-12-29T10:25:00Z", fork_label="low-duplex"), rebuild=False)
            store.write_iteration(d, _node("iter-3a", "iter-2a", "2026-12-29T10:30:00Z", fork_label="soft-felt", status="converged"), rebuild=True)

            idx = json.loads((d / "index.json").read_text(encoding="utf-8"))
            self.assertEqual(idx["schema"], store.ITERATION_INDEX_SCHEMA)
            self.assertEqual(idx["count"], 5)
            self.assertEqual(idx["fork_points"], ["iter-1"])
            chain = idx["chains"]["piano-rescue"]
            self.assertEqual(chain["roots"], ["iter-0"])
            self.assertEqual(chain["fork_points"], ["iter-1"])
            self.assertEqual(sorted(chain["leaves"]), ["iter-2b", "iter-3a"])

            by_id = {e["id"]: e for e in idx["entries"]}
            self.assertEqual(by_id["iter-3a"]["ancestry"], ["iter-0", "iter-1", "iter-2a", "iter-3a"])
            self.assertTrue(by_id["iter-1"]["is_fork"])
            self.assertFalse(by_id["iter-2a"]["is_fork"])

    def test_rejects_self_parent_and_bad_status(self):
        bad_self = _node("loop", "loop", "2026-12-29T10:00:00Z")
        with self.assertRaises(ValueError):
            store.validate_iteration(bad_self)
        bad_status = _node("x", None, "2026-12-29T10:00:00Z", status="unknown")
        with self.assertRaises(ValueError):
            store.validate_iteration(bad_status)


if __name__ == "__main__":
    unittest.main()
