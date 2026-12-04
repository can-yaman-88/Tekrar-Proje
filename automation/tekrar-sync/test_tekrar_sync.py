"""Unit tests for automation/tekrar-sync/tekrar_sync.py (Python 3 stdlib unittest)."""

from __future__ import annotations

import datetime
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from typing import Any

# Support `python3 -I -m unittest discover automation/tekrar-sync` cleanly.
_HERE = str(Path(__file__).resolve().parent)
if _HERE not in sys.path:
    sys.path.insert(0, _HERE)

import tekrar_sync  # noqa: E402


class FakeSyncServer:
    """In-memory stand-in for `/functions/v1/agent-sync`."""

    def __init__(self, *, offline: bool = False) -> None:
        self.offline = offline
        self.files: dict[str, dict[str, Any]] = {}
        self.pdfs: dict[str, tuple[dict[str, Any], bytes]] = {}
        self.heartbeats: list[dict[str, Any]] = []

    def seed_file(self, path: str, content: str, version: int = 1) -> None:
        self.files[path] = {
            "path": path,
            "content": content,
            "version": version,
            "sha256": tekrar_sync.sha256_text(content),
            "sizeBytes": len(content.encode("utf-8")),
            "actor": "claude_chat",
            "updatedAt": "2026-12-05T10:00:00Z",
        }

    def seed_pdf(
        self,
        pdf_id: str,
        *,
        title: str,
        course_code: str | None,
        course_name: str | None,
        file_role: str = "study_material",
        category: str = "summary",
        payload: bytes = b"%PDF-1.4\n%fake\n",
    ) -> None:
        self.pdfs[pdf_id] = (
            {
                "id": pdf_id,
                "title": title,
                "courseCode": course_code,
                "courseName": course_name,
                "fileRole": file_role,
                "category": category,
                "origin": "mcp",
                "sha256": tekrar_sync.sha256_bytes(payload),
                "sizeBytes": len(payload),
                "updatedAt": "2026-12-05T10:00:00Z",
            },
            payload,
        )

    def _check_online(self) -> None:
        if self.offline:
            raise tekrar_sync.OfflineError("network unreachable")

    def get_manifest(self) -> dict[str, Any]:
        self._check_online()
        return {
            "ok": True,
            "serverTime": "2026-12-05T10:00:00Z",
            "files": [
                {k: v for k, v in row.items() if k != "content"}
                for row in self.files.values()
            ],
        }

    def get_file(self, path: str) -> dict[str, Any]:
        self._check_online()
        if path not in self.files:
            raise tekrar_sync.SyncError(f"404: {path}")
        return dict(self.files[path])

    def put_file(self, path: str, content: str, if_version: int | str) -> dict[str, Any]:
        self._check_online()
        existing = self.files.get(path)
        if if_version == "new":
            if existing is not None:
                raise tekrar_sync.VersionConflictError(
                    path, existing["version"], existing["content"], existing["sha256"]
                )
            self.seed_file(path, content, version=1)
            return dict(self.files[path])
        if existing is None:
            raise tekrar_sync.SyncError(f"404: {path}")
        if existing["version"] != if_version:
            raise tekrar_sync.VersionConflictError(
                path, existing["version"], existing["content"], existing["sha256"]
            )
        self.seed_file(path, content, version=existing["version"] + 1)
        return dict(self.files[path])

    def list_library_pdfs(self) -> list[dict[str, Any]]:
        self._check_online()
        return [dict(meta) for meta, _ in self.pdfs.values()]

    def download_library_pdf(self, pdf_id: str) -> bytes:
        self._check_online()
        return self.pdfs[pdf_id][1]

    def send_heartbeat(self, synced_at: str, conflicts: list[dict[str, str]]) -> dict[str, Any]:
        self._check_online()
        self.heartbeats.append({"syncedAt": synced_at, "conflicts": list(conflicts)})
        return {"ok": True, "lastLocalSyncAt": synced_at}


class TekrarSyncTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.base = Path(self._tmp.name)
        self.root = self.base / "Notlar"
        self.root.mkdir(parents=True)
        self.state_dir = self.base / "state"
        self.state_dir.mkdir(parents=True)
        self.config = tekrar_sync.SyncConfig(
            root=self.root,
            server_url="https://example.supabase.co/functions/v1/agent-sync",
            course_dirs={"ME 202": "Termodinamik"},
        )
        self.fixed_now = lambda: datetime.datetime(2026, 12, 5, 14, 30, tzinfo=datetime.timezone.utc)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_token_permission_0600_required(self) -> None:
        tok_path = self.base / "token"
        valid_token = "tsync_" + ("a" * 64)
        tok_path.write_text(valid_token + "\n", encoding="utf-8")

        # 0644 MUST be rejected
        os.chmod(tok_path, 0o644)
        with self.assertRaises(tekrar_sync.TokenPermissionError):
            tekrar_sync.read_token_strict(tok_path)

        # 0600 MUST succeed
        os.chmod(tok_path, 0o600)
        self.assertEqual(tekrar_sync.read_token_strict(tok_path), valid_token)

    def test_setup_saves_token_0600_and_config_once(self) -> None:
        old_umask = os.umask(0o022)
        try:
            tok_path = self.base / "cfg" / "token"
            saved = tekrar_sync.save_token(tok_path, "  tsync_" + ("b" * 64) + "\n")
        finally:
            os.umask(old_umask)
        self.assertEqual(os.stat(saved).st_mode & 0o777, 0o600)
        self.assertEqual(tekrar_sync.read_token_strict(tok_path), "tsync_" + ("b" * 64))
        with self.assertRaises(tekrar_sync.SyncError):
            tekrar_sync.save_token(tok_path, "eyJhbGciOi.not-a-sync-token")

        cfg = self.base / "cfg" / "config.json"
        url = "https://ornek.supabase.co/functions/v1/agent-sync"
        self.assertEqual(tekrar_sync.write_default_config(cfg, url), cfg)
        self.assertEqual(json.loads(cfg.read_text(encoding="utf-8"))["server_url"], url)
        self.assertIsNone(tekrar_sync.write_default_config(cfg, "https://baska.example/functions/v1/agent-sync"))
        self.assertEqual(json.loads(cfg.read_text(encoding="utf-8"))["server_url"], url)

    def test_server_url_must_be_https_unless_local(self) -> None:
        tekrar_sync.check_server_url("https://ornek.supabase.co/functions/v1/agent-sync")
        tekrar_sync.check_server_url("http://127.0.0.1:54321/functions/v1/agent-sync")
        tekrar_sync.check_server_url("http://localhost:54321/functions/v1/agent-sync")
        for bad in ("http://ornek.supabase.co/functions/v1/agent-sync", "ftp://x/y", "", "https://"):
            with self.assertRaises(tekrar_sync.SyncError, msg=bad):
                tekrar_sync.check_server_url(bad)

    def test_bidirectional_pull_push_and_pdfs(self) -> None:
        server = FakeSyncServer()
        server.seed_file("memory/profil.md", "# Profil\nTermodinamik çalışıyor.\n", version=1)
        server.seed_pdf(
            "11111111-1111-4111-8111-111111111111",
            title="ME202_Carnot_Ozet.pdf",
            course_code="ME 202",
            course_name="Thermodynamics",
            file_role="study_material",
            category="summary",
            payload=b"%PDF-1.4\nnotes-body\n",
        )
        server.seed_pdf(
            "22222222-2222-4222-8222-222222222222",
            title="ME202_Vize_2024.pdf",
            course_code="ME 202",
            course_name="Thermodynamics",
            file_role="past_exam",
            category="exam",
            payload=b"%PDF-1.4\nexam-body\n",
        )

        # Local-only markdown in _Genel/
        genel_file = self.root / "_Genel" / "hedefler.md"
        genel_file.parent.mkdir(parents=True)
        genel_file.write_text("# Hedefler\nVize > 85\n", encoding="utf-8")

        summary = tekrar_sync.sync_once(self.config, server, self.state_dir, now_fn=self.fixed_now)
        self.assertEqual(summary.pulled_files, ["memory/profil.md"])
        self.assertEqual(summary.pushed_files, ["_Genel/hedefler.md"])
        self.assertEqual(summary.conflicts, [])
        self.assertEqual(len(summary.downloaded_pdfs), 2)

        # Verify local files & PDF course/role folders
        self.assertEqual((self.root / "memory/profil.md").read_text(encoding="utf-8"), "# Profil\nTermodinamik çalışıyor.\n")
        self.assertIn("_Genel/hedefler.md", server.files)
        self.assertEqual(
            (self.root / "Termodinamik/Notlar/ME202_Carnot_Ozet.pdf").read_bytes(),
            b"%PDF-1.4\nnotes-body\n",
        )
        self.assertEqual(
            (self.root / "Termodinamik/Sınavlar/ME202_Vize_2024.pdf").read_bytes(),
            b"%PDF-1.4\nexam-body\n",
        )
        self.assertEqual(len(server.heartbeats), 1)

        # Second sync with local edit pushes version 2
        (self.root / "memory/profil.md").write_text("# Profil\nGüncellendi.\n", encoding="utf-8")
        summary2 = tekrar_sync.sync_once(self.config, server, self.state_dir, now_fn=self.fixed_now)
        self.assertEqual(summary2.pushed_files, ["memory/profil.md"])
        self.assertEqual(server.files["memory/profil.md"]["version"], 2)
        self.assertEqual(server.files["memory/profil.md"]["content"], "# Profil\nGüncellendi.\n")
        # PDFs already match SHA → not re-downloaded
        self.assertEqual(summary2.downloaded_pdfs, [])

    def test_two_sided_conflict_keeps_server_and_saves_conflict_copy_both_sides(self) -> None:
        server = FakeSyncServer()
        server.seed_file("memory/not.md", "Başlangıç\n", version=1)

        # Initial sync establishes shared baseline
        tekrar_sync.sync_once(self.config, server, self.state_dir, now_fn=self.fixed_now)

        # Both sides change concurrently
        server.seed_file("memory/not.md", "Sunucu sürümü\n", version=2)
        (self.root / "memory/not.md").write_text("Yerel sürüm\n", encoding="utf-8")

        summary = tekrar_sync.sync_once(self.config, server, self.state_dir, now_fn=self.fixed_now)
        self.assertEqual(len(summary.conflicts), 1)
        conflict_rel = "memory/not (çakışma 2026-12-05 1430).md"
        self.assertEqual(summary.conflicts[0]["conflictPath"], conflict_rel)

        # Original path locally now holds server version
        self.assertEqual((self.root / "memory/not.md").read_text(encoding="utf-8"), "Sunucu sürümü\n")
        # Local version preserved in conflict copy locally AND uploaded to Tekrar
        self.assertEqual((self.root / conflict_rel).read_text(encoding="utf-8"), "Yerel sürüm\n")
        self.assertIn(conflict_rel, server.files)
        self.assertEqual(server.files[conflict_rel]["content"], "Yerel sürüm\n")
        # Heartbeat reported conflict
        self.assertEqual(len(server.heartbeats[-1]["conflicts"]), 1)

    def test_never_deletes_on_either_side(self) -> None:
        server = FakeSyncServer()
        server.seed_file("memory/kalici.md", "Önemli bilgi\n", version=1)
        tekrar_sync.sync_once(self.config, server, self.state_dir, now_fn=self.fixed_now)

        # Remove local file: sync restores it from server rather than deleting server copy
        os.remove(self.root / "memory/kalici.md")
        summary = tekrar_sync.sync_once(self.config, server, self.state_dir, now_fn=self.fixed_now)
        self.assertEqual(summary.pulled_files, ["memory/kalici.md"])
        self.assertIn("memory/kalici.md", server.files)
        self.assertTrue((self.root / "memory/kalici.md").exists())

        # Remove from server manifest (e.g. archived): local file is NEVER deleted
        del server.files["memory/kalici.md"]
        local_only_content = (self.root / "memory/kalici.md").read_text(encoding="utf-8")
        tekrar_sync.sync_once(self.config, server, self.state_dir, now_fn=self.fixed_now)
        self.assertTrue((self.root / "memory/kalici.md").exists())
        self.assertEqual((self.root / "memory/kalici.md").read_text(encoding="utf-8"), local_only_content)

    def test_path_containment_blocks_traversal_and_outside_writes(self) -> None:
        for bad in ["../disari.md", "/etc/passwd", "memory/../../disari.md", "memory\\evil.md", "memory/\x00a.md"]:
            with self.assertRaises(tekrar_sync.SyncError, msg=bad):
                tekrar_sync.safe_local_path(self.root, bad)

    def test_offline_exits_silently_with_code_zero(self) -> None:
        tok_path = self.base / "token"
        tok_path.write_text("tsync_" + ("b" * 64) + "\n", encoding="utf-8")
        os.chmod(tok_path, 0o600)

        cfg_path = self.base / "config.json"
        # Port 1 on loopback refuses connections immediately (offline simulation)
        cfg_path.write_text(
            json.dumps(
                {
                    "root": str(self.root),
                    "server_url": "http://127.0.0.1:1/functions/v1/agent-sync",
                    "course_dirs": {},
                    "timeout_seconds": 1.0,
                }
            ),
            encoding="utf-8",
        )
        rc = tekrar_sync.main(
            ["--once", "--config", str(cfg_path), "--token-file", str(tok_path), "--state-dir", str(self.state_dir)]
        )
        self.assertEqual(rc, 0)

        # Direct OfflineError from client also marks offline without raising
        offline_server = FakeSyncServer(offline=True)
        summary = tekrar_sync.sync_once(self.config, offline_server, self.state_dir, now_fn=self.fixed_now)
        self.assertTrue(summary.offline)

    def test_dry_run_writes_nothing_and_seed_uploads_memory(self) -> None:
        server = FakeSyncServer()
        server.seed_file("memory/uzak.md", "Uzak\n", version=1)
        local_mem = self.root / "memory/yerel.md"
        local_mem.parent.mkdir(parents=True)
        local_mem.write_text("Yerel hafıza\n", encoding="utf-8")

        dry = tekrar_sync.sync_once(self.config, server, self.state_dir, dry_run=True, now_fn=self.fixed_now)
        self.assertTrue(dry.dry_run)
        self.assertEqual(dry.pulled_files, ["memory/uzak.md"])
        self.assertEqual(dry.pushed_files, ["memory/yerel.md"])
        self.assertFalse((self.root / "memory/uzak.md").exists())
        self.assertNotIn("memory/yerel.md", server.files)
        self.assertEqual(server.heartbeats, [])

        # --seed memory uploads only memory/** without pulling or downloading PDFs
        seeded = tekrar_sync.sync_once(self.config, server, self.state_dir, seed_prefix="memory", now_fn=self.fixed_now)
        self.assertEqual(seeded.pushed_files, ["memory/yerel.md"])
        self.assertIn("memory/yerel.md", server.files)
        self.assertFalse((self.root / "memory/uzak.md").exists())


if __name__ == "__main__":
    unittest.main()
