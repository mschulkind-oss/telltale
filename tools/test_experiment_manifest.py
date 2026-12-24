import json
import tempfile
import unittest
from pathlib import Path

import experiment_manifest as em


class ExperimentManifestTests(unittest.TestCase):
    def test_valid_manifest_with_optional_cross_repo_fields(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            renders = root / "renders"
            renders.mkdir()
            (renders / "demo.html").write_text(
                '<html><body><div class="prose-overview">Plain summary.</div></body></html>',
                encoding="utf-8",
            )
            data = {
                "id": "pareto-cost-latency-v1",
                "name": "Pareto Cost vs Latency v1",
                "stream": "benchmarks",
                "started_at": "2026-12-24T05:00:00Z",
                "ended_at": "2026-12-24T05:30:00Z",
                "status": "done",
                "scope": "study",
                "summary": "Evaluated 4 seats across 12 prompts.",
                "commits": ["abc1234"],
                "reports": [{"label": "Report", "path": "demo.html"}],
                "source_repo": "seatbench",
                "seat": "gemini-carbon-high",
                "disposition": "good",
                "tags": ["pareto", "latency"],
                "provenance": {"tool": "tillr-trace", "version": 1},
            }
            errs = em.validate_manifest_dict(
                data,
                repo_root=root,
                reports_dir=renders,
                allowed_streams={"benchmarks", "audio"},
            )
            self.assertEqual(errs, [])

    def test_rejects_disallowed_stream_and_missing_prose_overview(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            renders = root / "renders"
            renders.mkdir()
            (renders / "bare.html").write_text("<html><body>No overview</body></html>", encoding="utf-8")
            data = {
                "id": "bad-exp",
                "name": "Bad Exp",
                "stream": "unknown-stream",
                "started_at": "2026-12-24T05:00:00Z",
                "ended_at": None,
                "status": "done",
                "summary": "Missing ended_at and prose.",
                "commits": [],
                "reports": [{"label": "Bare", "path": "bare.html"}],
            }
            errs = em.validate_manifest_dict(
                data,
                repo_root=root,
                reports_dir=renders,
                allowed_streams={"benchmarks"},
            )
            joined = "\n".join(errs)
            self.assertIn("invalid stream", joined)
            self.assertIn("ended_at", joined)
            self.assertIn("prose overview", joined)

    def test_scaffold_and_validate_cli_roundtrip(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            exp_dir = root / "docs" / "experiments"
            rc = em.main([
                "scaffold",
                "--id",
                "ab-mix-check",
                "--name",
                "A/B Mix Check",
                "--stream",
                "listening-queue",
                "--summary",
                "Compared two drum bus masters.",
                "--source-repo",
                "potato-music-lab",
                "--disposition",
                "active",
                "--tag",
                "audio",
                "--experiments-dir",
                str(exp_dir),
            ])
            self.assertEqual(rc, 0)
            out_file = exp_dir / "ab-mix-check.json"
            self.assertTrue(out_file.is_file())
            parsed = json.loads(out_file.read_text(encoding="utf-8"))
            self.assertEqual(parsed["source_repo"], "potato-music-lab")
            self.assertEqual(parsed["disposition"], "active")

            rc_val = em.main([
                "validate",
                "--experiments-dir",
                str(exp_dir),
                "--repo-root",
                str(root),
                "--streams",
                "listening-queue,benchmarks",
            ])
            self.assertEqual(rc_val, 0)


if __name__ == "__main__":
    unittest.main()
