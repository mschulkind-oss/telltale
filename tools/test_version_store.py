import resource
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import version_store as vs


def _cpu_seconds(fn) -> float:
    r0 = resource.getrusage(resource.RUSAGE_SELF)
    fn()
    r1 = resource.getrusage(resource.RUSAGE_SELF)
    return (r1.ru_utime - r0.ru_utime) + (r1.ru_stime - r0.ru_stime)


class VersionStoreTests(unittest.TestCase):
    def _make_record(self, idx: int) -> dict:
        vid = f"v{idx:04d}"
        return {
            "schema": vs.VERSION_SCHEMA,
            "id": vid,
            "label": vid,
            "status": "locked" if idx < 499 else "active",
            "predecessor": None if idx == 0 else f"v{idx - 1:04d}",
            "created_at": f"2026-12-01T00:{idx // 60:02d}:{idx % 60:02d}Z",
            "source": {"commit": f"sha{idx:04d}"},
            "parameters": {f"p{p}": idx + 100 if p == idx % 10 else p for p in range(10)},
            "items": {f"k{k}": {"revision": f"r{idx}" if k == idx % 10 else "r0"} for k in range(10)},
            "renders": {f"slot_{s}": f"media/{vid if s == idx % 8 else 'v0000'}/s{s}.png" for s in range(8)},
        }

    def test_write_order_and_diff(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            vs.write_version(d, self._make_record(1), rebuild=False)
            vs.write_version(d, self._make_record(0), rebuild=False)
            idx = vs.load_index(d)
            self.assertEqual(idx["order"], ["v0000", "v0001"])
            self.assertEqual(idx["latest_id"], "v0001")
            diff = vs.diff_versions(self._make_record(0), self._make_record(1))
            self.assertTrue(diff["parameters"]["changed"])
            self.assertTrue(diff["items"]["changed"])
            self.assertTrue(any(r["changed"] for r in diff["renders"]["paired"]))

    def test_cpu_budget_500_versions(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            for i in range(500):
                vs.write_version(d, self._make_record(i), rebuild=False)
            build_cpu = _cpu_seconds(lambda: vs.rebuild_index(d))
            self.assertLessEqual(build_cpu, 1.5, f"rebuild_index(500) took {build_cpu:.4f} CPU-s")
            load_cpu = _cpu_seconds(lambda: vs.load_index(d))
            self.assertLessEqual(load_cpu, 0.05, f"load_index(500) took {load_cpu:.4f} CPU-s")
            print(f"\n[perf-cpu-py] 500 versions: build={build_cpu:.4f}s cached_load={load_cpu:.4f}s")


if __name__ == "__main__":
    unittest.main()
