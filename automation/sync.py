#!/usr/bin/env python3
"""
Rondelet Otomasyon Köprüsü
========================
Eskiden Drive ile bu klasör arasında dosya taşırdı. Artık ilk yükleme web sitesine yapılıyor:
sync.py, sitedeki "Not otomasyonu" sayfasıyla bu klasördeki otomasyonu birbirine bağlar.

- Siteye yüklenen el yazısı PDF'ler   → main.py ile temize çekilir    → PDF Dosyalar'a, .tex siteye
- Sitede istenen sınavlar            → examiner_5.py ile hazırlanır  → PDF Dosyalar'a, .tex siteye
- "AI ile değiştir" prompt önerileri → examiner_5.py ile hazırlanır  → sitede farkıyla onaylanır
- watch_folder/'a bırakılan PDF'ler   → siteye iş olarak gönderilir, aynı yoldan işlenir
- Tüm loglar (sync, main, examiner)  → ekrana, logs/*.log dosyalarına ve sitenin Loglar sekmesine
- İsteğe bağlı Drive senkronizasyonu (--drive ya da DRIVE_SYNC=1), eskisi gibi:
    Drive Notlar/Giriş  → watch_folder/ (oradan siteye iş olarak)
    Drive Notlar/TEX    → tex/
    Drive Notlar/Fişler → receipt-automation/receipts/
    output/, exams/, multiple_exams/ → Drive Notlar/Çıkış
- Notlar ve sınavlar sırayla işlenir; bir not temizlenirken bir sınav da hazırlanabilir
- Sitede "İptal" denen iş bir sonraki adımında durur; kapanan makinedeki iş sitede "başarısız" olur

Kurulum:
  1. pip install -r requirements.txt     (LaTeX ve poppler da kurulu olmalı)
  2. Sitede Not otomasyonu → "Çalıştırıcı bağla": verilen satırları bu klasördeki .env dosyasına ekle
  3. python sync.py

Kullanım:
  python sync.py              # Sürekli çalışır: siteyi dinler, işleri yapar
  python sync.py --once       # Sıradaki işleri (Drive açıksa bir Drive turunu da) bitirir ve çıkar
  python sync.py --check      # Bağlantıyı ve gereksinimleri kontrol eder, çıkar
  python sync.py --drive      # Drive senkronizasyonunu da açar
  python sync.py --no-folder  # watch_folder/'daki PDF'leri siteye gönderme

Ortam değişkenleri (.env):
  TEKRAR_URL            Sitenin Supabase adresi           ┐
  TEKRAR_ANON_KEY       Sitenin herkese açık anahtarı      ├ "Çalıştırıcı bağla" penceresinden
  TEKRAR_WORKER_TOKEN   Bu makinenin anahtarı (gizli)      ┘
  OPENROUTER_API_KEY    Zorunlu (main.py ve examiner_5.py)
  NOTE_MODEL, EXAM_MODEL, VALIDATOR_MODEL   İsteğe bağlı model seçimleri (sitede model seçilmeyen işler
                        NOTE_MODEL/EXAM_MODEL ile yazılır; seçilen model ve düşünme seviyesi o işe özeldir)
  DRIVE_SYNC=1          Drive senkronizasyonunu açar (--drive ile aynı)
  POLL_SECONDS          Siteye kaç saniyede bir bakılacağı (varsayılan 3)
  KEEP_LOCAL_COPIES=1   Çıktıların kopyası output/ ve exams/ klasörlerinde de kalsın
                        (Drive açıkken varsayılan: Drive Çıkış'a oradan gider)
"""

import os
import re
import sys
import json
import time
import fcntl
import shutil
import signal
import socket
import logging
import argparse
import platform
import threading
import subprocess
import uuid
from pathlib import Path
from datetime import datetime, timedelta, timezone
from contextlib import contextmanager
from dataclasses import dataclass, field
from logging.handlers import RotatingFileHandler

try:
    import requests
except ImportError:
    print("❌ pip install requests")
    sys.exit(1)

# --- AYARLAR ---
BASE_DIR = Path(__file__).resolve().parent   # Klasörler, script hangi dizinden çalıştırılırsa çalıştırılsın buraya göre
sys.path.insert(0, str(BASE_DIR))            # main.py ve examiner_5.py bu dosyanın yanında


def load_env_file(path: Path):
    """.env dosyasındaki KEY=VALUE satırlarını okur (ortamda zaten olanlar korunur)."""
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.removeprefix("export ").strip(), value.strip().strip("'\""))


load_env_file(BASE_DIR / ".env")


def env_flag(name, default=False):
    value = os.getenv(name)
    if value is None or not value.strip():
        return default
    return value.strip().lower() in ("1", "true", "yes", "evet", "on")


def env_number(name, default, low, high):
    try:
        return min(max(float(os.getenv(name, default)), low), high)
    except ValueError:
        return default


VERSION = "2026.10.22"
TEKRAR_URL = os.getenv("TEKRAR_URL", "").strip().rstrip("/")
TEKRAR_ANON_KEY = os.getenv("TEKRAR_ANON_KEY", "").strip()
WORKER_TOKEN = os.getenv("TEKRAR_WORKER_TOKEN", "").strip()
FUNCTION_NAME = "note-automation"
INSTANCE_ID = uuid.uuid4().hex                        # Bu sync.py sürecinin kimliği: bir anahtarı aynı anda tek süreç kullanır
INSTANCE_CONFLICT = "55006"                           # Site: anahtar başka bir sync.py'de
STARTUP_WAIT_SECONDS = 45                             # Önceki süreç yeni kapandıysa sitenin bunu görmesi için beklenen süre

POLL_SECONDS = env_number("POLL_SECONDS", 3, 1, 60)   # Siteye bakma aralığı (saniye)
HTTP_TIMEOUT = 60                                     # Siteye yapılan tek bir çağrı için üst sınır
TRANSFER_TIMEOUT = 900                                # Dosya indirme/yükleme için üst sınır
HTTP_RETRIES = 3
LOG_FLUSH_SECONDS = 1.0                               # Loglar siteye en geç bu aralıkla gider
LOG_BATCH = 200                                       # Bir çağrıda en fazla bu kadar satır (site sınırı 500)
LOG_BUFFER_MAX = 5000                                 # Site ulaşılamazken bekletilen en fazla satır
ORPHAN_SECONDS = 30                                   # Sitede bu makinede görünüp burada bilinmeyen iş, bu kadar sonra kapatılır
STABLE_SECONDS = 3                                    # watch_folder'daki PDF bu kadar süre değişmeyince alınır
TEMP_KEEP_DAYS = 7                                    # Başarısız işlerin hata ayıklama klasörleri bu kadar gün saklanır

# Drive (isteğe bağlı, eski senkronizasyon)
REMOTE = "otomasyon"
DRIVE_IN = f"{REMOTE}:Notlar/Giriş"
DRIVE_OUT = f"{REMOTE}:Notlar/Çıkış"
DRIVE_TEX = f"{REMOTE}:Notlar/TEX"
DRIVE_RECEIPTS = f"{REMOTE}:Notlar/Fişler"
TEX_DIR = BASE_DIR / "tex"
WATCH_DIR = BASE_DIR / "watch_folder"
OUTPUT_DIR = BASE_DIR / "output"
EXAM_DIR = BASE_DIR / "exams"
MULTIPLE_EXAM_DIR = BASE_DIR / "multiple_exams"
RECEIPTS_DIR = BASE_DIR / "receipt-automation/receipts"
INTERVAL = 300        # Drive turları arası bekleme (saniye)
RCLONE_TIMEOUT = 900  # Tek bir rclone komutu için üst sınır (saniye)

LOG_DIR = BASE_DIR / "logs"
LOG_FILE = LOG_DIR / "sync.log"
LOCK_FILE = LOG_DIR / ".sync.lock"
TEMP_DIR = BASE_DIR / "temp"
WORK_DIR = TEMP_DIR / "web"                           # Siteden gelen işlerin indirilen ve üretilen dosyaları

KIND_LABEL = {"note": "Not temizleme", "exam": "Sınav", "prompt": "Prompt önerisi"}
CONTENT_TYPES = {"pdf": "application/pdf", "tex": "text/x-tex", "log": "text/plain"}


# --- LOG ---
class C:
    H = '\033[95m'; B = '\033[94m'; CN = '\033[96m'; G = '\033[92m'; W = '\033[93m'
    F = '\033[91m'; E = '\033[0m'; BO = '\033[1m'; D = '\033[2m'


ANSI_RE = re.compile(r"\033\[[0-9;]*m")
file_logger = logging.getLogger("sync")
file_logger.addHandler(logging.NullHandler())
file_logger.propagate = False

_context = threading.local()   # .job: bu iş parçacığının şu an yaptığı iş (loglar ona yazılır)
SHIPPER = None                 # LogShipper: loglar siteye bununla gider


def setup_file_logging():
    """Logları ekrana ek olarak logs/sync.log dosyasına da yazar (5 MB × 3 yedek)."""
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    handler = RotatingFileHandler(LOG_FILE, maxBytes=5 * 1024 * 1024, backupCount=3, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s | %(levelname)-7s | %(message)s"))
    file_logger.addHandler(handler)
    file_logger.setLevel(logging.INFO)


def current_job():
    return getattr(_context, "job", None)


# ── Güvenlik R-19: iş kimliği yol olmasın, sırlar loga girmesin ──

def safe_job_id(value) -> str:
    """Siteden gelen iş kimliği yalnızca küçük harfli bir UUID olabilir; klasör adı olarak kullanılır."""
    text = str(value)
    try:
        parsed = str(uuid.UUID(text))
    except (ValueError, AttributeError, TypeError):
        raise ValueError(f"Geçersiz iş kimliği: {text[:60]!r}") from None
    if parsed != text:
        raise ValueError(f"Geçersiz iş kimliği: {text[:60]!r}")
    return parsed


def work_path(name: str) -> Path:
    """WORK_DIR altındaki bir klasör; dışına çıkan ad reddedilir (silme öncesi denetim)."""
    root = WORK_DIR.resolve()
    path = (WORK_DIR / name).resolve()
    if path == root or not path.is_relative_to(root):
        raise ValueError(f"İş klasörü çalışma klasörünün dışında: {name[:60]!r}")
    return path


SECRET_PATTERNS = [
    (re.compile(r"\bsk-[A-Za-z0-9_\-]{12,}"), "sk-***"),
    (re.compile(r"(?i)\bbearer\s+[A-Za-z0-9._\-]{12,}"), "Bearer ***"),
    (re.compile(r"\beyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}"), "***jwt***"),
    (re.compile(r"\b[0-9a-f]{64}\b"), "***"),
    (re.compile(r"(?i)\b(api[_-]?key|apikey|token|access_token|refresh_token|key|password|secret)=([^&\s]+)"), r"\1=***"),
    (re.compile(r"(?i)([?&](?:X-Amz-Signature|X-Amz-Credential|signature|sig|token)=)[^&\s]+"), r"\1***"),
]


def mask_secrets(text: str) -> str:
    """Siteye giden log satırından anahtar, belirteç ve imzalı bağlantı parçalarını gizler."""
    for pattern, replacement in SECRET_PATTERNS:
        text = pattern.sub(replacement, text)
    return text


def ship(source, record):
    """Bir log kaydını, o an yapılan işe bağlayıp siteye gönderilmek üzere sıraya koyar."""
    job = current_job()
    if job is not None and record.get("level") == "error":
        job.errors.append(record.get("message", ""))
    elif job is not None and record.get("level") == "fix" and job.errors and not job.first_fix:
        job.first_fix = record.get("message", "")
    if SHIPPER is not None:
        SHIPPER.add(source, record, job.id if job else None)


def _log(level, color, icon, msg, kind):
    print(f"  {C.D}[{time.strftime('%H:%M:%S')}]{C.E} {color}{icon}{C.E} {msg}", flush=True)
    file_logger.log(level, ANSI_RE.sub("", f"{icon} {msg}").strip())
    ship("sync", {"level": kind, "message": ANSI_RE.sub("", str(msg))})

def log_info(msg): _log(logging.INFO, C.B, "ℹ ", msg, "info")
def log_ok(msg):   _log(logging.INFO, C.G, "✅", msg, "ok")
def log_warn(msg): _log(logging.WARNING, C.W, "⚠️ ", msg, "warn")
def log_err(msg):  _log(logging.ERROR, C.F, "❌", msg, "error")
def log_fix(msg):  _log(logging.WARNING, C.W, "💡", msg, "fix")


def log_header(msg):
    print(f"\n{'═' * 60}\n  {C.BO}{C.H}{msg}{C.E}\n{'═' * 60}", flush=True)
    file_logger.info(f"{'═' * 12} {msg} {'═' * 12}")
    ship("sync", {"level": "header", "message": msg})


def fmt_size(num_bytes):
    if num_bytes is None:
        return "?"
    if num_bytes >= 1024 * 1024:
        return f"{num_bytes / (1024 * 1024):.1f} MB"
    return f"{num_bytes / 1024:.1f} KB"


def fmt_duration(seconds):
    if seconds >= 60:
        return f"{int(seconds // 60)}dk {int(seconds % 60)}s"
    return f"{seconds:.1f}s"


def short_path(path):
    """Log için kısa klasör adı (örn. receipt-automation/receipts)."""
    try:
        return str(Path(path).relative_to(BASE_DIR))
    except ValueError:
        return str(path)


def now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def safe_filename(name, default="dosya"):
    """Siteden gelen dosya adını yerel dosya adı olarak kullanılabilir hale getirir."""
    cleaned = re.sub(r'[\x00-\x1f/\\:*?"<>|]+', "_", (name or "").strip()).strip(" .")
    if len(cleaned) > 120:
        stem, dot, ext = cleaned.rpartition(".")
        cleaned = (stem[:110] + dot + ext[:8]) if dot and len(ext) <= 8 else cleaned[:120]
    return cleaned or default


def unique_path(folder: Path, name: str) -> Path:
    path = folder / name
    if not path.exists():
        return path
    stem, suffix = path.stem, path.suffix
    for n in range(2, 1000):
        candidate = folder / f"{stem} ({n}){suffix}"
        if not candidate.exists():
            return candidate
    return folder / f"{stem}_{time.time_ns()}{suffix}"


# --- SİTE BAĞLANTISI ---
class BridgeError(Exception):
    """Siteyle konuşulamadı. auth: anahtar geçersiz; transient: biraz sonra tekrar denenebilir;
    code: veritabanının hata kodu (örn. 55006: anahtar başka bir sync.py'de)."""

    def __init__(self, message, *, status=None, auth=False, transient=False, code=None):
        super().__init__(message)
        self.status = status
        self.auth = auth
        self.transient = transient
        self.code = code

    @property
    def conflict(self):
        return self.code == INSTANCE_CONFLICT


def _error_message(resp):
    """PostgREST ({code, message}) ve Edge Function ({error: {code, message}}) hata gövdelerinden mesajı çıkarır."""
    try:
        data = resp.json()
    except ValueError:
        return resp.text.strip()[:300] or f"HTTP {resp.status_code}"
    if isinstance(data, dict):
        error = data.get("error")
        if isinstance(error, dict) and error.get("message"):
            return str(error["message"])
        if data.get("message"):
            return str(data["message"])
        if isinstance(error, str):
            return error
    return str(data)[:300]


class Bridge:
    """Siteyle konuşur: iki RPC (ping, log) PostgREST üzerinden, dosya işleri note-automation fonksiyonuyla."""

    def __init__(self, url, anon_key, token):
        self.url = url
        self.anon_key = anon_key
        self.token = token
        self.session = requests.Session()
        self.session.headers.update({"apikey": anon_key, "User-Agent": f"tekrar-sync/{VERSION}"})

    def _send(self, method, url, *, retries=HTTP_RETRIES, **kwargs):
        last = None
        for attempt in range(1, retries + 1):
            try:
                resp = self.session.request(method, url, **kwargs)
            except requests.exceptions.Timeout:
                last = BridgeError("Site zamanında yanıt vermedi", transient=True)
            except requests.exceptions.ConnectionError as connection_error:
                last = BridgeError(f"Siteye bağlanılamadı ({type(connection_error).__name__})", transient=True)
            except requests.exceptions.RequestException as request_error:
                last = BridgeError(f"İstek hatası: {request_error}")
                break
            else:
                if resp.status_code < 400:
                    return resp
                message = _error_message(resp)
                code = None
                try:
                    body = resp.json()
                    code = body.get("code") if isinstance(body, dict) else None
                except ValueError:
                    pass
                auth = resp.status_code == 401 or code == "28000" or (resp.status_code == 403 and "Çalıştırıcı" in message)
                transient = resp.status_code in (408, 425, 429, 500, 502, 503, 504)
                last = BridgeError(message, status=resp.status_code, auth=auth, transient=transient, code=code)
                if not transient:
                    break
            if attempt < retries:
                time.sleep(min(2 * attempt, 10))
        raise last

    def rpc(self, name, params):
        resp = self._send("POST", f"{self.url}/rest/v1/rpc/{name}", json=params, timeout=HTTP_TIMEOUT,
                          headers={"Authorization": f"Bearer {self.anon_key}"})
        return resp.json() if resp.content else None

    def call(self, action, body=None):
        resp = self._send("POST", f"{self.url}/functions/v1/{FUNCTION_NAME}",
                          data=json.dumps({"action": action, **(body or {})}), timeout=HTTP_TIMEOUT,
                          headers={"Authorization": f"Bearer {self.anon_key}", "Content-Type": "application/json",
                                   "x-worker-token": self.token})
        return resp.json()

    def download(self, path, dest: Path):
        """Siteden imzalı bağlantıyla dosya indirir (önce gizli geçici dosyaya, sonra yerine)."""
        tmp = dest.with_name(f".{dest.name}.part")
        resp = self._send("GET", self.url + path, timeout=TRANSFER_TIMEOUT, stream=True)
        size = 0
        try:
            with open(tmp, "wb") as handle:
                for chunk in resp.iter_content(chunk_size=1024 * 256):
                    handle.write(chunk)
                    size += len(chunk)
        finally:
            resp.close()
        os.replace(tmp, dest)
        return size

    def upload(self, path, file: Path, content_type):
        with open(file, "rb") as handle:
            data = handle.read()
        self._send("PUT", self.url + path, data=data, timeout=TRANSFER_TIMEOUT,
                   headers={"Content-Type": content_type, "x-upsert": "true", "Cache-Control": "max-age=3600"})
        return len(data)


class LogShipper:
    """Logları gruplayıp siteye gönderir (en geç LOG_FLUSH_SECONDS'ta bir). Site ulaşılamazsa bekletir."""

    def __init__(self, bridge, on_state=None):
        self.bridge = bridge
        self.on_state = on_state
        self.lock = threading.Lock()
        self.buffer = []
        self.dropped = 0
        self.wake = threading.Event()
        self.stopping = threading.Event()
        self.offline_since = None
        self.thread = threading.Thread(target=self._run, name="log-shipper", daemon=True)

    def add(self, source, record, job_id):
        line = {"source": source, "level": record.get("level", "info"),
                "message": mask_secrets(str(record.get("message", "")))[:4000], "at": now_iso()}
        if job_id:
            line["job"] = job_id
        if line["level"] == "step":
            line["step"], line["total"] = record.get("step"), record.get("total")
            if line["step"] and line["total"]:
                line["message"] = f"[{line['step']}/{line['total']}] {line['message']}"[:4000]
        with self.lock:
            self.buffer.append(line)
            if len(self.buffer) > LOG_BUFFER_MAX:
                overflow = len(self.buffer) - LOG_BUFFER_MAX
                del self.buffer[:overflow]
                self.dropped += overflow
            full = len(self.buffer) >= LOG_BATCH
        if full:
            self.wake.set()

    def start(self):
        self.thread.start()

    def _run(self):
        while not self.stopping.is_set():
            self.wake.wait(LOG_FLUSH_SECONDS)
            self.wake.clear()
            self.flush()

    def flush(self):
        """Bekleyen satırları gönderir. Hepsi gittiyse True."""
        while True:
            with self.lock:
                if self.dropped:
                    self.buffer.insert(0, {"source": "sync", "level": "warn", "at": now_iso(),
                                           "message": f"Site ulaşılamazken {self.dropped} log satırı gönderilemedi (yerel log dosyalarında duruyor)"})
                    self.dropped = 0
                batch = self.buffer[:LOG_BATCH]
            if not batch:
                return True
            try:
                state = self.bridge.rpc("automation_worker_log", {"p_token": self.bridge.token, "p_lines": batch})
            except BridgeError as error:
                if self.offline_since is None:
                    self.offline_since = time.time()
                    # log_* burada kullanılmaz: o da bu sıraya yazardı.
                    print(f"  {C.D}[{time.strftime('%H:%M:%S')}]{C.E} {C.W}⚠️ {C.E} Loglar siteye gönderilemedi: {error} (bekletiliyor)", flush=True)
                    file_logger.warning(f"Loglar siteye gönderilemedi: {error}")
                return False
            with self.lock:
                del self.buffer[:len(batch)]
            if self.offline_since is not None:
                file_logger.info(f"Loglar yeniden siteye gidiyor ({fmt_duration(time.time() - self.offline_since)} sonra)")
                self.offline_since = None
            if self.on_state and isinstance(state, dict):
                self.on_state(state)

    def close(self, timeout=15):
        self.stopping.set()
        self.wake.set()
        deadline = time.time() + timeout
        while time.time() < deadline:
            if self.flush():
                return True
            time.sleep(1)
        return False


# --- MOTORLAR (main.py ve examiner_5.py) ---
class JobCanceled(BaseException):
    """Sitede iptal istendi: iş, motorun bir sonraki log satırında durur.
    BaseException'dan türer ki motorlardaki 'except Exception' blokları onu yutmasın."""


@dataclass
class RunningJob:
    id: str
    kind: str
    title: str
    cancel_requested: threading.Event = field(default_factory=threading.Event)
    cancel_raised: bool = False
    errors: list = field(default_factory=list)
    first_fix: str = ""
    started: float = field(default_factory=time.time)

    @property
    def label(self):
        """Logdaki adı: "Not temizleme: Hafta 3" (başlık zaten türüyle başlıyorsa yalnızca başlık)."""
        kind = KIND_LABEL.get(self.kind, self.kind)
        return self.title if self.title.lower().startswith(kind.lower()) else f"{kind}: {self.title}"

    def failure(self, fallback):
        """Logda görülen hatalardan sitede gösterilecek kısa açıklama: ilk ve son hata (+ ilk çözüm önerisi)."""
        errors = [e.strip() for e in self.errors if e and e.strip()]
        if not errors:
            return fallback
        text = errors[0] if len(errors) == 1 or errors[0] == errors[-1] else f"{errors[0]} → {errors[-1]}"
        if self.first_fix:
            text += f" (💡 {self.first_fix})"
        return text[:2000]


def engine_listener(source):
    """Motorun her log kaydını siteye iletir; iş iptal edildiyse işi o noktada durdurur."""
    def listener(record):
        ship(source, record)
        job = current_job()
        if job is not None and job.cancel_requested.is_set() and not job.cancel_raised:
            job.cancel_raised = True
            raise JobCanceled()
    return listener


@dataclass
class Engines:
    notes: object = None          # main modülü
    examiner: object = None       # examiner_5 modülü
    notes_error: str = ""
    examiner_error: str = ""
    problems: list = field(default_factory=list)   # [(sorun, çözüm)]
    kinds: list = field(default_factory=list)      # bu makinenin yapabildiği iş türleri


def tool_version(cmd):
    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=10)
        lines = (result.stdout or result.stderr).strip().splitlines()
        return lines[0] if lines else "?"
    except (OSError, subprocess.TimeoutExpired):
        return "?"


def load_engines():
    """main.py ve examiner_5.py'yi motor olarak yükler; eksik bağımlılıkta o iş türü kapanır, köprü çalışır."""
    engines = Engines()
    try:
        import main as notes
        engines.notes = notes
    except (ImportError, SystemExit) as load_error:
        engines.notes_error = str(load_error) or "main.py yüklenemedi (eksik paket: pip install -r requirements.txt)"
    try:
        import examiner_5 as examiner
        engines.examiner = examiner
    except (ImportError, SystemExit) as load_error:
        engines.examiner_error = str(load_error) or "examiner_5.py yüklenemedi (eksik paket: pip install -r requirements.txt)"

    has_key = False
    if engines.notes:
        engines.notes.ensure_dirs()
        engines.notes.setup_file_logging()
        engines.notes.LOG_RECORD_LISTENERS.append(engine_listener("main"))
        has_key = bool(engines.notes.OPENROUTER_API_KEY) and engines.notes.OPENROUTER_API_KEY != "your_api_key_here"
    if engines.examiner:
        engines.examiner.ensure_dirs()
        engines.examiner.setup_file_logging()
        engines.examiner.LOG_RECORD_LISTENERS.append(engine_listener("examiner"))
        has_key = has_key or engines.examiner.has_api_key()

    latex = (engines.notes or engines.examiner).get_latex_engine() if (engines.notes or engines.examiner) else None
    if not latex:
        engines.problems.append(("LaTeX motoru bulunamadı (lualatex/xelatex/pdflatex)", "sudo apt-get install texlive-full"))
    if not has_key:
        engines.problems.append(("OpenRouter API anahtarı yok", f"{BASE_DIR / '.env'} → OPENROUTER_API_KEY=sk-or-..."))
    if not shutil.which("pdftoppm"):
        engines.problems.append(("poppler (pdftoppm) bulunamadı: el yazısı PDF'ler görüntüye çevrilemez",
                                 "sudo apt-get install poppler-utils  (Arch: sudo pacman -S poppler)"))
    if not shutil.which("pdftotext"):
        engines.problems.append(("pdftotext bulunamadı: sınavlarda PDF kaynaklar okunamaz",
                                 "sudo apt-get install poppler-utils  (Arch: sudo pacman -S poppler)"))
    if engines.notes_error:
        engines.problems.append((f"main.py yüklenemedi: {engines.notes_error}", "pip install -r requirements.txt"))
    if engines.examiner_error:
        engines.problems.append((f"examiner_5.py yüklenemedi: {engines.examiner_error}", "pip install -r requirements.txt"))

    if engines.notes and latex and has_key and shutil.which("pdftoppm"):
        engines.kinds.append("note")
    if engines.examiner and latex and has_key:
        engines.kinds.append("exam")
    if engines.examiner and has_key:
        engines.kinds.append("prompt")
    return engines


def worker_info(engines, drive, folder):
    notes, examiner = engines.notes, engines.examiner
    latex_engine = (notes or examiner).get_latex_engine() if (notes or examiner) else None
    return {
        "version": VERSION,
        "python": platform.python_version(),
        "platform": f"{platform.system()} {platform.release()}",
        "latex": f"{latex_engine} ({tool_version([latex_engine, '--version'])})" if latex_engine else None,
        "pdftotext": bool(shutil.which("pdftotext")),
        "poppler": bool(shutil.which("pdftoppm")),
        "apiKey": not any(problem.startswith("OpenRouter") for problem, _ in engines.problems),
        "noteModel": notes.DEFAULT_MODEL if notes else None,
        "examModel": examiner.DEFAULT_MODEL if examiner else None,
        "validatorModel": (notes or examiner).VALIDATOR_MODEL if (notes or examiner) else None,
        "kinds": engines.kinds,
        "problems": [{"problem": problem, "fix": fix} for problem, fix in engines.problems],
        "drive": drive,
        "watchFolder": folder,
    }


def worker_defaults(engines):
    return {
        "examPrompt": engines.examiner.EXAM_SYSTEM_PROMPT if engines.examiner else None,
        "notePrompt": engines.notes.SYSTEM_PROMPT if engines.notes else None,
    }


MODEL_ID_RE = re.compile(r"^[A-Za-z0-9._~:-]+/[A-Za-z0-9._~:/-]+$")
REASONING_EFFORTS = ("none", "minimal", "low", "medium", "high", "xhigh", "max")


def job_model(options):
    """Sitede bu iş için seçilen OpenRouter modeli ("saglayici/model"); seçilmemiş ya da geçersizse None."""
    model = (options or {}).get("model")
    return model if isinstance(model, str) and len(model) <= 120 and MODEL_ID_RE.match(model) else None


def job_effort(options):
    """Sitede seçilen düşünme seviyesi; seçilmemiş ya da tanınmıyorsa None (modelin kendi seviyesi)."""
    effort = (options or {}).get("effort")
    return effort if effort in REASONING_EFFORTS else None


def usage_dict(usage):
    if usage is None:
        return None
    return {"calls": usage.calls, "promptTokens": usage.prompt_tokens, "completionTokens": usage.completion_tokens,
            "cost": round(usage.cost, 6) if usage.has_cost else None}


def prune_temp():
    """Eski hata ayıklama klasörlerini ve yarım kalmış iş klasörlerini temizler (disk dolmasın)."""
    removed = 0
    now = time.time()
    for folder, prefixes, days in ((TEMP_DIR, ("main_", "examiner_"), TEMP_KEEP_DAYS), (WORK_DIR, ("",), 1)):
        if not folder.is_dir():
            continue
        for entry in folder.iterdir():
            if not entry.is_dir() or not entry.name.startswith(prefixes) or entry == WORK_DIR:
                continue
            try:
                if now - entry.stat().st_mtime > days * 86400:
                    shutil.rmtree(entry, ignore_errors=True)
                    removed += 1
            except OSError:
                pass
    if removed:
        log_info(f"🧹 {removed} eski geçici klasör temizlendi ({short_path(TEMP_DIR)})")


# --- İŞLER ---
class WorkError(Exception):
    """İş yapılamadı; mesaj sitede gösterilir."""


class Worker:
    def __init__(self, bridge, engines, *, drive=False, folder=True, once=False):
        self.bridge = bridge
        self.engines = engines
        self.drive = drive
        self.folder = folder
        self.once = once
        self.stopping = threading.Event()
        self.lock = threading.Lock()
        self.running = {}                 # job id → RunningJob
        self.orphans = {}                 # sitede bu makinede çalışıyor görünen ama burada bilinmeyen işler: id → ilk görülme
        self.slots = {"notes": None, "exams": None}
        self.slot_kinds = {"notes": [k for k in ("note",) if k in engines.kinds],
                           "exams": [k for k in ("exam", "prompt") if k in engines.kinds]}
        self.queued = {}
        self.folder_seen = {}             # watch_folder PDF'i → (boyut, ilk görülme)
        self.drive_thread = None
        self.next_drive = 0.0
        self.offline_since = None
        self.stats = {"done": 0, "failed": 0, "canceled": 0}

    # ── Siteyle durum alışverişi ──────────────────

    def hello(self, check=False):
        """İlk bağlantı: makinenin yapabildiklerini ve varsayılan promptları bildirir. Aynı anahtar başka bir
        sync.py'deyse (ya da o yeni kapandıysa) site reddeder; bir süre beklenip tekrar denenir.
        check=True (--check) yalnızca bakar: çalışan bir kopyanın yerini almaz."""
        params = {
            "p_token": self.bridge.token,
            "p_info": worker_info(self.engines, self.drive, self.folder),
            "p_defaults": worker_defaults(self.engines),
            "p_host": socket.gethostname(),
        }
        if not check:
            params.update({"p_startup": True, "p_instance": INSTANCE_ID})
        deadline = time.time() + STARTUP_WAIT_SECONDS
        warned = False
        while True:
            try:
                state = self.bridge.rpc("automation_worker_ping", params)
                break
            except BridgeError as error:
                if not error.conflict or check or time.time() > deadline:
                    raise
                if not warned:
                    log_warn("Bu anahtar başka bir sync.py'de görünüyor; kapandıysa sitenin bunu fark etmesi bekleniyor...")
                    warned = True
                time.sleep(5)
        self.apply_state(state)
        return state

    def ping(self):
        try:
            state = self.bridge.rpc("automation_worker_ping", {"p_token": self.bridge.token, "p_instance": INSTANCE_ID})
        except BridgeError as error:
            if error.auth or error.conflict:
                raise
            if self.offline_since is None:
                self.offline_since = time.time()
                log_warn(f"Siteye ulaşılamıyor: {error} — bağlantı gelince devam edilecek")
            return None
        if self.offline_since is not None:
            log_ok(f"Siteye yeniden bağlanıldı ({fmt_duration(time.time() - self.offline_since)} sonra)")
            self.offline_since = None
        self.apply_state(state)
        return state

    def goodbye(self):
        """Düzgün kapanışta siteye veda: anahtar bir sonraki başlatma için boşalır, makine hemen çevrimdışı görünür."""
        try:
            self.bridge._send("POST", f"{self.bridge.url}/rest/v1/rpc/automation_worker_ping", retries=1, timeout=10,
                              json={"p_token": self.bridge.token, "p_instance": INSTANCE_ID, "p_stop": True},
                              headers={"Authorization": f"Bearer {self.bridge.anon_key}"})
        except BridgeError:
            pass

    def apply_state(self, state):
        """Sitenin cevabındaki sırayı, iptal isteklerini ve bu makineye ait sahipsiz işleri işler."""
        if not isinstance(state, dict):
            return
        self.queued = state.get("queued") or {}
        unknown_cancels = []
        with self.lock:
            for job_id in state.get("cancel") or []:
                job = self.running.get(job_id)
                if job is None:
                    unknown_cancels.append(job_id)
                elif not job.cancel_requested.is_set():
                    job.cancel_requested.set()
                    _context_log(job, lambda: log_warn("⏹️  Sitede iptal istendi: iş bir sonraki adımında duracak"))
            now = time.time()
            remote_running = set(state.get("running") or [])
            for job_id in list(self.orphans):
                if job_id not in remote_running or job_id in self.running:
                    self.orphans.pop(job_id, None)
            stale = []
            for job_id in remote_running:
                if job_id in self.running:
                    continue
                first = self.orphans.setdefault(job_id, now)
                if now - first > ORPHAN_SECONDS:
                    stale.append(job_id)
        # Sitede bu makinede çalışıyor görünen ama burada bilinmeyen iş: alınırken cevabı yolda kaybolmuş.
        for job_id, status, reason in ([(j, "canceled", "Sitede iptal edildi.") for j in unknown_cancels] +
                                       [(j, "failed", "Çalıştırıcı bu işi alırken bağlantı koptu. Tekrar deneyebilirsin.")
                                        for j in stale if j not in unknown_cancels]):
            self.orphans.pop(job_id, None)
            try:
                self.bridge.call("finish", {"jobId": job_id, "status": status, "error": reason})
                log_warn(f"Bu makinede kayıtlı ama burada çalışmayan bir iş kapatıldı ({job_id[:8]}): {reason}")
            except BridgeError as error:
                log_warn(f"Sahipsiz iş kapatılamadı ({job_id[:8]}): {error}")

    # ── Döngü ─────────────────────────────────────

    def busy(self):
        return any(thread is not None and thread.is_alive() for thread in self.slots.values()) or \
            (self.drive_thread is not None and self.drive_thread.is_alive())

    def has_queued_work(self):
        return any(self.queued.get(kind) for kinds in self.slot_kinds.values() for kind in kinds)

    def start_slot(self, slot, target):
        thread = threading.Thread(target=target, name=f"slot-{slot}", daemon=True)
        self.slots[slot] = thread
        thread.start()

    def slot_idle(self, slot):
        thread = self.slots[slot]
        return thread is None or not thread.is_alive()

    def tick(self):
        """Bir tur: siteye bak, boş kanallara iş ver, watch_folder'a ve Drive'a bak."""
        state = self.ping()
        if self.stopping.is_set():
            return
        if state is not None:
            for slot, kinds in self.slot_kinds.items():
                if kinds and self.slot_idle(slot) and any(self.queued.get(kind) for kind in kinds):
                    self.start_slot(slot, lambda slot=slot: self.drain(slot))
        if self.folder and self.slot_idle("notes") and "note" in self.engines.kinds and state is not None:
            pdf = self.next_folder_pdf()
            if pdf:
                self.start_slot("notes", lambda pdf=pdf: self.submit_folder_pdf(pdf))
        if self.drive and time.time() >= self.next_drive and (self.drive_thread is None or not self.drive_thread.is_alive()):
            self.next_drive = time.time() + INTERVAL
            self.drive_thread = threading.Thread(target=self.drive_cycle, name="drive", daemon=True)
            self.drive_thread.start()

    def run(self):
        """Sürekli çalışır (once ise iş kalmayınca çıkar)."""
        idle_rounds = 0
        while not self.stopping.is_set():
            self.tick()
            if self.once:
                nothing_left = not self.busy() and not self.has_queued_work() and not (self.folder and self.folder_pending())
                idle_rounds = idle_rounds + 1 if nothing_left else 0
                if idle_rounds >= 2:
                    break
            self.stopping.wait(POLL_SECONDS)
        # Çalışan işlerin bitmesini beklerken siteye "buradayım" demeye devam et (yoksa iş yarıda sayılır)
        while self.busy():
            try:
                self.ping()
            except BridgeError:
                pass
            time.sleep(POLL_SECONDS)

    def drain(self, slot):
        """Bu kanalın türlerinden sırada iş kalmayana kadar alır ve yapar."""
        kinds = self.slot_kinds[slot]
        while not self.stopping.is_set():
            try:
                response = self.bridge.call("claim", {"kinds": kinds})
            except BridgeError as error:
                log_warn(f"İş alınamadı: {error}")
                return
            payload = response.get("job") if isinstance(response, dict) else None
            if not payload:
                return
            try:
                self.execute(payload)
            except ValueError as error:
                # R-19: kimliği UUID olmayan bir iş klasör adı olarak kullanılmaz; site onu birkaç dakikada kapatır.
                log_err(f"İş reddedildi: {error}")
                return

    # ── Bir işin yaşamı ───────────────────────────

    def register(self, payload):
        job = RunningJob(safe_job_id(payload["id"]), payload["kind"], payload.get("title") or "")
        with self.lock:
            self.running[job.id] = job
        return job

    def execute(self, payload, local_input: Path | None = None, job: RunningJob | None = None):
        job = job or self.register(payload)
        _context.job = job
        work = work_path(job.id)
        try:
            shutil.rmtree(work, ignore_errors=True)
            (work / "in").mkdir(parents=True, exist_ok=True)
            (work / "out").mkdir(parents=True, exist_ok=True)
            place = payload.get("place") or {}
            where = " › ".join(p for p in (place.get("course"), place.get("topic")) if p) or "Genel"
            log_header(f"▶️  {job.label}")
            log_info(f"İş: {job.id} | deneme {payload.get('attempt') or 1}" +
                     (f" | Dosyalar › {where}" if job.kind != "prompt" else ""))
            if job.kind == "note":
                status, error, result = self.run_note(job, payload, work, local_input)
            elif job.kind == "exam":
                status, error, result = self.run_exam(job, payload, work)
            elif job.kind == "prompt":
                status, error, result = self.run_prompt(job, payload)
            else:
                status, error, result = "failed", f"Bu çalıştırıcı '{job.kind}' işlerini tanımıyor (sync.py'yi güncelle)", None
        except JobCanceled:
            status, error, result = "canceled", "Sitede iptal edildi.", None
        except WorkError as work_error:
            log_err(str(work_error))
            status, error, result = "failed", str(work_error), None
        except BridgeError as bridge_error:
            log_err(f"Siteyle dosya alışverişi başarısız: {bridge_error}")
            status, error, result = "failed", f"Siteyle dosya alışverişi başarısız: {bridge_error}", None
        except Exception as unexpected_error:
            log_err(f"Beklenmeyen hata: {type(unexpected_error).__name__}: {unexpected_error}")
            file_logger.exception("Beklenmeyen hata ayrıntısı")
            status, error, result = "failed", f"Beklenmeyen hata: {type(unexpected_error).__name__}: {unexpected_error}", None
        try:
            self.finish(job, status, error, result)
        finally:
            _context.job = None
            with self.lock:
                self.running.pop(job.id, None)
            shutil.rmtree(work, ignore_errors=True)

    def finish(self, job, status, error, result):
        try:
            answer = self.bridge.call("finish", {"jobId": job.id, "status": status, "error": error, "result": result})
        except BridgeError as finish_error:
            log_err(f"Sonuç siteye bildirilemedi: {finish_error}")
            self.stats["failed"] += 1
            return
        final = answer.get("status", status)
        self.stats[final] = self.stats.get(final, 0) + 1
        elapsed = fmt_duration(time.time() - job.started)
        if answer.get("notice"):
            log_warn(answer["notice"])
        if final == "done":
            where = "Dosyalar'a eklendi" if answer.get("attachmentId") else "sitede hazır"
            log_ok(f"✨ Bitti, {where}: {job.label} ({elapsed})")
        elif final == "canceled":
            log_warn(f"⏹️  İptal edildi: {job.label} ({elapsed})")
        else:
            reason = (answer.get("error") if isinstance(answer, dict) else None) or error or "bilinmeyen sebep"
            log_err(f"Başarısız: {job.label} ({elapsed}) — {str(reason)[:300]}")

    # ── Dosya alışverişi ──────────────────────────

    def fetch(self, file, folder: Path, used: set):
        """İşin bir dosyasını siteden indirir. Aynı adlı iki kaynak üst üste yazılmaz."""
        name = safe_filename(file.get("name"), "kaynak")
        path = unique_path(folder, name)   # aynı adlı iki kaynak "(2)" ile ayrılır
        used.add(path.name.lower())
        t0 = time.time()
        size = self.bridge.download(file["url"], path)
        log_ok(f"⬇️  Siteden indirildi: {path.name} ({fmt_size(size)}, {time.time() - t0:.1f}s)")
        return path

    def send_outputs(self, job, files: dict):
        """{rol: dosya} çıktılarını siteye yükler (pdf → Dosyalar, tex/log → işin yanında)."""
        present = {role: path for role, path in files.items() if path is not None and Path(path).is_file()}
        if not present:
            return
        answer = self.bridge.call("upload", {"jobId": job.id, "files": [
            {"role": role, "bytes": max(Path(path).stat().st_size, 1)} for role, path in present.items()]})
        for item in answer.get("uploads", []):
            path = Path(present[item["role"]])
            t0 = time.time()
            size = self.bridge.upload(item["url"], path, CONTENT_TYPES[item["role"]])
            label = {"pdf": "PDF", "tex": "LaTeX kaynağı", "log": "Derleme logu"}[item["role"]]
            log_ok(f"⬆️  {label} siteye yüklendi: {path.name} ({fmt_size(size)}, {time.time() - t0:.1f}s)")

    @staticmethod
    def latex_log_of(engine, tex_path):
        if tex_path is None:
            return None
        path = engine.LATEX_LOG_DIR / f"{Path(tex_path).stem}.log"
        return path if path.is_file() else None

    @staticmethod
    def keep_copy(paths, folder: Path):
        """Çıktıların yerel kopyası (Drive Çıkış'a buradan gider)."""
        folder.mkdir(parents=True, exist_ok=True)
        for path in paths:
            if path is not None and Path(path).is_file():
                shutil.copy2(path, folder / Path(path).name)
        log_info(f"Yerel kopya: {short_path(folder)}/")

    @staticmethod
    def build_result(build, usage, elapsed, **extra):
        errors = list(getattr(build, "errors", []) or []) if build else []
        return {
            "pages": getattr(build, "pages", None) if build else None,
            "clean": bool(build and build.clean),
            "errors": len(errors),
            "firstErrors": [str(e)[:300] for e in errors[:6]],
            "usage": usage_dict(usage),
            "elapsedMs": int(elapsed * 1000),
            **extra,
        }

    @staticmethod
    @contextmanager
    def model_choice(engine, options):
        """Sitede seçilen model ve düşünme seviyesi bu iş boyunca geçerli olur; iş bitince .env'dekine dönülür."""
        engine.MODEL = job_model(options) or engine.DEFAULT_MODEL
        engine.REASONING_EFFORT = job_effort(options)
        try:
            yield
        finally:
            engine.MODEL = engine.DEFAULT_MODEL
            engine.REASONING_EFFORT = None

    @staticmethod
    def model_line(engine, options):
        source = "sitede seçilen" if job_model(options) else ".env"
        effort = engine.REASONING_EFFORT or "modelin varsayılanı"
        return f"Model: {engine.MODEL} ({source}) | Düşünme: {effort}"

    def log_options(self, options):
        if options.get("validate"):
            log_info("AI kontrolü: AÇIK — belge derlemeden önce ikinci modelle ayrıca kontrol edilir")
        else:
            log_info("AI kontrolü: kapalı (ikinci AI kontrolü)")
        log_info("AI onarımı: " + ("açık (yalnızca derleme hata verirse)" if options.get("repair", True) else "KAPALI"))

    # ── Not temizleme (main.py) ───────────────────

    def run_note(self, job, payload, work: Path, local_input: Path | None):
        notes = self.engines.notes
        options = payload.get("options") or {}
        if local_input is not None:
            source = local_input
        else:
            files = payload.get("files") or []
            if not files:
                raise WorkError("İşin PDF'i siteden gelmedi")
            source = self.fetch(files[0], work / "in", set())
        notes.VALIDATE_BEFORE_COMPILE = bool(options.get("validate", False))
        notes.AI_REPAIR_ENABLED = bool(options.get("repair", True))
        self.log_options(options)
        with self.model_choice(notes, options):
            log_info(f"{self.model_line(notes, options)} | Doğrulama/onarım modeli: {notes.VALIDATOR_MODEL}")
            outcome = notes.process_pdf(source, out_dir=work / "out", manage_source=False)
        if outcome is None:
            raise WorkError("PDF bulunamadı")
        build = outcome.build
        log_path = outcome.log_path or (self.latex_log_of(notes, build.tex_path) if build else None)
        self.send_outputs(job, {
            "pdf": build.pdf_path if build and build.success else None,
            "tex": build.tex_path if build else None,
            "log": log_path,
        })
        if build and build.success and env_flag("KEEP_LOCAL_COPIES", self.drive):
            self.keep_copy([build.pdf_path, build.tex_path], OUTPUT_DIR)
        result = self.build_result(build, outcome.usage, outcome.elapsed, sourcePages=outcome.source_pages)
        if build and build.success:
            return "done", None, result
        return "failed", job.failure("PDF derlenemedi"), result

    # ── Sınav (examiner_5.py) ─────────────────────

    def run_exam(self, job, payload, work: Path):
        examiner = self.engines.examiner
        options = payload.get("options") or {}
        used = set()
        sources = []
        for file in payload.get("files") or []:
            path = self.fetch(file, work / "in", used)
            pages = (file.get("pages") or "").strip() if path.suffix.lower() == ".pdf" else ""
            sources.append(examiner.Source(path, pages))
        if not sources:
            raise WorkError("Sınavın kaynakları siteden gelmedi")
        for source in sources:
            try:
                examiner.parse_page_ranges(source.pages)
            except ValueError as range_error:
                raise WorkError(f"{source.path.name}: {range_error}")

        examiner.VALIDATE_BEFORE_COMPILE = bool(options.get("validate", False))
        examiner.AI_REPAIR_ENABLED = bool(options.get("repair", True))
        custom = (payload.get("systemPrompt") or "").strip()
        system_prompt = payload["systemPrompt"] if custom else examiner.EXAM_SYSTEM_PROMPT
        stats = {}
        with self.model_choice(examiner, options):
            log_info(f"{self.model_line(examiner, options)} | Sistem promptu: "
                     f"{'özel (sitede kaydedilen)' if custom else 'varsayılan'} ({len(system_prompt)} karakter)")
            build = examiner.create_exam(sources, payload.get("extra") or "", work / "out", system_prompt, stats)
        self.send_outputs(job, {
            "pdf": build.pdf_path if build and build.success else None,
            "tex": build.tex_path if build else None,
            "log": self.latex_log_of(examiner, build.tex_path) if build else None,
        })
        if build and build.success and env_flag("KEEP_LOCAL_COPIES", self.drive):
            self.keep_copy([build.pdf_path, build.tex_path], EXAM_DIR)
        result = self.build_result(build, stats.get("usage"), stats.get("elapsed", time.time() - job.started),
                                   structure=stats.get("structure"))
        if build and build.success:
            return "done", None, result
        return "failed", job.failure("Sınav PDF'i derlenemedi"), result

    # ── Prompt önerisi (examiner_5.py) ────────────

    def run_prompt(self, job, payload):
        examiner = self.engines.examiner
        current = payload.get("current") or ""
        request = payload.get("request") or ""
        usage = examiner.UsageTotals()
        t0 = time.time()
        revised = examiner.revise_system_prompt(current, request, usage)
        if not revised:
            return "failed", job.failure("Prompt önerisi alınamadı"), None
        if revised.strip() == current.strip():
            log_info("AI promptta bir değişiklik önermedi")
            added, removed = 0, 0
        else:
            added, removed = examiner.diff_counts(current, revised)
        return "done", None, {"prompt": revised[:60000], "added": added, "removed": removed,
                              "usage": usage_dict(usage), "elapsedMs": int((time.time() - t0) * 1000)}

    # ── watch_folder/ ─────────────────────────────

    def folder_pending(self):
        if not WATCH_DIR.is_dir():
            return False
        return any(p.is_file() and p.suffix.lower() == ".pdf" and not p.name.startswith(".") for p in WATCH_DIR.iterdir())

    def next_folder_pdf(self):
        """watch_folder'da yazılması bitmiş (boyutu STABLE_SECONDS boyunca değişmemiş) ilk PDF."""
        if not WATCH_DIR.is_dir():
            return None
        now = time.time()
        found = None
        current = {}
        for path in sorted(WATCH_DIR.iterdir()):
            if not path.is_file() or path.suffix.lower() != ".pdf" or path.name.startswith("."):
                continue
            try:
                size = path.stat().st_size
            except OSError:
                continue
            seen = self.folder_seen.get(path)
            if seen is None or seen[0] != size:
                current[path] = (size, now)
                continue
            current[path] = seen
            if found is None and size > 0 and now - seen[1] >= STABLE_SECONDS:
                found = path
        self.folder_seen = current
        return found

    def submit_folder_pdf(self, pdf: Path):
        """watch_folder'daki PDF'i siteye iş olarak gönderir ve hemen temize çeker."""
        size = pdf.stat().st_size
        try:
            answer = self.bridge.call("submit", {"name": pdf.name[:200], "bytes": size})
        except BridgeError as error:
            log_warn(f"{pdf.name} siteye iş olarak gönderilemedi: {error} (sonraki turda tekrar denenecek)")
            return
        payload = answer["job"]
        job = self.register(payload)
        # main.py izleme modunda da çalışıyorsa aynı dosyayı almasın: dosya hemen klasörden çıkar.
        holding = work_path(f"folder-{job.id}")
        holding.mkdir(parents=True, exist_ok=True)
        local = holding / safe_filename(pdf.name, "not.pdf")
        try:
            shutil.move(str(pdf), local)
        except OSError as error:
            self.folder_seen.pop(pdf, None)
            _context.job = job
            log_err(f"{pdf.name} taşınamadı: {error}")
            self.finish(job, "failed", f"{pdf.name} watch_folder'dan alınamadı: {error}", None)
            _context.job = None
            with self.lock:
                self.running.pop(job.id, None)
            return
        self.folder_seen.pop(pdf, None)
        _context.job = job
        try:
            log_info(f"📂 watch_folder'dan alındı: {pdf.name} ({fmt_size(size)}) — sitede iş olarak açıldı")
            t0 = time.time()
            self.bridge.upload(answer["upload"], local, "application/pdf")
            log_ok(f"⬆️  PDF siteye yüklendi (tekrar denemek için saklanır): {local.name} ({time.time() - t0:.1f}s)")
        except BridgeError as error:
            log_warn(f"PDF siteye yüklenemedi ({error}); yine de yerelde işleniyor")
        finally:
            _context.job = None
        try:
            self.execute(payload, local_input=local, job=job)
        finally:
            shutil.rmtree(holding, ignore_errors=True)

    # ── Drive (isteğe bağlı) ──────────────────────

    def drive_cycle(self):
        try:
            run_drive_sync_once()
        except Exception as unexpected_error:
            log_err(f"Drive senkronizasyonunda beklenmeyen hata: {type(unexpected_error).__name__}: {unexpected_error}")
            file_logger.exception("Drive hata ayrıntısı")

    # ── Kapanış ───────────────────────────────────

    def fail_running(self, reason):
        """Hemen kapanırken: yarım kalan işleri sitede başarısız olarak işaretler."""
        with self.lock:
            jobs = list(self.running.values())
        for job in jobs:
            try:
                self.bridge._send("POST", f"{self.bridge.url}/functions/v1/{FUNCTION_NAME}", retries=1, timeout=5,
                                  data=json.dumps({"action": "finish", "jobId": job.id, "status": "failed", "error": reason}),
                                  headers={"Authorization": f"Bearer {self.bridge.anon_key}",
                                           "Content-Type": "application/json", "x-worker-token": self.bridge.token})
            except BridgeError:
                pass


def _context_log(job, emit):
    """Başka bir iş parçacığından, bir işin loguna satır yazar."""
    previous = current_job()
    _context.job = job
    try:
        emit()
    finally:
        _context.job = previous


# --- DRIVE (rclone) ---
@dataclass
class RcloneResult:
    download: bool
    ok: bool = True
    files: list = field(default_factory=list)
    bytes: int = 0
    errors: list = field(default_factory=list)


ERROR_HINTS = [
    ("directory not found", "Klasör bulunamadı (Drive'da silinmiş/yeniden adlandırılmış olabilir)"),
    ("didn't find section in config", f"rclone'da '{REMOTE}' remote'u yok → rclone config"),
    ("token", f"Drive yetkisi düşmüş olabilir → rclone config reconnect {REMOTE}:"),
    ("invalid_grant", f"Drive yetkisi düşmüş olabilir → rclone config reconnect {REMOTE}:"),
    ("ratelimitexceeded", "Drive istek limiti aşıldı; sonraki turda tekrar denenecek"),
    ("quota", "Drive kotası dolmuş veya limit aşılmış olabilir"),
    ("no such host", "İnternet/DNS bağlantısını kontrol edin"),
]


def error_hint(messages):
    text = " ".join(messages).lower()
    return next((hint for needle, hint in ERROR_HINTS if needle in text), None)


def parse_rclone_log(stderr, result):
    """rclone'un JSON loglarından aktarılan dosyaları, byte sayısını ve hataları çıkarır."""
    for line in stderr.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            entry = json.loads(line)
        except ValueError:
            result.errors.append(line)          # JSON olmayan satır: genelde erken çıkan kritik hata
            continue
        msg = str(entry.get("msg", "")).strip()
        level = entry.get("level", "")
        if isinstance(entry.get("stats"), dict):
            result.bytes = int(entry["stats"].get("bytes") or 0)
        elif level in ("error", "critical", "fatal"):
            if not msg.startswith("Attempt "):   # "Attempt 1/3 failed" tekrar satırlarını atla
                obj = entry.get("object")
                text = f"{obj}: {msg}" if obj and obj not in msg else msg
                if text not in result.errors:
                    result.errors.append(text)
        elif msg.startswith(("Copied", "Moved")):
            obj = entry.get("object", "?")
            if obj not in result.files:
                result.files.append(obj)


def run_rclone(label, cmd_list):
    """Verilen rclone komutunu çalıştırır, sonucunu tek satırda loglar."""
    download = cmd_list[0] == "move"
    arrow = "⬇️ " if download else "⬆️ "
    result = RcloneResult(download)
    started = time.time()
    try:
        proc = subprocess.run(
            ["rclone"] + cmd_list + ["-v", "--use-json-log"],
            capture_output=True,
            text=True,
            timeout=RCLONE_TIMEOUT,
        )
    except FileNotFoundError:
        result.ok = False
        result.errors.append("rclone yüklü değil veya bulunamıyor")
    except subprocess.TimeoutExpired:
        result.ok = False
        result.errors.append(f"rclone {RCLONE_TIMEOUT}s içinde bitmedi, durduruldu")
    else:
        parse_rclone_log(proc.stderr, result)
        result.ok = proc.returncode == 0
        if not result.ok and not result.errors:
            result.errors.append(f"rclone çıkış kodu {proc.returncode}")

    elapsed = time.time() - started
    if result.ok and result.files:
        verb = "indirildi" if download else "yüklendi"
        names = ", ".join(result.files[:5]) + (f" ve {len(result.files) - 5} dosya daha" if len(result.files) > 5 else "")
        log_ok(f"{arrow}{label}: {len(result.files)} dosya {verb} ({fmt_size(result.bytes)}, {elapsed:.1f}s) → {names}")
    elif result.ok:
        log_info(f"{arrow}{label}: değişiklik yok ({elapsed:.1f}s)")
    else:
        log_err(f"{arrow}{label}: HATA ({elapsed:.1f}s)")
        for error in result.errors[:3]:
            log_err(f"     {error[:200]}")
        if len(result.errors) > 3:
            log_err(f"     ... ve {len(result.errors) - 3} hata daha")
        hint = error_hint(result.errors)
        if hint:
            log_fix(hint)
        if result.files:
            log_info(f"     Hataya rağmen aktarılanlar: {', '.join(result.files[:5])}")
    return result


@contextmanager
def sync_lock():
    """Aynı anda iki Drive senkronizasyonu çalışmasın (sürekli çalışan sync.py ile notion_upload.py'nin
    başlattığı 'sync.py --once' çakışabilir). Diğeri çalışıyorsa bitmesi beklenir."""
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    with open(LOCK_FILE, "w") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            log_info("Başka bir senkronizasyon çalışıyor, bitmesi bekleniyor...")
            fcntl.flock(lock, fcntl.LOCK_EX)
            log_info("Diğer senkronizasyon bitti, devam ediliyor")
        yield


@dataclass
class SyncSummary:
    downloaded: int = 0
    uploaded: int = 0
    errors: int = 0


def run_drive_sync_once():
    """Tek bir Drive senkronizasyon turu (eskisi gibi). Drive Giriş'ten gelen PDF'ler watch_folder'a iner
    ve oradan siteye iş olarak gönderilir."""
    for folder in (WATCH_DIR, TEX_DIR, OUTPUT_DIR, EXAM_DIR, MULTIPLE_EXAM_DIR, RECEIPTS_DIR):
        folder.mkdir(parents=True, exist_ok=True)

    log_info(f"🔄 {C.BO}Drive senkronizasyonu çalışıyor...{C.E}")
    started = time.time()
    with sync_lock():
        results = [
            run_rclone(f"Drive Giriş → {short_path(WATCH_DIR)} (PDF)",
                       ["move", DRIVE_IN, str(WATCH_DIR), "--include", "*.pdf"]),
            run_rclone(f"Drive TEX → {short_path(TEX_DIR)} (.tex)",
                       ["move", DRIVE_TEX, str(TEX_DIR), "--include", "*.tex"]),
            run_rclone(f"Drive Fişler → {short_path(RECEIPTS_DIR)} (görsel)",
                       ["move", DRIVE_RECEIPTS, str(RECEIPTS_DIR), "--include", "*.{jpg,jpeg,png,bmp,webp,heic}"]),
            run_rclone(f"{short_path(OUTPUT_DIR)} → Drive Çıkış (PDF)",
                       ["copy", str(OUTPUT_DIR), DRIVE_OUT, "--include", "*.{pdf}"]),
            run_rclone(f"{short_path(EXAM_DIR)} → Drive Çıkış (PDF)",
                       ["copy", str(EXAM_DIR), DRIVE_OUT, "--include", "*.{pdf}"]),
            run_rclone(f"{short_path(MULTIPLE_EXAM_DIR)} → Drive Çıkış (PDF)",
                       ["copy", str(MULTIPLE_EXAM_DIR), DRIVE_OUT, "--include", "*.{pdf}"]),
        ]

    summary = SyncSummary(
        downloaded=sum(len(r.files) for r in results if r.download),
        uploaded=sum(len(r.files) for r in results if not r.download),
        errors=sum(1 for r in results if not r.ok),
    )
    text = (f"Drive senkronizasyonu tamamlandı: {summary.downloaded} indirildi, {summary.uploaded} yüklendi "
            f"({time.time() - started:.1f}s)")
    if summary.errors:
        log_warn(f"{text} | {summary.errors}/{len(results)} işlemde hata")
    else:
        log_ok(text)
    log_info(f"⏳ Sonraki Drive senkronizasyonu: {datetime.now() + timedelta(seconds=INTERVAL):%H:%M:%S}")
    return summary


def check_rclone():
    """rclone kurulu mu ve remote tanımlı mı kontrol eder. Drive kullanılabilirse True."""
    try:
        version = subprocess.run(["rclone", "version"], capture_output=True, text=True, timeout=30)
        remotes = subprocess.run(["rclone", "listremotes"], capture_output=True, text=True, timeout=30)
    except FileNotFoundError:
        log_err("rclone yüklü değil veya bulunamıyor: Drive senkronizasyonu kapalı")
        return False
    except subprocess.TimeoutExpired:
        log_warn("rclone kontrolü zaman aşımına uğradı, yine de devam ediliyor")
        return True
    log_info(f"rclone: {(version.stdout.splitlines() or ['?'])[0]}")
    if f"{REMOTE}:" not in remotes.stdout.split():
        log_err(f"rclone'da '{REMOTE}' remote'u tanımlı değil (tanımlılar: {remotes.stdout.split() or 'yok'})")
        log_fix("rclone config ile remote'u tanımlayın")
        return False
    log_ok(f"Remote bulundu: {REMOTE}:")
    return True


# --- ANA PROGRAM ---
def log_setup(engines, drive, folder):
    log_info(f"Klasör: {BASE_DIR} | Loglar: {short_path(LOG_DIR)}/ (sync, main, examiner)")
    log_info(f"Site: {TEKRAR_URL or '—'} | Sürüm: {VERSION} | Python {platform.python_version()} | PID: {os.getpid()}")
    for engine, label in ((engines.notes, "Not modeli"), (engines.examiner, "Sınav modeli")):
        if engine:
            log_info(f"{label}: {engine.MODEL} | Doğrulama/onarım: {engine.VALIDATOR_MODEL}")
    latex = (engines.notes or engines.examiner).get_latex_engine() if (engines.notes or engines.examiner) else None
    if latex:
        log_ok(f"LaTeX motoru: {latex}")
    if shutil.which("pdftoppm"):
        log_ok("poppler: pdftoppm ve pdftotext" if shutil.which("pdftotext") else "poppler: pdftoppm")
    for problem, fix in engines.problems:
        log_err(problem)
        if fix:
            log_fix(fix)
    labels = [KIND_LABEL[kind] for kind in engines.kinds]
    if labels:
        log_ok(f"Yapılabilen işler: {', '.join(labels)}")
    else:
        log_err("Bu makine hiçbir işi yapamıyor: yukarıdaki eksikleri giderin")
    log_info(f"watch_folder/: {'izleniyor → PDFler siteye iş olarak gider' if folder else 'izlenmiyor (--no-folder)'} | "
             f"Drive: {'açık' if drive else 'kapalı (açmak için --drive)'}")


def main():
    global SHIPPER

    parser = argparse.ArgumentParser(description="Rondelet Otomasyon Köprüsü (site ↔ main.py / examiner_5.py)")
    parser.add_argument("--once", action="store_true", help="Sıradaki işleri bitir ve çık")
    parser.add_argument("--check", action="store_true", help="Bağlantıyı ve gereksinimleri kontrol et, çık")
    parser.add_argument("--drive", action="store_true", help="Drive senkronizasyonunu da aç (DRIVE_SYNC=1 ile aynı)")
    parser.add_argument("--no-folder", action="store_true", help="watch_folder/'daki PDF'leri siteye gönderme")
    args = parser.parse_args()
    drive = args.drive or env_flag("DRIVE_SYNC")
    folder = not args.no_folder

    setup_file_logging()
    file_logger.info("=" * 60)
    print(f"""{C.BO}{C.H}
    ╔══════════════════════════════════════════════════════╗
    ║   🔗  Rondelet Otomasyon Köprüsü                    ║
    ║   Site ↔ main.py (not) · examiner_5.py (sınav)      ║
    ╚══════════════════════════════════════════════════════╝{C.E}
""")
    mode = "kontrol (--check)" if args.check else "tek seferlik (--once)" if args.once else "sürekli"
    log_info(f"Başlatıldı: {datetime.now():%Y-%m-%d %H:%M:%S} | Mod: {mode}")

    missing = [name for name, value in (("TEKRAR_URL", TEKRAR_URL), ("TEKRAR_ANON_KEY", TEKRAR_ANON_KEY),
                                        ("TEKRAR_WORKER_TOKEN", WORKER_TOKEN)) if not value]
    if missing:
        log_err(f"Site bağlantısı ayarlanmamış: {', '.join(missing)} eksik")
        log_fix(f"Sitede Not otomasyonu → \"Çalıştırıcı bağla\": verilen satırları {BASE_DIR / '.env'} dosyasına ekleyin")
        sys.exit(1)

    bridge = Bridge(TEKRAR_URL, TEKRAR_ANON_KEY, WORKER_TOKEN)
    engines = load_engines()
    worker = Worker(bridge, engines, drive=drive, folder=folder, once=args.once)
    SHIPPER = LogShipper(bridge, on_state=worker.apply_state)

    if drive:
        drive = check_rclone()
        worker.drive = drive
        if not drive:
            log_warn("Drive senkronizasyonu kapatıldı; site bağlantısı çalışmaya devam ediyor")

    try:
        state = worker.hello(check=args.check)
    except BridgeError as error:
        log_err(f"Siteye bağlanılamadı: {error}")
        if error.conflict:
            log_fix("Aynı anahtarla çalışan diğer sync.py'yi kapatın; iki makinede çalıştıracaksanız her birine sitede ayrı anahtar alın")
        elif error.auth:
            log_fix("Sitede Not otomasyonu → \"Çalıştırıcı bağla\" ile yeni bir anahtar alıp .env'deki TEKRAR_WORKER_TOKEN'ı değiştirin")
        else:
            log_fix("TEKRAR_URL'yi ve internet bağlantısını kontrol edin")
        sys.exit(1)

    SHIPPER.start()
    log_ok(f"🔗 Siteye bağlandı: {state.get('account') or '?'} hesabı · bu makine: “{state.get('label') or '?'}”")
    log_setup(engines, drive, folder)
    queued = sum(int(n) for n in (state.get("queued") or {}).values())
    if queued:
        log_info(f"Sırada {queued} iş var")

    if args.check:
        ok = bool(engines.kinds) and not engines.problems
        (log_ok if ok else log_warn)("Kontrol tamamlandı" + ("" if ok else ": eksikler var (yukarıda)"))
        SHIPPER.close()
        sys.exit(0 if ok else 1)

    prune_temp()
    started = time.time()
    hard_stop = threading.Event()

    def shutdown(signum, frame):
        if worker.stopping.is_set():
            if not hard_stop.is_set():
                hard_stop.set()
                print(f"\n  {C.W}⏹️  Hemen kapatılıyor; yarım kalan iş sitede başarısız olarak işaretlenecek{C.E}", flush=True)
                file_logger.info("Hemen kapatılıyor (ikinci sinyal)")
                worker.fail_running("Çalıştırıcı kapatıldı, iş yarıda kaldı. Tekrar deneyebilirsin.")
                SHIPPER.close(timeout=3)
                os._exit(1)
            return
        worker.stopping.set()
        if worker.running:
            log_warn("Kapanıyor: çalışan iş bitince çıkılacak (hemen çıkmak için Ctrl+C'ye tekrar basın)")
        else:
            log_info("Kapanıyor...")

    signal.signal(signal.SIGINT, shutdown)
    signal.signal(signal.SIGTERM, shutdown)

    if not args.once:
        print(f"\n  {C.CN}Site dinleniyor (her {POLL_SECONDS:g} saniyede bir). Çıkmak için Ctrl+C.{C.E}\n", flush=True)
    try:
        worker.run()
    except BridgeError as error:
        log_err(f"Site bağlantısı kesildi: {error}")
        if error.conflict:
            log_fix("Bu anahtar artık başka bir sync.py'de; bu kopya kapanıyor")
        else:
            log_fix("Sitede Not otomasyonu → \"Çalıştırıcı bağla\" ile yeni bir anahtar alın")
        worker.stopping.set()
        worker.fail_running("Çalıştırıcı kapandı, iş yarıda kaldı. Tekrar deneyebilirsin.")
        SHIPPER.close(timeout=5)
        sys.exit(1)

    uptime = timedelta(seconds=int(time.time() - started))
    stats = worker.stats
    log_info(f"Çalışma süresi: {uptime} | {stats.get('done', 0)} iş bitti, {stats.get('failed', 0)} başarısız, "
             f"{stats.get('canceled', 0)} iptal")
    log_ok("Güle güle! 👋")
    SHIPPER.close()
    worker.goodbye()
    sys.exit(1 if args.once and stats.get("failed") else 0)


if __name__ == "__main__":
    main()
