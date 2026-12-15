"""sync.py'nin ağ gerektirmeyen parçaları: adlar, hata mesajları, log sırası, iptal, sahipsiz işler,
watch_folder. Çalıştırma: python -m unittest discover -s tests (automation/ klasöründe)."""
import os
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import sync  # noqa: E402

J1 = "0b6f3a52-6a4e-4c1d-8f2e-3c9d1a7b5e01"


class FakeResponse:
    def __init__(self, status, body=None, text=""):
        self.status_code = status
        self._body = body
        self.text = text

    def json(self):
        if self._body is None:
            raise ValueError("no json")
        return self._body


class FakeBridge:
    """Siteye gidecek çağrıları kaydeder."""

    def __init__(self):
        self.token = "t" * 64
        self.url = "http://site"
        self.anon_key = "anon"
        self.calls = []

    def call(self, action, body=None):
        self.calls.append((action, body))
        return {"status": (body or {}).get("status", "done"), "attachmentId": None, "notice": None}

    def rpc(self, name, params):
        self.calls.append((name, params))
        return {"queued": {}, "cancel": [], "running": []}


def make_worker(bridge=None, kinds=("note", "exam", "prompt")):
    engines = sync.Engines(kinds=list(kinds))
    return sync.Worker(bridge or FakeBridge(), engines, folder=False)


class NamesTest(unittest.TestCase):
    def test_safe_filename_keeps_turkish_and_drops_path_parts(self):
        self.assertEqual(sync.safe_filename("Fizik 2/hafta:3?.pdf"), "Fizik 2_hafta_3_.pdf")
        self.assertEqual(sync.safe_filename("  ..  "), "dosya")
        self.assertEqual(sync.safe_filename("Çalışma Notları.tex"), "Çalışma Notları.tex")
        long = sync.safe_filename("a" * 300 + ".pdf")
        self.assertLessEqual(len(long), 120)
        self.assertTrue(long.endswith(".pdf"))

    def test_unique_path_numbers_a_second_file(self):
        with tempfile.TemporaryDirectory() as folder:
            first = sync.unique_path(Path(folder), "not.pdf")
            first.write_bytes(b"x")
            self.assertEqual(sync.unique_path(Path(folder), "not.pdf").name, "not (2).pdf")


class ErrorMessageTest(unittest.TestCase):
    def test_reads_postgrest_and_edge_function_errors(self):
        self.assertEqual(sync._error_message(FakeResponse(403, {"code": "28000", "message": "Çalıştırıcı geçersiz"})),
                         "Çalıştırıcı geçersiz")
        self.assertEqual(sync._error_message(FakeResponse(400, {"error": {"code": "bad_request", "message": "Dolu"}})), "Dolu")
        self.assertEqual(sync._error_message(FakeResponse(502, None, "Bad gateway")), "Bad gateway")

    def test_conflict_is_the_instance_code(self):
        self.assertTrue(sync.BridgeError("x", code="55006").conflict)
        self.assertFalse(sync.BridgeError("x", code="28000").conflict)


class RunningJobTest(unittest.TestCase):
    def test_failure_names_first_and_last_error_with_the_fix(self):
        job = sync.RunningJob("j", "note", "Hafta 3")
        self.assertEqual(job.failure("PDF derlenemedi"), "PDF derlenemedi")
        job.errors += ["Yetersiz kredi (402): ...", "Not üretimi: kalıcı hata", "API'den yanıt alınamadı"]
        job.first_fix = "OpenRouter hesabına kredi yükleyin"
        self.assertEqual(job.failure("x"), "Yetersiz kredi (402): ... → API'den yanıt alınamadı (💡 OpenRouter hesabına kredi yükleyin)")

    def test_label_does_not_repeat_the_kind(self):
        self.assertEqual(sync.RunningJob("j", "prompt", "Prompt önerisi: 4 soru").label, "Prompt önerisi: 4 soru")
        self.assertEqual(sync.RunningJob("j", "note", "Hafta 3").label, "Not temizleme: Hafta 3")


class ShipperTest(unittest.TestCase):
    def test_lines_carry_their_job_and_a_step_its_numbers(self):
        shipper = sync.LogShipper(FakeBridge())
        shipper.add("main", {"level": "step", "message": "PDF derleniyor...", "step": 3, "total": 3}, "job-1")
        shipper.add("sync", {"level": "ok", "message": "Bitti"}, None)
        first, second = shipper.buffer
        self.assertEqual((first["job"], first["message"], first["step"]), ("job-1", "[3/3] PDF derleniyor...", 3))
        self.assertNotIn("job", second)

    def test_a_full_buffer_drops_the_oldest_and_says_so(self):
        bridge = FakeBridge()
        shipper = sync.LogShipper(bridge)
        with mock.patch.object(sync, "LOG_BUFFER_MAX", 5):
            for n in range(8):
                shipper.add("sync", {"level": "info", "message": str(n)}, None)
        self.assertEqual([line["message"] for line in shipper.buffer], ["3", "4", "5", "6", "7"])
        self.assertTrue(shipper.flush())
        sent = bridge.calls[0][1]["p_lines"]
        self.assertIn("3 log satırı gönderilemedi", sent[0]["message"])

    def test_an_unreachable_site_keeps_the_lines(self):
        bridge = FakeBridge()
        bridge.rpc = mock.Mock(side_effect=sync.BridgeError("yok", transient=True))
        shipper = sync.LogShipper(bridge)
        shipper.add("sync", {"level": "info", "message": "x"}, None)
        with mock.patch("builtins.print"):
            self.assertFalse(shipper.flush())
        self.assertEqual(len(shipper.buffer), 1)


class CancelTest(unittest.TestCase):
    def tearDown(self):
        sync._context.job = None

    def test_a_canceled_job_stops_at_its_next_engine_line_once(self):
        job = sync.RunningJob("j", "note", "Hafta 3")
        sync._context.job = job
        listener = sync.engine_listener("main")
        listener({"level": "info", "message": "devam"})
        job.cancel_requested.set()
        with self.assertRaises(sync.JobCanceled):
            listener({"level": "info", "message": "dur"})
        listener({"level": "info", "message": "kapanış logu"})  # finish_job's own lines go through

    def test_job_canceled_escapes_except_exception(self):
        with self.assertRaises(sync.JobCanceled):
            try:
                raise sync.JobCanceled()
            except Exception:  # noqa: BLE001 — what the engines catch
                self.fail("JobCanceled must not be an Exception")


class StateTest(unittest.TestCase):
    def test_a_cancel_reaches_the_running_job(self):
        worker = make_worker()
        job = worker.register({"id": J1, "kind": "exam", "title": "Sınav"})
        with mock.patch("builtins.print"):
            worker.apply_state({"queued": {"note": 2}, "cancel": [J1], "running": [J1]})
        self.assertTrue(job.cancel_requested.is_set())
        self.assertEqual(worker.queued, {"note": 2})

    def test_an_unknown_job_asked_to_stop_is_ended_as_canceled(self):
        bridge = FakeBridge()
        worker = make_worker(bridge)
        with mock.patch("builtins.print"):
            worker.apply_state({"cancel": ["lost"], "running": ["lost"]})
        self.assertEqual(bridge.calls[0][0], "finish")
        self.assertEqual((bridge.calls[0][1]["jobId"], bridge.calls[0][1]["status"]), ("lost", "canceled"))

    def test_a_job_running_here_by_the_site_but_unknown_is_failed_after_a_grace(self):
        bridge = FakeBridge()
        worker = make_worker(bridge)
        with mock.patch("builtins.print"):
            worker.apply_state({"running": ["ghost"]})
            self.assertEqual(bridge.calls, [])
            worker.orphans["ghost"] = time.time() - sync.ORPHAN_SECONDS - 1
            worker.apply_state({"running": ["ghost"]})
        self.assertEqual((bridge.calls[0][1]["jobId"], bridge.calls[0][1]["status"]), ("ghost", "failed"))

    def test_slots_split_notes_from_exams(self):
        worker = make_worker(kinds=("exam", "prompt"))
        self.assertEqual(worker.slot_kinds, {"notes": [], "exams": ["exam", "prompt"]})


class FolderTest(unittest.TestCase):
    def test_a_pdf_is_taken_once_its_size_holds_still(self):
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(sync, "WATCH_DIR", Path(folder)):
            worker = make_worker()
            pdf = Path(folder) / "not.pdf"
            pdf.write_bytes(b"%PDF-1.4 half written")
            (Path(folder) / ".gizli.pdf").write_bytes(b"x")
            (Path(folder) / "foto.png").write_bytes(b"x")
            self.assertIsNone(worker.next_folder_pdf())          # first sight
            worker.folder_seen[pdf] = (pdf.stat().st_size, time.time() - sync.STABLE_SECONDS - 1)
            self.assertEqual(worker.next_folder_pdf(), pdf)       # unchanged long enough
            pdf.write_bytes(b"%PDF-1.4 half written, now longer")
            self.assertIsNone(worker.next_folder_pdf())          # still being written
            self.assertTrue(worker.folder_pending())


class UsageTest(unittest.TestCase):
    def test_usage_as_the_site_reads_it(self):
        usage = mock.Mock(calls=2, prompt_tokens=10, completion_tokens=5, cost=0.12345678, has_cost=True)
        self.assertEqual(sync.usage_dict(usage), {"calls": 2, "promptTokens": 10, "completionTokens": 5, "cost": 0.123457})
        usage.has_cost = False
        self.assertIsNone(sync.usage_dict(usage)["cost"])
        self.assertIsNone(sync.usage_dict(None))


if __name__ == "__main__":
    unittest.main()


class ModelChoiceTests(unittest.TestCase):
    """Sitede seçilen model ve düşünme seviyesi yalnızca o iş için geçerli."""

    def test_reads_only_a_model_id_and_a_known_level(self):
        self.assertEqual(sync.job_model({"model": "anthropic/claude-opus-5.5"}), "anthropic/claude-opus-5.5")
        self.assertEqual(sync.job_model({"model": "openai/gpt-5.5:free"}), "openai/gpt-5.5:free")
        self.assertIsNone(sync.job_model({"model": "rm -rf /"}))
        self.assertIsNone(sync.job_model({"model": "a/" + "b" * 200}))
        self.assertIsNone(sync.job_model({}))
        self.assertEqual(sync.job_effort({"effort": "high"}), "high")
        self.assertIsNone(sync.job_effort({"effort": "huge"}))
        self.assertIsNone(sync.job_effort(None))

    def test_the_choice_lasts_for_the_job_only(self):
        engine = type("Engine", (), {"MODEL": "env/model", "DEFAULT_MODEL": "env/model", "REASONING_EFFORT": None})
        with sync.Worker.model_choice(engine, {"model": "google/gemini-3.1-pro", "effort": "low"}):
            self.assertEqual(engine.MODEL, "google/gemini-3.1-pro")
            self.assertEqual(engine.REASONING_EFFORT, "low")
        self.assertEqual(engine.MODEL, "env/model")
        self.assertIsNone(engine.REASONING_EFFORT)
        with sync.Worker.model_choice(engine, {"validate": True}):
            self.assertEqual(engine.MODEL, "env/model")
            self.assertIsNone(engine.REASONING_EFFORT)



# ── Güvenlik R-19 ─────────────────────────────

class SecurityR19Test(unittest.TestCase):
    def test_safe_job_id_accepts_only_a_lowercase_uuid(self):
        self.assertEqual(sync.safe_job_id(J1), J1)
        for bad in ["../../etc", J1.upper(), J1 + "/..", "", None, "{" + J1 + "}"]:
            with self.assertRaises(ValueError, msg=repr(bad)):
                sync.safe_job_id(bad)

    def test_work_path_stays_inside_work_dir(self):
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(sync, "WORK_DIR", Path(tmp) / "web"):
            inside = sync.work_path(J1)
            self.assertTrue(inside.is_relative_to((Path(tmp) / "web").resolve()))
            for bad in ["..", "../x", "/etc", ""]:
                with self.assertRaises(ValueError, msg=repr(bad)):
                    sync.work_path(bad)

    def test_mask_secrets_hides_keys_and_tokens(self):
        text = ("anahtar sk-or-v1-abcdef1234567890abcdef ve Authorization: Bearer abc.def-ghijklmnop "
                "https://x.test/o?X-Amz-Signature=deadbeefcafe&x=1 token=" + "a" * 64)
        masked = sync.mask_secrets(text)
        for secret in ["abcdef1234567890", "abc.def-ghijklmnop", "deadbeefcafe", "a" * 64]:
            self.assertNotIn(secret, masked)
        self.assertEqual(sync.mask_secrets("Sayfa 3/12 işlendi"), "Sayfa 3/12 işlendi")
