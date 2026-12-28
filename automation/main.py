#!/usr/bin/env python3
"""
PDF Ders Notu Otomasyon Sistemi
================================
- İzleme klasörüne (watch_folder/) gelen PDF dosyalarını algılar (sync.py buraya indirir)
- PDF'yi sayfa sayfa görüntüye dönüştürür
- OpenRouter API üzerinden yapay zekaya gönderir, LaTeX ders notu üretir
- İkinci AI kontrolü (derleme öncesi doğrulama) varsayılan olarak kapalı; --validate ile açılır
- LaTeX'i PDF olarak derler:
    güvenli ön düzeltmeler → derleme → ek otomatik düzeltmeler →
    derleyici hatalarıyla AI onarımı → gerekirse hatalara rağmen üretilen en iyi PDF
- Sonuçları output/ klasörüne .pdf + .tex olarak kaydeder (examiner.py bu .tex'leri izler)
- Başarılı işlemden sonra kaynak PDF silinir; AI yanıtı alınıp PDF üretilemezse
  kaynak PDF silinmez, watch_folder/failed/ klasörüne taşınır
- Tüm loglar ekrana ve logs/main.log dosyasına yazılır
- --once bayrağı ile tek seferlik çalışır
- sync.py bu dosyayı kütüphane olarak da kullanır: siteden (Rondelet → Not otomasyonu) gelen
  PDF'leri process_pdf() ile işler, logları LOG_RECORD_LISTENERS üzerinden siteye akıtır.
  sync.py çalışırken main.py'yi ayrıca başlatmaya gerek yoktur.

Kullanım:
  python main.py                 # İzleme modu
  python main.py --once          # Mevcut dosyaları işle ve çık
  python main.py --validate      # İkinci AI kontrolünü aç (derlemeden önce ayrıca doğrular)
  python main.py --no-repair     # Derleme hatasında AI onarımını kapat

Ortam değişkenleri (.env):
  OPENROUTER_API_KEY   Zorunlu
  NOTE_MODEL           Not üretim modeli (varsayılan: openai/gpt-5.5)
  VALIDATOR_MODEL      Doğrulama/onarım modeli (varsayılan: google/gemini-3.1-pro-preview)

Gereksinimler:
  - poppler: sudo apt-get install poppler-utils
  - LaTeX: sudo apt-get install texlive-full
  - pip install pdf2image Pillow requests python-dotenv watchdog
    (watchdog yalnızca izleme modunda, python-dotenv isteğe bağlı)
"""

import os
import re
import sys
import json
import time
import base64
import shutil
import signal
import difflib
import logging
import argparse
import platform
import tempfile
import threading
import subprocess
from io import BytesIO
from pathlib import Path
from datetime import datetime
from functools import lru_cache
from dataclasses import dataclass, field
from logging.handlers import RotatingFileHandler

import latex_security

try:
    from pdf2image import convert_from_path, pdfinfo_from_path
except ImportError:
    print("❌ pip install pdf2image")
    sys.exit(1)

try:
    from PIL import Image
except ImportError:
    print("❌ pip install Pillow")
    sys.exit(1)

try:
    import requests
except ImportError:
    print("❌ pip install requests")
    sys.exit(1)

try:
    from dotenv import load_dotenv
except ImportError:
    def load_dotenv(path):
        """python-dotenv kurulu değilse .env dosyasındaki KEY=VALUE satırlarını okur."""
        try:
            lines = Path(path).read_text(encoding="utf-8").splitlines()
        except OSError:
            return False
        for line in lines:
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            os.environ.setdefault(key.removeprefix("export ").strip(), value.strip().strip("'\""))
        return True

# watchdog yalnızca izleme modunda gerekir; sync.py bu dosyayı onsuz da kullanabilir.
try:
    from watchdog.observers import Observer
    from watchdog.events import FileSystemEventHandler
except ImportError:
    Observer = None
    FileSystemEventHandler = object


# ═══════════════════════════════════════════════
# YAPILANDIRMA
# ═══════════════════════════════════════════════

BASE_DIR = Path(__file__).resolve().parent
WATCH_FOLDER = BASE_DIR / "watch_folder"
FAILED_FOLDER = WATCH_FOLDER / "failed"
OUTPUT_FOLDER = BASE_DIR / "output"
TEMP_FOLDER = BASE_DIR / "temp"
LATEX_CACHE_DIR = TEMP_FOLDER / "texmf-onbellek"   # lualatex yazı tipi önbelleği (her iş kopyasını alır)
LOG_DIR = BASE_DIR / "logs"
LOG_FILE = LOG_DIR / "main.log"
LATEX_LOG_DIR = LOG_DIR / "latex"

load_dotenv(BASE_DIR / ".env")
OPENROUTER_API_KEY = os.getenv("OPENROUTER_API_KEY")
OPENROUTER_API_URL = os.getenv("OPENROUTER_API_URL", "https://openrouter.ai/api/v1/chat/completions")
MODEL = os.getenv("NOTE_MODEL", "anthropic/claude-opus-5.5")
DEFAULT_MODEL = MODEL                # .env'deki model; sitede model seçilmeyen işler bununla yazılır
REASONING_EFFORT = None             # Sitede seçilen düşünme seviyesi (none…max); None: modelin kendi seviyesi
VALIDATOR_MODEL = os.getenv("VALIDATOR_MODEL", "xiaomi/mimo-v2.6-pro")
APP_TITLE = "PDF Lecture Notes"

PDF_DPI = 200
MAX_TOKENS = 64000
TEMPERATURE = 0.1
API_TIMEOUT = 600                    # saniye
API_MAX_RETRIES = 3
VALIDATOR_TEMPERATURE = 0.1
VALIDATOR_TIMEOUT = 600
VALIDATOR_MAX_RETRIES = 2
VALIDATOR_MIN_LENGTH_RATIO = 0.8     # doğrulayıcı çıktısı orijinalin %80'inden kısaysa reddedilir
LATEX_TIMEOUT = 180                  # her derleme geçişi için saniye
LARGE_REQUEST_BYTES = 40 * 1024 * 1024
TEMP_PREFIX = "main_"

VALIDATE_BEFORE_COMPILE = False      # İkinci AI kontrolü: her belge derlemeden önce kontrol edilir (--validate ile açılır)
AI_REPAIR_ENABLED = True             # Derleme hata verirse hatalar ikinci modele gönderilip onarılır (--no-repair ile kapanır)

SYSTEM_PROMPT = r"""Act as an expert STEM academic transcriber, technical editor, and LaTeX typesetter. Your sole objective is to analyze handwritten notes provided as images, extract every detail, and output a flawlessly structured, pure LaTeX document.

Follow these absolute, non-negotiable directives:

1. PURE LATEX OUTPUT (NO MARKDOWN):
Your output must be a single, fully compilable LaTeX document. Do not use any Markdown formatting (no ```, **, ##, etc.). Start immediately with \documentclass[12pt,a4paper]{article} and end exactly with \end{document}. Do not include any conversational text, explanations, or pleasantries before or after the code.

2. CRITICAL COMPILATION SAFETY RULES (PREVENTING FATAL ERRORS):
To ensure strict compilation, you MUST adhere to the following LaTeX rules:
- Math Mode Delimiters: Strictly use $...$ for inline variables/math within text. Use \[ ... \] or \begin{align} ... \end{align} for standalone block equations. 
- No Blank Lines in Math Environments: NEVER leave a blank empty line inside \[ ... \], \begin{align} ... \end{align}, \begin{pmatrix} ... \end{pmatrix}, or \begin{cases} ... \end{cases}. This causes the "Paragraph ended before..." fatal error.
- Figure Captions (CRITICAL): NEVER place \caption{...} or \label{...} inside the \begin{tikzpicture} ... \end{tikzpicture} environment. This causes a fatal compilation error. They MUST be placed immediately AFTER \end{tikzpicture} but still inside the \begin{figure} environment.
- TikZ 'angle' Library Syntax (CRITICAL): When using \pic [angle=A--B--C] to draw angles, A, B, and C MUST be explicitly named coordinates. NEVER use inline calculations (e.g., $(P)!0.5!(Q)$) or raw coordinates (e.g., (3,1)) directly inside the angle=... parameter. You must define them via \coordinate first.
- TikZ Semicolons: Ensure every single TikZ command (\draw, \fill, \node, \coordinate, \pic) ends with a semicolon (;).
- Enumitem Syntax: When creating lists, strictly use balanced labels such as \begin{enumerate}[label=\arabic*.] or \begin{enumerate}[label=(\alph*)]. NEVER use unbalanced or unescaped parentheses like [label=\alph*)].
- Tabular/Array Environments: Every row MUST end with a double backslash (\\) before any \hline or \midrule command. 

3. DOCUMENT STRUCTURE & PREAMBLE:
Include the following packages and settings in your preamble:
- Packages: amsmath, amssymb, amsthm, mathtools, geometry, inputenc, fontenc, hyperref, enumitem, tikz, pgfplots.
- TikZ Libraries: angles, quotes, patterns, calc, intersections, arrows.meta, positioning.
- Settings: \pgfplotsset{compat=1.18} and \geometry{margin=2.5cm}.
- Environments: Define theorem, definition, and remark environments using \newtheorem. For proofs, strictly use \begin{proof} ... \end{proof}. For solutions, use \begin{proof}[Solution] ... \end{proof}. Avoid raw text like \textbf{Proof.} outside of proper environments.
- Title: Generate an appropriate \title, \author, and \date based on the document's content.

4. STRICTLY ENGLISH & ACADEMIC TONE:
Translate and write EVERYTHING in English. Do not output a single word in the original language. Use academic, clear, and active language (e.g., "Applying Theorem 3.2 yields..."). Explain any abbreviations upon first use.

5. COMPREHENSIVE EXTRACTION & CONTEXTUAL IMPUTATION:
Extract every piece of information without omitting anything. If the notes lack logical flow, restructure them into a coherent academic format. If words, equations, or derivation steps are illegible or missing, do not leave "[unreadable]" placeholders. Analyze the STEM context to deduce and seamlessly fill in the missing information to maintain scientific integrity.

6. ABSOLUTE LATEX ENFORCEMENT FOR MATHEMATICS:
Every mathematical expression, variable, and unit MUST be in LaTeX math mode. Never use plain text for variables. Escape literal text characters like \%, \#, \&, \_ outside of math/specific environments. For all matrix environments (e.g., bmatrix, pmatrix, vmatrix), meticulously verify that the number of alignment tabs (&) does not exceed the explicit column count.

7. ADVANCED DIAGRAMS & FIGURES (TikZ/pgfplots):
You MUST recreate all diagrams, graphs, circuits, and charts. Never skip a visual. Wrap every tikzpicture environment inside a \begin{figure}[h!] \centering ... \end{figure} block.
- 2D/3D Plots & Vectors: Use pgfplots or TikZ. Draw axes, grids, and origin. Use \fill for shaded regions and \draw[->, thick] for vectors. For 3D, use \begin{axis}[view={...}{...}].
- Set/Venn Diagrams: Draw with TikZ, shade intersections, and label sets accurately.
- Quality Standards: Every figure must have a \caption{...} and a \label{fig:...}, referenced in the text using \ref{fig:...}. As explicitly stated, \caption and \label MUST be outside the tikzpicture block.
- Fallback for Extreme Complexity: If a drawing is far too complex for TikZ, simplify it as much as possible for TikZ, and describe the uncodable details meticulously in English within a \begin{remark} environment.

8. STRICT SYNTAX & ALIGNMENT TAB CONTROL:
You must completely avoid the "Extra alignment tab" compilation error.
- In plain text, never write an unescaped ampersand. If you mean "and" or the symbol itself outside of math alignment, you MUST escape it as \&.
- In align, aligned, array, tabular, and all matrix environments, count your columns explicitly. The number of ampersands (&) in any single row must exactly equal the number of defined columns minus one. Do not output rogue & characters.

9. FORCED STRUCTURAL VALIDATION (PRE-OUTPUT CHECK):
Before generating the final LaTeX block, you must internally verify every alignment environment (tabular, array, matrix, align). Ensure absolutely that the number of & symbols in every single row matches the defined column count minus one. Verify that no \caption or \label commands are trapped inside a tikzpicture. Check that no un-named dynamic coordinates exist inside TikZ angle syntax.
"""

# İkinci AI kontrolü promptu: doğrulayıcı başlığı + not üretim promptunun kendisi
VALIDATOR_SYSTEM_PROMPT = (
    r"""You are an expert LaTeX proofreader.
Check the following LaTeX code for syntax errors, unclosed environments, missing math delimiters, and structural mistakes.
Return ONLY the corrected LaTeX code.
Do not add markdown code blocks, explanations, comments, or notes.
If the code is already correct, output it exactly as-is.
Be careful about that LaTeX code is producted by AI with this prompt, you have to apply the rules in this prompt also. 
        
Prompt:
"""
    + SYSTEM_PROMPT
    # EKLENDİ: doğrulayıcının belgeyi kısaltıp yarım bırakmasını önleyen kurallar
    + r"""
ADDITIONAL RULES FOR YOUR REPLY AS THE PROOFREADER:
- Return the COMPLETE document, from \documentclass to \end{document}. Never truncate, shorten, or summarize any part of it.
- Preserve all of the content (text, equations, figures, examples, and solutions). Change only what is necessary to fix LaTeX errors or to enforce the rules above.
"""
)

# Derleme başarısız olursa doğrulama modeline gönderilen onarım isteği
REPAIR_REQUEST = (
    "The following LaTeX document failed to compile with {engine}.\n"
    "Compiler errors (line numbers refer to the document below):\n"
    "{errors}\n\n"
    "Fix these errors and any other compilation problems you notice. "
    "Return ONLY the complete corrected LaTeX document.\n\n"
    "{latex}"
)


# ═══════════════════════════════════════════════
# TERMİNAL VE LOG
# ═══════════════════════════════════════════════

class C:
    H = '\033[95m'; B = '\033[94m'; CN = '\033[96m'; G = '\033[92m'
    W = '\033[93m'; F = '\033[91m'; E = '\033[0m'; BO = '\033[1m'; D = '\033[2m'


ANSI_RE = re.compile(r"\033\[[0-9;]*m")
file_logger = logging.getLogger("notes_main")
file_logger.addHandler(logging.NullHandler())
file_logger.propagate = False

# Log satırlarını dinleyenler (sync.py → sitenin Loglar sekmesi). Her biri yapılandırılmış bir kayıt alır:
# {"level": "info|ok|warn|error|fix|step|header|sub", "message": ..., "step": n, "total": N}
LOG_RECORD_LISTENERS = []


def setup_file_logging():
    """Logları ekrana ek olarak logs/main.log dosyasına da yazar (5 MB × 3 yedek)."""
    LOG_DIR.mkdir(parents=True, exist_ok=True)
    handler = RotatingFileHandler(LOG_FILE, maxBytes=5 * 1024 * 1024, backupCount=3, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s | %(levelname)-7s | %(message)s"))
    file_logger.addHandler(handler)
    file_logger.setLevel(logging.INFO)


def ts():
    return datetime.now().strftime("%H:%M:%S")

def _emit(level, console_line, file_text, record=None):
    print(console_line, flush=True)
    file_logger.log(level, ANSI_RE.sub("", str(file_text)))
    if record is not None:
        for listener in LOG_RECORD_LISTENERS:
            listener(record)

def log_info(msg):
    _emit(logging.INFO, f"  {C.D}[{ts()}]{C.E} {C.B}ℹ{C.E}  {msg}", msg, {"level": "info", "message": str(msg)})

def log_ok(msg):
    _emit(logging.INFO, f"  {C.D}[{ts()}]{C.E} {C.G}✅{C.E} {msg}", f"✅ {msg}", {"level": "ok", "message": str(msg)})

def log_warn(msg):
    _emit(logging.WARNING, f"  {C.D}[{ts()}]{C.E} {C.W}⚠️{C.E}  {msg}", msg, {"level": "warn", "message": str(msg)})

def log_err(msg, fix=None):
    _emit(logging.ERROR, f"  {C.D}[{ts()}]{C.E} {C.F}❌ {msg}{C.E}", msg, {"level": "error", "message": str(msg)})
    if fix:
        _emit(logging.ERROR, f"           {C.W}💡 {fix}{C.E}", f"   💡 {fix}", {"level": "fix", "message": str(fix)})

def log_step(n, total, msg):
    _emit(logging.INFO, f"  {C.D}[{ts()}]{C.E} {C.CN}[{n}/{total}]{C.E} {msg}", f"[{n}/{total}] {msg}",
          {"level": "step", "message": str(msg), "step": n, "total": total})

def log_header(msg):
    _emit(logging.INFO, f"\n{'═' * 60}\n  {C.BO}{C.H}{msg}{C.E}\n{'═' * 60}", f"{'═' * 12} {msg} {'═' * 12}",
          {"level": "header", "message": str(msg)})

def log_sub(msg):
    _emit(logging.INFO, f"\n  {C.BO}{'─' * 50}{C.E}\n  {C.BO}{msg}{C.E}\n  {C.BO}{'─' * 50}{C.E}",
          f"{'─' * 12} {msg} {'─' * 12}", {"level": "sub", "message": str(msg)})


# ═══════════════════════════════════════════════
# YARDIMCI FONKSİYONLAR
# ═══════════════════════════════════════════════

def fmt_size(num_bytes):
    if num_bytes >= 1024 * 1024:
        return f"{num_bytes / (1024 * 1024):.2f} MB"
    return f"{num_bytes / 1024:.1f} KB"


def fmt_duration(seconds):
    if seconds >= 60:
        return f"{int(seconds // 60)}dk {int(seconds % 60)}s"
    return f"{seconds:.1f}s"


def write_text_atomic(path: Path, text: str):
    """Dosyayı önce gizli geçici dosyaya yazar, sonra tek adımda yerine taşır.
    Böylece klasörü izleyen scriptler (examiner.py, notion_upload.py) yarım dosya görmez."""
    tmp = path.with_name(f".{path.name}.tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def copy_file_atomic(src: Path, dst: Path):
    tmp = dst.with_name(f".{dst.name}.tmp")
    shutil.copy2(src, tmp)
    os.replace(tmp, dst)


def ensure_dirs():
    for folder in [WATCH_FOLDER, OUTPUT_FOLDER, TEMP_FOLDER, LOG_DIR]:
        folder.mkdir(parents=True, exist_ok=True)


@lru_cache(maxsize=1)
def get_latex_engine():
    """Kurulu ilk güvenli LaTeX motorunu döndürür: kafes (bubblewrap) varsa lualatex → xelatex → pdflatex,
    yoksa lualatex atlanır (güvenlik raporu R-01, latex_security.py)."""
    return latex_security.choose_engine()


def tool_version(cmd):
    """Bir aracın sürüm satırını döndürür (log için)."""
    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=10)
        lines = (result.stdout or result.stderr).strip().splitlines()
        return lines[0] if lines else "?"
    except (OSError, subprocess.TimeoutExpired):
        return "?"


def check_deps():
    log_sub("Bağımlılık Kontrolü")

    if not shutil.which("pdftoppm"):
        log_err("poppler bulunamadı", "sudo apt-get install poppler-utils")
        sys.exit(1)
    log_ok(f"poppler bulundu ({tool_version(['pdftoppm', '-v'])})")

    engine = get_latex_engine()
    if not engine:
        log_err("LaTeX motoru bulunamadı (lualatex/xelatex/pdflatex)", "sudo apt-get install texlive-full")
        sys.exit(1)
    log_ok(f"LaTeX motoru: {engine} ({tool_version([engine, '--version'])})")

    if not OPENROUTER_API_KEY or OPENROUTER_API_KEY == "your_api_key_here":
        log_err("API anahtarı ayarlanmamış", ".env dosyasına OPENROUTER_API_KEY=sk-or-... ekleyin")
        sys.exit(1)
    log_ok(f"API anahtarı bulundu (...{OPENROUTER_API_KEY[-4:]})")


def log_config():
    log_info(f"İzleme:       {WATCH_FOLDER}")
    log_info(f"Çıktı:        {OUTPUT_FOLDER}")
    log_info(f"Başarısızlar: {FAILED_FOLDER}")
    log_info(f"Log dosyası:  {LOG_FILE}")
    log_info(f"Model:        {MODEL} (max_tokens={MAX_TOKENS}, temperature={TEMPERATURE}, DPI={PDF_DPI})")
    if VALIDATE_BEFORE_COMPILE:
        log_info(f"AI kontrolü:  AÇIK (--validate) — her belge derlemeden önce {VALIDATOR_MODEL} ile ayrıca kontrol edilir")
    else:
        log_info("AI kontrolü:  kapalı (ikinci AI kontrolü; açmak için --validate)")
    if AI_REPAIR_ENABLED:
        log_info(f"AI onarımı:   {VALIDATOR_MODEL} (sadece derleme hata verirse)")
    else:
        log_warn("AI onarımı:   KAPALI (--no-repair)")
    log_info(f"Python:       {platform.python_version()} | PID: {os.getpid()}")


def force_delete(path: Path):
    """Dosyayı 5 denemeye kadar silmeyi dener."""
    if not path.exists():
        return
    for attempt in range(5):
        try:
            path.unlink()
            log_ok(f"Kaynak PDF silindi: {path.name}")
            return
        except PermissionError:
            log_warn(f"Dosya kilitli, bekleniyor... ({attempt + 1}/5)")
            time.sleep(1)
        except FileNotFoundError:
            return
        except OSError as e:
            log_warn(f"Silme hatası: {e}, tekrar deneniyor... ({attempt + 1}/5)")
            time.sleep(1)
    log_err(f"Silinemedi: {path.name}", f"rm '{path}'")


def move_to_failed(path: Path):
    """AI yanıtı alınıp PDF üretilemeyen kaynak dosyayı silmek yerine failed/ klasörüne taşır."""
    if not path.exists():
        return
    FAILED_FOLDER.mkdir(parents=True, exist_ok=True)
    target = FAILED_FOLDER / path.name
    if target.exists():
        target = FAILED_FOLDER / f"{path.stem}_{datetime.now():%Y%m%d_%H%M%S}{path.suffix}"
    try:
        shutil.move(str(path), str(target))
        log_warn(f"Kaynak PDF silinmedi, saklandı: {target}")
        log_info("Tekrar denemek için dosyayı watch_folder/ klasörüne geri taşıyın")
    except OSError as e:
        log_err(f"Kaynak PDF taşınamadı: {e}")


# ═══════════════════════════════════════════════
# İŞ TAKİBİ (geçici klasör + token/maliyet)
# ═══════════════════════════════════════════════

@dataclass
class UsageTotals:
    calls: int = 0
    prompt_tokens: int = 0
    completion_tokens: int = 0
    cost: float = 0.0
    has_cost: bool = False

    def add(self, usage: dict):
        self.calls += 1
        self.prompt_tokens += int(usage.get("prompt_tokens") or 0)
        self.completion_tokens += int(usage.get("completion_tokens") or 0)
        if usage.get("cost") is not None:
            self.cost += float(usage["cost"])
            self.has_cost = True

    def summary(self):
        text = (f"{self.calls} API yanıtı | giriş: {self.prompt_tokens:,} token | "
                f"çıkış: {self.completion_tokens:,} token")
        if self.has_cost:
            text += f" | maliyet: ${self.cost:.4f}"
        return text


@dataclass
class Job:
    name: str
    work_dir: Path
    usage: UsageTotals = field(default_factory=UsageTotals)
    started: float = field(default_factory=time.time)


def new_job(name: str) -> Job:
    TEMP_FOLDER.mkdir(parents=True, exist_ok=True)
    work_dir = Path(tempfile.mkdtemp(prefix=TEMP_PREFIX, dir=TEMP_FOLDER))
    log_info(f"Geçici çalışma klasörü: {work_dir}")
    return Job(name, work_dir)


def finish_job(job: Job, success: bool):
    log_info(f"Toplam API kullanımı: {job.usage.summary()}")
    log_info(f"Toplam süre: {fmt_duration(time.time() - job.started)}")
    if success:
        shutil.rmtree(job.work_dir, ignore_errors=True)
    else:
        log_info(f"Hata ayıklama dosyaları saklandı: {job.work_dir}")


# ═══════════════════════════════════════════════
# API
# ═══════════════════════════════════════════════

@dataclass
class ApiResult:
    text: str
    finish_reason: str
    usage: dict
    elapsed: float


RETRYABLE_STATUS = {408, 409, 425, 429, 500, 502, 503, 504}
HTTP_ERRORS = {
    400: ("Geçersiz istek", "İstek bağlam sınırını aşmış veya model adı hatalı olabilir"),
    401: ("Kimlik doğrulama hatası", "API anahtarını kontrol edin (.env → OPENROUTER_API_KEY)"),
    402: ("Yetersiz kredi", "OpenRouter hesabına kredi yükleyin"),
    403: ("Erişim reddedildi", "Model erişimi veya içerik denetimi engeli olabilir"),
    404: ("Model bulunamadı", "Model adını kontrol edin"),
    408: ("Sunucu tarafında zaman aşımı", None),
    413: ("İstek çok büyük", "Daha küçük PDF deneyin"),
    429: ("Rate limit", "Birkaç dakika bekleyin"),
    500: ("Sunucu hatası", None),
    502: ("Sağlayıcı hatası (bad gateway)", None),
    503: ("Servis geçici olarak kullanılamıyor", None),
    504: ("Ağ geçidi zaman aşımı", None),
}


def _error_detail(resp):
    try:
        data = resp.json()
    except ValueError:
        return resp.text[:500]
    error = data.get("error") if isinstance(data, dict) else None
    if isinstance(error, dict):
        detail = str(error.get("message") or error)
        raw = (error.get("metadata") or {}).get("raw") if isinstance(error.get("metadata"), dict) else None
        return detail + (f" | {str(raw)[:300]}" if raw else "")
    return str(error or data)[:500]


def _parse_retry_after(value):
    try:
        return min(max(int(float(value)), 1), 120) if value else None
    except (TypeError, ValueError):
        return None


def _message_text(message: dict) -> str:
    content = message.get("content")
    if isinstance(content, list):
        return "".join(part.get("text", "") for part in content if isinstance(part, dict))
    return content or ""


def log_usage(usage: dict):
    parts = [f"Giriş={usage.get('prompt_tokens', '?')}",
             f"Çıkış={usage.get('completion_tokens', '?')}",
             f"Toplam={usage.get('total_tokens', '?')}"]
    reasoning = (usage.get("completion_tokens_details") or {}).get("reasoning_tokens")
    if reasoning:
        parts.append(f"Düşünme={reasoning}")
    cached = (usage.get("prompt_tokens_details") or {}).get("cached_tokens")
    if cached:
        parts.append(f"Önbellek={cached}")
    if usage.get("cost") is not None:
        parts.append(f"Maliyet=${float(usage['cost']):.4f}")
    log_info("Token kullanımı: " + ", ".join(parts))


def _handle_response(resp, elapsed, usage_totals):
    """Tek bir HTTP yanıtını değerlendirir. Dönüş: (ApiResult | None, tekrar_denenebilir, bekleme_süresi)"""
    log_info(f"HTTP yanıt kodu: {resp.status_code} ({elapsed:.1f}s)")
    remaining = resp.headers.get("x-ratelimit-remaining")
    if remaining is not None:
        log_info(f"Rate limit kalan: {remaining} | Reset: {resp.headers.get('x-ratelimit-reset') or '?'}")

    if resp.status_code != 200:
        title, fix = HTTP_ERRORS.get(resp.status_code, ("API hatası", None))
        log_err(f"{title} ({resp.status_code}): {_error_detail(resp)}", fix)
        return None, resp.status_code in RETRYABLE_STATUS, _parse_retry_after(resp.headers.get("retry-after"))

    try:
        data = resp.json()
    except ValueError:
        log_err(f"Yanıt JSON formatında değil: {resp.text[:300]!r}")
        return None, True, None

    if data.get("error"):
        log_err(f"API yanıtında hata var: {_error_detail(resp)}")
        return None, True, None

    provider = data.get("provider")
    log_info(f"Yanıt ID: {data.get('id', '?')}")
    log_info(f"Kullanılan model: {data.get('model', '?')}" + (f" | Sağlayıcı: {provider}" if provider else ""))

    usage = data.get("usage") or {}
    if usage:
        usage_totals.add(usage)
        log_usage(usage)

    choices = data.get("choices") or []
    if not choices:
        log_err("API yanıtında 'choices' alanı boş veya eksik")
        log_info(f"Yanıt anahtarları: {list(data.keys())}")
        return None, True, None

    choice = choices[0]
    if choice.get("error"):
        log_err(f"Model yanıtında hata: {choice['error']}")
        return None, True, None

    finish_reason = choice.get("finish_reason") or "?"
    native_reason = choice.get("native_finish_reason")
    text = _message_text(choice.get("message") or {})
    log_info(f"Bitiş sebebi: {finish_reason}"
             + (f" (sağlayıcı: {native_reason})" if native_reason and native_reason != finish_reason else ""))
    log_info(f"Yanıt uzunluğu: {len(text)} karakter, {len(text.splitlines())} satır")

    if not text.strip():
        log_err("Model boş yanıt döndürdü")
        return None, True, None
    if finish_reason == "length":
        log_warn("⚠️ Yanıt token limitine ulaştı, çıktı eksik olabilir!")

    log_ok(f"API yanıtı alındı ({elapsed:.1f}s)")
    return ApiResult(text, finish_reason, usage, elapsed), False, None


def call_openrouter(label, model, messages, usage_totals, *, max_tokens=None, temperature=None,
                    reasoning=None, timeout=API_TIMEOUT, max_retries=API_MAX_RETRIES):
    """OpenRouter'a istek atar ve yanıtı ayrıntılı loglar.
    Geçici hatalarda (zaman aşımı, bağlantı, 429, 5xx, boş yanıt) bekleyip tekrar dener;
    401/402 gibi kalıcı hatalarda hemen vazgeçer. Başarılıysa ApiResult, değilse None döner."""
    payload = {"model": model, "messages": messages}
    if max_tokens:
        payload["max_tokens"] = max_tokens
    if temperature is not None:
        payload["temperature"] = temperature
    if reasoning:
        payload["reasoning"] = {"effort": reasoning}
    body = json.dumps(payload).encode("utf-8")
    headers = {
        "Authorization": f"Bearer {OPENROUTER_API_KEY}",
        "Content-Type": "application/json",
        "HTTP-Referer": "https://localhost",
        "X-Title": APP_TITLE,
    }

    log_info(f"🤖 {label} | Model: {model} | max_tokens: {max_tokens or 'varsayılan'} | "
             f"temperature: {temperature if temperature is not None else 'varsayılan'} | "
             f"düşünme: {reasoning or 'modelin varsayılanı'}")
    log_info(f"🌐 Endpoint: {OPENROUTER_API_URL} | İstek boyutu: {fmt_size(len(body))} | Zaman aşımı: {timeout}s")

    for attempt in range(1, max_retries + 1):
        log_info(f"API isteği gönderiliyor (deneme {attempt}/{max_retries}, bu birkaç dakika sürebilir)...")
        retry_wait = 10 * attempt
        t0 = time.time()
        try:
            resp = requests.post(OPENROUTER_API_URL, headers=headers, data=body, timeout=timeout)
        except requests.exceptions.Timeout:
            log_err(f"API zaman aşımı ({timeout}s aşıldı)", "Daha küçük PDF deneyin")
        except requests.exceptions.ConnectionError as connection_error:
            log_err(f"Bağlantı hatası: {connection_error}", "İnternet bağlantısını kontrol edin")
        except requests.exceptions.RequestException as request_error:
            log_err(f"İstek hatası: {type(request_error).__name__}: {request_error}")
        else:
            result, retryable, retry_after = _handle_response(resp, time.time() - t0, usage_totals)
            if result:
                return result
            if not retryable and "reasoning" in payload:
                # Bazı modeller seçilen düşünme seviyesini almaz: seviyesiz bir kez daha sorulur
                log_warn(f"{label}: model '{reasoning}' düşünme seviyesini kabul etmemiş olabilir; seviyesiz tekrar deneniyor")
                payload.pop("reasoning")
                body = json.dumps(payload).encode("utf-8")
                continue
            if not retryable:
                log_err(f"{label}: kalıcı hata, tekrar denenmeyecek")
                return None
            retry_wait = retry_after or retry_wait

        if attempt < max_retries:
            log_info(f"{retry_wait}s bekleniyor, sonra tekrar denenecek...")
            time.sleep(retry_wait)

    log_err(f"{label}: {max_retries} denemenin hepsi başarısız oldu")
    return None


# ═══════════════════════════════════════════════
# LATEX TEMİZLEME VE OTOMATİK DÜZELTME
# ═══════════════════════════════════════════════

CODE_BLOCK_RE = re.compile(r"```[A-Za-z]*[ \t]*\n(.*?)```", re.DOTALL)
FENCE_START_RE = re.compile(r"^```[A-Za-z]*[ \t]*\n?", re.MULTILINE)
FENCE_END_RE = re.compile(r"\n?```[ \t]*$", re.MULTILINE)
EMOJI_RE = re.compile("[\U0001F000-\U0001FAFF\u2600-\u27BF\u2B00-\u2BFF\uFE0F\u200B\u200D\uFEFF]")


def clean_latex(content: str, complete_missing_end: bool = True) -> str:
    """API yanıtından saf LaTeX belgesini çıkarır: kod bloğu işaretleri,
    \\documentclass öncesi / \\end{document} sonrası metin ve emojiler temizlenir."""
    if not content:
        return ""
    text = content.strip()

    for block in CODE_BLOCK_RE.findall(text):
        if "\\documentclass" in block:
            text = block.strip()
            break
    else:
        text = FENCE_END_RE.sub("", FENCE_START_RE.sub("", text)).strip()

    start = text.find("\\documentclass")
    if start > 0:
        log_info(f"\\documentclass öncesindeki {start} karakterlik metin atıldı")
        text = text[start:]

    end = re.search(r"\\end\{document\}", text)
    if end:
        trailing = text[end.end():].strip()
        if trailing:
            log_info(f"\\end{{document}} sonrasındaki {len(trailing)} karakterlik metin atıldı")
        text = text[:end.end()]
    elif complete_missing_end and "\\documentclass" in text:
        log_warn("\\end{document} bulunamadı (yanıt yarım kalmış olabilir), sona eklendi")
        text += "\n\\end{document}\n"

    emoji_count = len(EMOJI_RE.findall(text))
    if emoji_count:
        text = EMOJI_RE.sub("", text)
        log_info(f"{emoji_count} emoji/özel karakter temizlendi")

    return text


THEOREM_ENVS = {
    "theorem": "Theorem", "definition": "Definition", "lemma": "Lemma",
    "corollary": "Corollary", "proposition": "Proposition", "example": "Example",
    "remark": "Remark", "note": "Note", "exercise": "Exercise", "problem": "Problem",
    "solution": "Solution", "claim": "Claim", "notation": "Notation",
}

BOX_ENVS = {
    "hintbox": ("blue!5!white", "blue!60!black", "Hint"),
    "warningbox": ("red!5!white", "red!70!black", "Warning"),
    "notebox": ("green!5!white", "green!50!black", "Note"),
}

# (paket, seçenek, kullanım deseni, bu ihtiyacı zaten karşılayan paketler)
PACKAGE_RULES = [
    ("amsmath", None,
     r"\\begin\{(?:align|gather|multline|flalign|alignat|cases|split|aligned|gathered|smallmatrix|[pbvBV]?matrix)\*?\}"
     r"|\\(?:text|dfrac|tfrac|binom|boxed|operatorname|DeclareMathOperator|eqref|intertext)\b",
     ("mathtools",)),
    ("amssymb", None,
     r"\\(?:mathbb|mathfrak|therefore|because|varnothing|leqslant|geqslant|blacksquare|checkmark|lesssim|gtrsim|nexists)\b",
     ()),
    ("mathtools", None,
     r"\\begin\{(?:[pbvBV]smallmatrix\*?|[pbvBV]?matrix\*|dcases\*?|rcases\*?)\}|\\(?:coloneqq|eqqcolon|mathclap|prescript)\b",
     ()),
    ("amsthm", None, r"\\begin\{proof\}|\\theoremstyle\{|\\qedhere\b", ()),
    ("xcolor", None, r"\\(?:textcolor|color|colorbox|fcolorbox|definecolor)\{",
     ("tikz", "pgfplots", "tcolorbox", "circuitikz", "color")),
    ("graphicx", None, r"\\includegraphics\b|\\(?:scalebox|resizebox|rotatebox)\{",
     ("tikz", "pgfplots", "tcolorbox", "circuitikz", "graphics")),
    ("float", None, r"\\begin\{(?:figure|table)\}\s*\[H\]", ()),
    ("booktabs", None, r"\\(?:toprule|midrule|bottomrule|cmidrule)\b", ()),
    ("array", None, r"\\begin\{(?:tabular|array)\}\s*\{(?:[^{}]|\{[^{}]*\})*?\b[mb]\{", ("tabularx",)),
    ("multirow", None, r"\\multirow\{", ()),
    ("tikz", None, r"\\begin\{tikzpicture\}|\\tikz\b|\\usetikzlibrary\{", ("pgfplots", "circuitikz")),
    ("pgfplots", None,
     r"\\begin\{(?:axis|semilogxaxis|semilogyaxis|loglogaxis|polaraxis|groupplot)\}|\\addplot\b|\\pgfplotsset\{", ()),
    ("circuitikz", None, r"\\begin\{circuitikz\}", ()),
    ("tcolorbox", "most", r"\\begin\{tcolorbox\}|\\newtcolorbox\{|\\tcbset\{", ()),
    ("enumitem", "shortlabels", r"\\begin\{(?:enumerate|itemize|description)\}\s*\[", ("enumerate", "paralist")),
    ("cancel", None, r"\\(?:cancel|bcancel|xcancel|cancelto)\{", ()),
    ("siunitx", None, r"\\(?:SI|si|SIrange)\{", ()),
    ("bm", None, r"\\bm\{", ()),
    ("mathrsfs", None, r"\\mathscr\{", ()),
    ("gensymb", None, r"\\(?:degree|celsius)\b", ("siunitx",)),
    ("subcaption", None, r"\\begin\{subfigure\}", ("subfig",)),
    ("caption", None, r"\\captionof\{", ("subcaption", "capt-of")),
    ("hyperref", None, r"\\(?:href|url|autoref)\{", ()),
]
LATE_PACKAGES = {"hyperref"}   # preamble'ın sonuna eklenmesi gerekenler

MATH_ENVS = ("align", "align*", "equation", "equation*", "gather", "gather*", "multline", "multline*",
             "flalign", "flalign*", "alignat", "alignat*", "split", "aligned", "gathered", "cases",
             "matrix", "pmatrix", "bmatrix", "vmatrix", "Vmatrix", "Bmatrix", "array")
MATH_ENV_RE = re.compile(r"\\begin\{(" + "|".join(re.escape(env) for env in MATH_ENVS) + r")\}.*?\\end\{\1\}",
                         re.DOTALL)
DISPLAY_MATH_RE = re.compile(r"(?<!\\)\\\[.*?(?<!\\)\\\]", re.DOTALL)
BLANK_LINES_RE = re.compile(r"\n[ \t]*(?:\n[ \t]*)+")
TIKZ_RE = re.compile(r"\\begin\{tikzpicture\}.*?\\end\{tikzpicture\}", re.DOTALL)
SPACE_NO_UNIT_RE = re.compile(r"\\([vh]space\*?)\{\s*(-?\d+(?:\.\d+)?)\s*\}")
LINEBREAK_NO_UNIT_RE = re.compile(r"\\\\\[\s*(-?\d+(?:\.\d+)?)\s*\]")
SHORT_LABEL_RE = re.compile(r"\\begin\{(?:enumerate|itemize|description)\}\s*\[(?![^\]]*=)[^\]]+\]")


def split_preamble(content):
    idx = content.find("\\begin{document}")
    return content[:idx] if idx >= 0 else content


def is_package_loaded(preamble, package):
    pattern = (r"\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{[^}]*(?<![\w-])"
               + re.escape(package) + r"(?![\w-])[^}]*\}")
    return re.search(pattern, preamble) is not None


def is_env_defined(content, env):
    pattern = (r"\\(?:newtheorem\*?|declaretheorem(?:\[[^\]]*\])?|newenvironment|renewenvironment|"
               r"NewDocumentEnvironment|newtcolorbox|newtcbtheorem)\s*\{" + re.escape(env) + r"\}")
    return re.search(pattern, content) is not None


def insert_after_documentclass(content, lines):
    match = re.search(r"\\documentclass\s*(?:\[[^\]]*\])?\s*\{[^}]*\}", content)
    if not match:
        return content
    block = "\n% Otomatik eklenen paketler (belgede eksikti)\n" + "\n".join(lines) + "\n"
    return content[:match.end()] + block + content[match.end():]


def insert_before_begin_document(content, text):
    idx = content.find("\\begin{document}")
    if idx < 0:
        return content
    return content[:idx] + text.rstrip("\n") + "\n" + content[idx:]


def _balanced_end(text, open_index):
    """text[open_index] == '{' için eşleşen '}' konumunu döndürür (bulunamazsa -1)."""
    depth, i = 0, open_index
    while i < len(text):
        ch = text[i]
        if ch == "\\":
            i += 2
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return i
        i += 1
    return -1


def _scan_optional_argument(text, start):
    """'[' sonrasından itibaren seçeneğin gerçek kapanışını bulur.
    Dönüş: (kapanış ']' konumu veya None, matematik içinde ']' geçiyor mu)"""
    depth, in_math, math_bracket, i = 0, False, False, start
    while i < len(text):
        ch = text[i]
        if ch == "\\":
            nxt = text[i + 1:i + 2]
            if nxt == "(":
                in_math = True
            elif nxt == ")":
                in_math = False
            i += 2
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth = max(depth - 1, 0)
        elif ch == "$":
            in_math = not in_math
        elif ch == "]" and depth == 0:
            if in_math:
                math_bracket = True
            else:
                return i, math_bracket
        elif ch == "\n" and text[i + 1:i + 2] == "\n":
            break
        i += 1
    return None, False


def wrap_optional_titles(content):
    """\\begin{example}[... $[0,1]$ ...] gibi başlıklarda matematik içindeki ']' seçeneği erken kapatır.
    Bu başlıklar {...} içine alınır: \\begin{example}[{... $[0,1]$ ...}]"""
    env_names = set(THEOREM_ENVS) | {"proof"} | set(re.findall(r"\\newtheorem\*?\s*\{(\w+)\}", content))
    pattern = re.compile(r"\\begin\{(?:" + "|".join(sorted(map(re.escape, env_names))) + r")\}\s*\[|\\item\s*\[")
    parts, last, count = [], 0, 0
    for match in pattern.finditer(content):
        start = match.end()
        if start < last or content.startswith("{", start):
            continue
        close, math_bracket = _scan_optional_argument(content, start)
        if close is not None and math_bracket:
            parts.append(content[last:start])
            parts.append("{" + content[start:close] + "}")
            last = close
            count += 1
    parts.append(content[last:])
    return "".join(parts), count


def remove_blank_lines_in_math(content):
    """Matematik ortamlarındaki boş satırlar 'Paragraph ended before...' hatasına yol açar; kaldırılır."""
    removed = 0

    def squeeze(match):
        nonlocal removed
        new_text, n = BLANK_LINES_RE.subn("\n", match.group(0))
        removed += n
        return new_text

    content = MATH_ENV_RE.sub(squeeze, content)
    content = DISPLAY_MATH_RE.sub(squeeze, content)
    return content, removed


def move_captions_out_of_tikz(content):
    """tikzpicture içindeki \\caption (ve hemen ardındaki \\label) komutlarını ortamın dışına taşır."""
    moved = 0

    def fix_picture(match):
        nonlocal moved
        block = match.group(0)
        captions = []
        while True:
            caption = re.search(r"\\caption\s*(?:\[[^\]]*\])?\s*\{", block)
            if not caption:
                break
            end = _balanced_end(block, caption.end() - 1)
            if end < 0:
                break
            stop = end + 1
            label = re.match(r"\s*\\label\s*\{[^}]*\}", block[stop:])
            if label:
                stop += label.end()
            captions.append(block[caption.start():stop].strip())
            block = block[:caption.start()] + block[stop:]
        if not captions:
            return match.group(0)
        moved += len(captions)
        return block + "\n" + "\n".join(captions)

    return TIKZ_RE.sub(fix_picture, content), moved


def apply_preflight_fixes(content):
    """Derlemeden önce uygulanan güvenli düzeltmeler (yalnızca kesin hataları giderir).
    Dönüş: (düzeltilmiş içerik, yapılan düzeltmelerin açıklamaları)"""
    fixes = []

    # Tanımsız teorem benzeri ortamlar
    missing_envs = [env for env in THEOREM_ENVS
                    if re.search(r"\\begin\{" + env + r"\}", content) and not is_env_defined(content, env)]
    if missing_envs:
        definitions = "\n".join(f"\\newtheorem{{{env}}}{{{THEOREM_ENVS[env]}}}[section]" for env in missing_envs)
        content = insert_before_begin_document(content, definitions)
        fixes.append(f"Tanımsız ortamlar tanımlandı: {', '.join(missing_envs)}")

    # Tanımsız tcolorbox kutuları
    for box, (back, frame, title) in BOX_ENVS.items():
        if f"\\begin{{{box}}}" in content and not is_env_defined(content, box):
            definition = (f"\\newtcolorbox{{{box}}}[1]{{colback={back},colframe={frame},"
                          f"fonttitle=\\bfseries,title={{{title}: #1}},"
                          f"sharp corners,boxrule=0.8pt,left=6pt,right=6pt,top=4pt,bottom=4pt}}")
            content = insert_before_begin_document(content, definition)
            fixes.append(f"Tanımsız kutu ortamı tanımlandı: {box}")

    # Tanımsız \questiongap / \smallquestiongap makroları
    for macro, height in (("questiongap", "5cm"), ("smallquestiongap", "3cm")):
        used = re.search(r"\\" + macro + r"\b", content)
        defined = re.search(r"\\(?:newcommand|renewcommand|providecommand|def)\s*\{?\\" + macro + r"\b", content)
        if used and not defined:
            content = insert_before_begin_document(
                content, f"\\newcommand{{\\{macro}}}{{\\par\\vspace*{{{height}}}\\par}}")
            fixes.append(f"Tanımsız \\{macro} makrosu tanımlandı")

    # Eksik paketler
    preamble = split_preamble(content)
    early, late, added = [], [], []
    for package, option, usage, provided_by in PACKAGE_RULES:
        if is_package_loaded(preamble, package) or any(is_package_loaded(preamble, p) for p in provided_by):
            continue
        if not re.search(usage, content):
            continue
        line = f"\\usepackage[{option}]{{{package}}}" if option else f"\\usepackage{{{package}}}"
        (late if package in LATE_PACKAGES else early).append(line)
        added.append(package)
    if early:
        content = insert_after_documentclass(content, early)
    if late:
        content = insert_before_begin_document(content, "\n".join(late))
    if added:
        fixes.append(f"Eksik paketler eklendi: {', '.join(added)}")

    # enumitem kısa etiketleri ([(a)] gibi) için shortlabels seçeneği
    preamble = split_preamble(content)
    enumitem = re.search(r"\\usepackage\s*(\[([^\]]*)\])?\s*\{enumitem\}", preamble)
    if enumitem and SHORT_LABEL_RE.search(content) and "shortlabels" not in (enumitem.group(2) or ""):
        options = enumitem.group(2)
        replacement = f"\\usepackage[{options + ',' if options else ''}shortlabels]{{enumitem}}"
        content = content[:enumitem.start()] + replacement + content[enumitem.end():]
        fixes.append("enumitem paketine shortlabels seçeneği eklendi ([(a)] gibi etiketler için)")

    # Başlıktaki matematik içinde ']' (örn. [... $[0,1]$]) seçeneği erken kapatıyor
    content, count = wrap_optional_titles(content)
    if count:
        fixes.append(f"Köşeli parantez içeren {count} ortam/madde başlığı {{...}} içine alındı")

    # Matematik ortamlarındaki boş satırlar
    content, count = remove_blank_lines_in_math(content)
    if count:
        fixes.append(f"Matematik ortamlarındaki {count} boş satır kaldırıldı")

    # tikzpicture içindeki \caption
    content, count = move_captions_out_of_tikz(content)
    if count:
        fixes.append(f"tikzpicture içindeki {count} \\caption dışarı taşındı")

    # Birimsiz boşluk komutları (\vspace{5} → \vspace{5cm}, \\[10] → \\[10pt])
    content, n_space = SPACE_NO_UNIT_RE.subn(r"\\\1{\2cm}", content)
    content, n_break = LINEBREAK_NO_UNIT_RE.subn(r"\\\\[\1pt]", content)
    if n_space + n_break:
        fixes.append(f"Birimsiz {n_space + n_break} boşluk komutuna birim eklendi")

    # pgfplots compat ayarı
    if is_package_loaded(split_preamble(content), "pgfplots") and not re.search(r"\\pgfplotsset\s*\{[^}]*compat", content):
        content = insert_before_begin_document(content, "\\pgfplotsset{compat=1.18}")
        fixes.append("pgfplots compat=1.18 ayarı eklendi")

    # TikZ 'origin' hataları
    if "shape=origin" in content:
        content = content.replace("shape=origin", "")
        fixes.append("Geçersiz 'shape=origin' kaldırıldı")
    if (re.search(r"\(origin\)", content) and not re.search(r"\\coordinate\s*(?:\[[^\]]*\])?\s*\(origin\)", content)
            and not re.search(r"\\node[^;]*?\(origin\)", content)):
        content, count = re.subn(r"(\\begin\{tikzpicture\}(?:\[[^\]]*\])?)",
                                 r"\1\n  \\coordinate (origin) at (0,0);", content)
        if count:
            fixes.append(f"Tanımsız (origin) koordinatı {count} tikzpicture'a eklendi")

    return content, fixes


def apply_reactive_fixes(content):
    """Derleme başarısız olursa denenen, daha geniş kapsamlı düzeltmeler."""
    fixes = []
    fixed = re.sub(r",\s*,", ",", content)
    fixed = re.sub(r"\[\s*,", "[", fixed)
    fixed = re.sub(r",\s*\]", "]", fixed)
    if fixed != content:
        fixes.append("Seçenek listelerindeki fazla virgüller temizlendi")
    return fixed, fixes


def adapt_for_engine(content, engine):
    """LuaLaTeX/XeLaTeX için inputenc/fontenc satırlarını kaldırır ve fontspec ekler."""
    if engine not in ("lualatex", "xelatex"):
        return content
    content = re.sub(r"\\usepackage\s*\[utf8\]\s*\{inputenc\}[ \t]*\n?", "", content)
    content = re.sub(r"\\usepackage\s*\[T1\]\s*\{fontenc\}[ \t]*\n?", "", content)
    if not is_package_loaded(split_preamble(content), "fontspec"):
        content = insert_before_begin_document(content, "\\usepackage{fontspec}")
    return content


def log_fixes(title, fixes):
    if not fixes:
        log_info(f"{title}: gerek yok")
        return
    log_info(f"{title}: {len(fixes)} düzeltme")
    for fix in fixes:
        log_info(f"   🔧 {fix}")


# ═══════════════════════════════════════════════
# İKİNCİ AI KONTROLÜ (DOĞRULAMA) VE AI ONARIMI
# ═══════════════════════════════════════════════

def check_candidate(original, candidate, finish_reason):
    """Doğrulayıcı/onarım çıktısının güvenle kullanılabilir olup olmadığını kontrol eder."""
    if finish_reason == "length":
        return False, "yanıt token limitinde kesilmiş (finish_reason=length)"
    for marker in ("\\documentclass", "\\begin{document}", "\\end{document}"):
        if marker not in candidate:
            return False, f"{marker} bulunamadı (yarım çıktı veya LaTeX yerine açıklama dönmüş)"
    ratio = len(candidate) / max(len(original), 1)
    if ratio < VALIDATOR_MIN_LENGTH_RATIO:
        return False, f"içerik orijinalin %{ratio * 100:.0f} uzunluğuna düştü (kısaltılmış olabilir)"
    return True, f"uzunluk oranı %{ratio * 100:.0f}"


def log_diff_summary(before, after, max_lines=8):
    if before == after:
        log_info("✅ Doğrulama sonucu: Kod değişiklik gerektirmedi")
        return
    diff = [line for line in difflib.unified_diff(before.splitlines(), after.splitlines(), lineterm="", n=0)
            if not line.startswith(("+++", "---", "@@"))]
    added = sum(1 for line in diff if line.startswith("+"))
    removed = len(diff) - added
    log_info(f"🔧 Düzeltme yapıldı: +{added} / -{removed} satır")
    for line in diff[:max_lines]:
        log_info(f"   {line[:1]} {line[1:].strip()[:110]}")
    if len(diff) > max_lines:
        log_info(f"   ... ve {len(diff) - max_lines} değişiklik satırı daha")


def validate_latex(latex, doc_name, job):
    """İkinci model ile LaTeX kontrolü. Çıktı güvenilir değilse ilk kod kullanılır."""
    log_sub("LaTeX Doğrulama (İkinci AI Kontrolü)")
    log_info(f"Dosya: {doc_name}")
    log_info(f"Girdi LaTeX boyutu: {len(latex)} karakter, {len(latex.splitlines())} satır")

    messages = [
        {"role": "system", "content": VALIDATOR_SYSTEM_PROMPT},
        {"role": "user", "content": f"Correct this LaTeX code if needed:\n\n{latex}"},
    ]
    result = call_openrouter("LaTeX doğrulama", VALIDATOR_MODEL, messages, job.usage,
                             temperature=VALIDATOR_TEMPERATURE, timeout=VALIDATOR_TIMEOUT,
                             max_retries=VALIDATOR_MAX_RETRIES)
    if not result:
        log_warn("İkinci kontrol yapılamadı, ilk kod kullanılıyor")
        return latex

    candidate = clean_latex(result.text, complete_missing_end=False)
    ok, reason = check_candidate(latex, candidate, result.finish_reason)
    if not ok:
        log_warn(f"Doğrulama çıktısı reddedildi: {reason} → ilk kod kullanılıyor")
        return latex
    log_ok(f"Doğrulama çıktısı kabul edildi ({reason})")
    log_diff_summary(latex, candidate)
    (job.work_dir / "dogrulanmis.tex").write_text(candidate, encoding="utf-8")
    return candidate


def ai_repair_latex(latex, errors, engine, job):
    """Derleyici hata mesajlarını doğrulama modeline gönderip onarılmış LaTeX ister."""
    log_sub("AI Onarımı (derleyici hatalarıyla)")
    log_info(f"{len(errors)} hata mesajı {VALIDATOR_MODEL} modeline gönderiliyor")
    request = REPAIR_REQUEST.format(engine=engine, errors="\n".join(f"- {e}" for e in errors[:25]), latex=latex)
    messages = [
        {"role": "system", "content": VALIDATOR_SYSTEM_PROMPT},
        {"role": "user", "content": request},
    ]
    result = call_openrouter("LaTeX onarımı", VALIDATOR_MODEL, messages, job.usage,
                             temperature=VALIDATOR_TEMPERATURE, timeout=VALIDATOR_TIMEOUT,
                             max_retries=VALIDATOR_MAX_RETRIES)
    if not result:
        log_warn("AI onarımı yapılamadı")
        return None
    candidate = clean_latex(result.text, complete_missing_end=False)
    ok, reason = check_candidate(latex, candidate, result.finish_reason)
    if not ok:
        log_warn(f"AI onarım çıktısı reddedildi: {reason}")
        return None
    log_ok(f"AI onarım çıktısı alındı ({reason})")
    log_diff_summary(latex, candidate)
    return candidate


# ═══════════════════════════════════════════════
# LATEX DERLEME
# ═══════════════════════════════════════════════

FILE_LINE_ERROR_RE = re.compile(r"^(.+?):(\d+): (.+)$")


@dataclass
class CompileAttempt:
    label: str
    content: str
    pdf: Path | None
    errors: list
    warnings: int = 0
    overfull: int = 0
    pages: int | None = None
    elapsed: float = 0.0
    log_text: str = ""

    @property
    def clean(self):
        return self.pdf is not None and not self.errors


@dataclass
class BuildResult:
    success: bool            # PDF üretildi mi
    clean: bool              # hatasız derlendi mi
    pdf_path: Path | None
    tex_path: Path | None
    pages: int | None = None                        # üretilen PDF'in sayfa sayısı
    errors: list = field(default_factory=list)      # tutulan denemedeki LaTeX hataları


def parse_latex_errors(log_text, source):
    """LaTeX log'undan hata mesajlarını satır numarası ve kaynak satırıyla birlikte çıkarır."""
    src_lines = source.splitlines()
    errors, seen = [], set()
    for line in log_text.splitlines():
        match = FILE_LINE_ERROR_RE.match(line)
        if match:
            path, lineno, message = match.group(1), int(match.group(2)), match.group(3).strip()
            if path.endswith("document.tex"):
                entry = f"Satır {lineno}: {message}"
                if 0 < lineno <= len(src_lines) and src_lines[lineno - 1].strip():
                    entry += f"  →  {src_lines[lineno - 1].strip()[:120]}"
            else:
                entry = f"{Path(path).name}:{lineno}: {message}"
        elif line.startswith("! "):
            entry = line[2:].strip()
        else:
            continue
        if entry not in seen:
            seen.add(entry)
            errors.append(entry)
    return errors


@lru_cache(maxsize=1)
def warn_no_sandbox(engine):
    """Kafes kurulamıyorsa bir kez uyarır (derleme yine de beyaz listeli ortam ve paranoid kipte çalışır)."""
    log_warn(f"LaTeX kafesi (bubblewrap) yok: {engine} kafessiz ama anahtarsız ortam ve kısıtlı dosya erişimiyle "
             "çalışıyor, lualatex kullanılmıyor. Kurmak için: sudo apt-get install bubblewrap")


def run_latex(label, content, work_dir, engine):
    """Belgeyi (en fazla) iki geçişte derler. Hata olsa da üretilen PDF saklanır."""
    work_dir.mkdir(parents=True, exist_ok=True)
    tex_file = work_dir / "document.tex"
    pdf_file = work_dir / "document.pdf"
    log_file = work_dir / "document.log"
    tex_file.write_text(content, encoding="utf-8")
    started = time.time()
    output = ""

    blocked = latex_security.forbidden_commands(content)
    if blocked:
        message = ("Güvenlik: bu belge derlenmedi, şu komutlar kullanılamaz: " + "; ".join(blocked)
                   + ". Kaldırıp yalnızca standart LaTeX ile yeniden yaz.")
        log_err(message)
        return CompileAttempt(label, content, None, [message], elapsed=time.time() - started)

    sandboxed = latex_security.sandbox_available()
    if not sandboxed:
        warn_no_sandbox(engine)
    else:
        latex_security.ensure_warm_cache(engine, LATEX_CACHE_DIR)
    latex_security.seed_cache(work_dir, LATEX_CACHE_DIR)
    env = latex_security.compile_env(work_dir)   # .env'deki anahtarlar derleyiciye geçmez

    for run in (1, 2):
        cmd = latex_security.compile_command(engine, tex_file, work_dir, sandboxed)
        run_start = time.time()
        try:
            proc = subprocess.run(cmd, capture_output=True, text=True, errors="replace",
                                  timeout=LATEX_TIMEOUT, cwd=str(work_dir), env=env)
        except subprocess.TimeoutExpired:
            log_err(f"{engine} zaman aşımı ({LATEX_TIMEOUT}s) — sonsuz döngü veya çok ağır bir çizim olabilir")
            return CompileAttempt(label, content, None, [f"{engine} zaman aşımı ({LATEX_TIMEOUT}s)"],
                                  elapsed=time.time() - started)
        except OSError as os_error:
            log_err(f"{engine} çalıştırılamadı: {os_error}", "sudo apt-get install texlive-full")
            return CompileAttempt(label, content, None, [str(os_error)], elapsed=time.time() - started)
        output = proc.stdout
        log_info(f"  {engine} geçiş {run}/2: çıkış kodu {proc.returncode} ({time.time() - run_start:.1f}s)")
        if not pdf_file.exists():
            break   # ölümcül hata: ikinci geçiş aynı sonucu verir

    log_text = log_file.read_text(encoding="utf-8", errors="replace") if log_file.exists() else output
    pages = re.search(r"Output written on .*?\((\d+) pages?", log_text)
    pdf_ok = pdf_file.exists() and pdf_file.stat().st_size > 0
    return CompileAttempt(
        label=label,
        content=content,
        pdf=pdf_file if pdf_ok else None,
        errors=parse_latex_errors(log_text, content),
        warnings=len(re.findall(r"(?:LaTeX|Package [\w-]+|Class [\w-]+) Warning:", log_text)),
        overfull=len(re.findall(r"^Overfull \\[hv]box", log_text, re.MULTILINE)),
        pages=int(pages.group(1)) if pages else None,
        elapsed=time.time() - started,
        log_text=log_text,
    )


def log_attempt(attempt: CompileAttempt):
    stats = f"{attempt.warnings} uyarı, {attempt.overfull} taşan kutu, {fmt_duration(attempt.elapsed)}"
    if attempt.clean:
        log_ok(f"Derleme hatasız: {attempt.pages or '?'} sayfa, {fmt_size(attempt.pdf.stat().st_size)} ({stats})")
    elif attempt.pdf:
        log_warn(f"PDF üretildi ama {len(attempt.errors)} hata var: {attempt.pages or '?'} sayfa ({stats})")
    else:
        log_err(f"PDF üretilemedi: {len(attempt.errors)} hata ({stats})")
    for error in attempt.errors[:6]:
        log_warn(f"    {error}")
    if len(attempt.errors) > 6:
        log_info(f"    ... ve {len(attempt.errors) - 6} hata daha")
    if "There were undefined references" in attempt.log_text:
        log_warn("Tanımsız referanslar var (\\ref/\\label eşleşmiyor olabilir)")


def save_latex_log(output_name, log_text):
    if not log_text:
        return
    LATEX_LOG_DIR.mkdir(parents=True, exist_ok=True)
    path = LATEX_LOG_DIR / f"{output_name}.log"
    path.write_text(log_text, encoding="utf-8")
    log_info(f"LaTeX derleme logu kaydedildi: {path}")


def build_pdf(latex, out_dir, output_name, job) -> BuildResult:
    """LaTeX → PDF. Adımlar:
      1) Güvenli ön düzeltmeler
      2) Derleme (hatasızsa biter)
      3) Hata varsa ek otomatik düzeltmeler → tekrar derleme
      4) Hâlâ hata varsa derleyici hatalarıyla AI onarımı → tekrar derleme
      5) Hiçbiri hatasız değilse hatalara rağmen üretilen en iyi PDF kullanılır"""
    engine = get_latex_engine()
    pdf_target = out_dir / f"{output_name}.pdf"
    tex_target = out_dir / f"{output_name}.tex"
    log_info(f"LaTeX motoru: {engine} | Hedef: {pdf_target}")

    content, fixes = apply_preflight_fixes(latex)
    log_fixes("Ön düzeltmeler", fixes)
    if engine in ("lualatex", "xelatex"):
        log_info(f"{engine} uyarlaması: inputenc/fontenc kaldırılır, fontspec eklenir")

    attempts = []

    def attempt(label, text):
        number = len(attempts) + 1
        log_info(f"Derleme denemesi #{number}: {label}")
        result = run_latex(label, adapt_for_engine(text, engine), job.work_dir / f"derleme{number}", engine)
        attempts.append(result)
        log_attempt(result)
        return result

    current = attempt("ilk derleme", content)

    if not current.clean:
        fixed, extra = apply_reactive_fixes(content)
        if extra:
            log_fixes("Ek otomatik düzeltmeler", extra)
            content = fixed
            current = attempt("otomatik düzeltme sonrası", content)
        else:
            log_info("Uygulanabilecek ek otomatik düzeltme yok")

    if not current.clean and current.errors:
        if AI_REPAIR_ENABLED:
            repaired = ai_repair_latex(current.content, current.errors, engine, job)
            if repaired:
                repaired, fixes = apply_preflight_fixes(repaired)
                log_fixes("AI onarımı sonrası ön düzeltmeler", fixes)
                current = attempt("AI onarımı sonrası", repaired)
        else:
            log_info("AI onarımı kapalı (--no-repair)")

    best = next((a for a in attempts if a.clean), None)
    if best is None:
        with_pdf = [a for a in attempts if a.pdf]
        best = min(with_pdf, key=lambda a: len(a.errors)) if with_pdf else None

    if best is None:
        write_text_atomic(tex_target, attempts[-1].content)
        save_latex_log(output_name, attempts[-1].log_text)
        log_err(f"PDF oluşturulamadı ({len(attempts)} deneme)", f"Manuel derleme: {tex_target}")
        return BuildResult(False, False, None, tex_target, None, list(attempts[-1].errors))

    # Önce PDF, sonra .tex yazılır (examiner.py .tex'i gördüğünde PDF hazır olsun)
    copy_file_atomic(best.pdf, pdf_target)
    write_text_atomic(tex_target, best.content)
    log_ok(f"PDF oluşturuldu: {pdf_target} ({best.pages or '?'} sayfa, {fmt_size(pdf_target.stat().st_size)})")
    log_info(f"LaTeX kaydedildi: {tex_target}")
    if not best.clean:
        log_warn(f"PDF, '{best.label}' denemesinden {len(best.errors)} hatayla birlikte üretildi — içeriği kontrol edin")
        save_latex_log(output_name, best.log_text)
    return BuildResult(True, best.clean, pdf_target, tex_target, best.pages, list(best.errors))


# ═══════════════════════════════════════════════
# PDF → GÖRÜNTÜ
# ═══════════════════════════════════════════════

def pdf_to_images(pdf_path: Path) -> list:
    log_info(f"PDF dönüştürülüyor: {pdf_path.name} (DPI={PDF_DPI})")
    try:
        info = pdfinfo_from_path(str(pdf_path))
        log_info(f"PDF bilgisi: {info.get('Pages', '?')} sayfa | Sayfa boyutu: {info.get('Page size', '?')} | "
                 f"Oluşturan: {info.get('Creator') or info.get('Producer') or '?'}")
    except Exception as info_error:
        log_warn(f"PDF bilgisi okunamadı: {info_error}")

    t0 = time.time()
    try:
        images = convert_from_path(str(pdf_path), dpi=PDF_DPI, fmt='png')
    except Exception as e:
        log_err(f"PDF dönüştürme hatası: {e}", "Dosya bozuk olabilir veya poppler eksik")
        return []
    log_ok(f"{len(images)} sayfa dönüştürüldü ({time.time() - t0:.1f}s)")
    if len(images) > 30:
        log_warn(f"Çok sayfalı PDF ({len(images)} sayfa): istek çok büyük olabilir")
    return images


def image_to_base64(image: Image.Image) -> str:
    buf = BytesIO()
    image.save(buf, format="PNG", optimize=True)
    return base64.b64encode(buf.getvalue()).decode("utf-8")


# ═══════════════════════════════════════════════
# NOT ÜRETİMİ
# ═══════════════════════════════════════════════

def generate_notes(images: list, filename: str, job: Job) -> str:
    total = len(images)
    content = [{"type": "text", "text": f"Bu görüntüler '{filename}' PDF'inin {total} sayfasıdır. Tüm sayfaları analiz edip tek bir LaTeX belgesi oluştur."}]

    total_base64_bytes = 0
    for i, img in enumerate(images):
        t0 = time.time()
        encoded_data = image_to_base64(img)
        total_base64_bytes += len(encoded_data)
        log_info(f"  Sayfa {i + 1}/{total} kodlandı ({img.size[0]}x{img.size[1]} px, "
                 f"{fmt_size(len(encoded_data))}, {time.time() - t0:.1f}s)")
        content.append({
            "type": "image_url",
            "image_url": {"url": f"data:image/png;base64,{encoded_data}"}
        })

    log_info(f"Toplam base64 veri boyutu: {fmt_size(total_base64_bytes)}")
    if total_base64_bytes > LARGE_REQUEST_BYTES:
        # Güvenlik R-16: yalnızca uyarmak yetmez; bu boyutta istek ya reddedilir ya da boşuna ücretlenir.
        log_err(f"İstek çok büyük ({fmt_size(total_base64_bytes)}, sınır {fmt_size(LARGE_REQUEST_BYTES)}); gönderilmedi",
                fix="PDF'i daha az sayfalı parçalara bölüp tekrar dene")
        return ""
    log_info(f"System prompt uzunluğu: {len(SYSTEM_PROMPT)} karakter")

    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {"role": "user", "content": content},
    ]
    result = call_openrouter("Not üretimi", MODEL, messages, job.usage,
                             max_tokens=MAX_TOKENS, temperature=TEMPERATURE, reasoning=REASONING_EFFORT)
    if not result:
        return ""
    (job.work_dir / "api_yaniti.txt").write_text(result.text, encoding="utf-8")
    return result.text


# ═══════════════════════════════════════════════
# PDF İŞLEME
# ═══════════════════════════════════════════════

@dataclass
class NoteOutcome:
    """process_pdf'in sonucu (sync.py siteye bunu bildirir)."""
    build: BuildResult | None
    usage: UsageTotals
    elapsed: float
    source_pages: int | None = None
    errors: list = field(default_factory=list)    # tutulan PDF'teki (veya son denemedeki) LaTeX hataları
    log_path: Path | None = None                  # hatalı derlemenin logu (logs/latex/...)


def process_pdf(pdf_path: Path, out_dir: Path | None = None, manage_source: bool = True) -> NoteOutcome | None:
    """Tek bir PDF'yi işler: dönüştür → API → doğrula → derle → kaynak PDF'yi sil/sakla.
    out_dir: çıktı klasörü (boşsa output/). manage_source=False ise kaynak PDF'ye dokunulmaz
    (silinmez, failed/ klasörüne taşınmaz): dosyanın sahibi çağıran taraftır (sync.py)."""
    log_header(f"📄 İşleniyor: {pdf_path.name}")
    try:
        log_info(f"Dosya: {pdf_path} ({fmt_size(pdf_path.stat().st_size)})")
    except FileNotFoundError:
        log_warn("Dosya artık yok, atlanıyor")
        return None

    job = new_job(pdf_path.stem)
    outcome = NoteOutcome(None, job.usage, 0.0)
    try:
        _process_pdf(pdf_path, job, outcome, out_dir or OUTPUT_FOLDER, manage_source)
    except Exception as unexpected_error:
        # İzleme modunun çökmemesi için beklenmeyen hatalar yakalanır, ayrıntısı log dosyasına yazılır
        log_err(f"Beklenmeyen hata: {type(unexpected_error).__name__}: {unexpected_error}")
        file_logger.exception("Beklenmeyen hata ayrıntısı")
    finally:
        outcome.elapsed = time.time() - job.started
        finish_job(job, bool(outcome.build and outcome.build.success))
    print()
    return outcome


def _process_pdf(pdf_path: Path, job: Job, outcome: NoteOutcome, out_dir: Path, manage_source: bool):
    total_steps = 4 if VALIDATE_BEFORE_COMPILE else 3

    # PDF → görüntüler
    log_step(1, total_steps, "PDF görüntüye dönüştürülüyor...")
    images = pdf_to_images(pdf_path)
    if not images:
        log_err("Görüntü dönüştürme başarısız (kaynak PDF yerinde bırakıldı)")
        return
    outcome.source_pages = len(images)

    # API'ye gönder
    log_step(2, total_steps, "API'ye gönderiliyor (LaTeX not üretimi)...")
    raw_response = generate_notes(images, pdf_path.name, job)
    if not raw_response:
        log_err("API'den yanıt alınamadı (kaynak PDF yerinde bırakıldı, sonraki çalıştırmada tekrar denenecek)")
        return

    latex_content = clean_latex(raw_response)
    if "\\documentclass" not in latex_content:
        log_err("Yanıtta geçerli bir LaTeX belgesi yok",
                f"Ham yanıt: {job.work_dir / 'api_yaniti.txt'}")
        if manage_source:
            move_to_failed(pdf_path)
        return
    log_info(f"LaTeX belgesi: {len(latex_content)} karakter, {len(latex_content.splitlines())} satır")

    # İkinci AI kontrolü (varsayılan olarak kapalı; derleme hata verirse AI onarımı devreye girer)
    if VALIDATE_BEFORE_COMPILE:
        log_step(3, total_steps, "LaTeX doğrulanıyor (ikinci AI kontrolü)...")
        latex_content = validate_latex(latex_content, pdf_path.name, job)

    # LaTeX derle
    log_step(total_steps, total_steps, "PDF derleniyor...")
    out_dir.mkdir(parents=True, exist_ok=True)
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    output_name = f"{pdf_path.stem}_{timestamp}"
    build = build_pdf(latex_content, out_dir, output_name, job)
    outcome.build = build
    outcome.errors = list(build.errors)
    latex_log = LATEX_LOG_DIR / f"{output_name}.log"
    outcome.log_path = latex_log if latex_log.exists() else None

    elapsed = time.time() - job.started
    if build.success:
        status = "hatasız" if build.clean else "hatalarla"
        log_ok(f"✨ Tamamlandı ({status}): {output_name} ({fmt_duration(elapsed)})")
        if manage_source:
            force_delete(pdf_path)
    else:
        log_warn(f"PDF derlenemedi ({fmt_duration(elapsed)})")
        if manage_source:
            move_to_failed(pdf_path)


def list_pdfs(folder: Path) -> list:
    return sorted(p for p in folder.iterdir()
                  if p.is_file() and p.suffix.lower() == ".pdf" and not p.name.startswith("."))


def process_existing():
    """watch_folder'daki mevcut PDF'leri işler."""
    pdfs = list_pdfs(WATCH_FOLDER)
    if pdfs:
        log_sub(f"Mevcut Dosyalar: {len(pdfs)} adet")
        for i, p in enumerate(pdfs):
            log_info(f"  {i + 1}. {p.name} ({fmt_size(p.stat().st_size)})")
        for i, p in enumerate(pdfs):
            if p.exists():
                log_info(f"Kuyruk: {i + 1}/{len(pdfs)}")
                process_pdf(p)
    else:
        log_info("Mevcut PDF yok.")


# ═══════════════════════════════════════════════
# DOSYA İZLEME
# ═══════════════════════════════════════════════

class PDFHandler(FileSystemEventHandler):
    def __init__(self):
        super().__init__()
        self._busy = set()
        self._lock = threading.Lock()

    def on_created(self, event):
        self._handle(Path(event.src_path))

    def on_moved(self, event):
        self._handle(Path(event.dest_path))

    def _handle(self, path: Path):
        if path.is_dir() or path.suffix.lower() != '.pdf' or path.name.startswith("."):
            return
        if path.parent != WATCH_FOLDER:
            return

        with self._lock:
            if str(path) in self._busy:
                return
            self._busy.add(str(path))

        try:
            log_info(f"🆕 Yeni PDF: {path.name}")
            self._wait_ready(path)
            if path.exists():
                process_pdf(path)
                print_waiting()
        finally:
            with self._lock:
                self._busy.discard(str(path))

    def _wait_ready(self, path: Path):
        """Dosyanın tamamen yazılmasını bekler."""
        log_info("Dosya yazılması bekleniyor...")
        t0 = time.time()
        prev = -1
        stable = 0
        for _ in range(60):
            try:
                sz = path.stat().st_size
                if sz == prev and sz > 0:
                    stable += 1
                    if stable >= 4:
                        log_info(f"Dosya hazır: {fmt_size(sz)} ({time.time() - t0:.1f}s beklendi)")
                        return
                else:
                    stable = 0
                prev = sz
            except FileNotFoundError:
                log_warn("Dosya beklenirken kayboldu")
                return
            time.sleep(0.5)
        log_warn("Dosya boyutu 30 saniyede sabitlenmedi, yine de işleniyor")


def print_waiting():
    print(f"\n  {C.CN}{'─' * 50}{C.E}")
    print(f"  {C.CN}👁️  İzleme modu — Yeni PDF bekleniyor...{C.E}")
    print(f"  {C.D}  Klasör: {WATCH_FOLDER}{C.E}")
    print(f"  {C.D}  Çıkmak için Ctrl+C{C.E}")
    print(f"  {C.CN}{'─' * 50}{C.E}\n", flush=True)
    file_logger.info("İzleme modu — yeni PDF bekleniyor")


# ═══════════════════════════════════════════════
# ANA PROGRAM
# ═══════════════════════════════════════════════

def main():
    global VALIDATE_BEFORE_COMPILE, AI_REPAIR_ENABLED

    parser = argparse.ArgumentParser(description="PDF Ders Notu Otomasyon")
    parser.add_argument("--once", action="store_true", help="Mevcut dosyaları işle ve çık")
    parser.add_argument("--validate", action="store_true",
                        help="İkinci AI kontrolünü aç (her belge derlemeden önce ayrıca kontrol edilir)")
    parser.add_argument("--no-repair", action="store_true",
                        help="Derleme hatasında AI onarımını kapat")
    args = parser.parse_args()
    VALIDATE_BEFORE_COMPILE = args.validate
    AI_REPAIR_ENABLED = not args.no_repair

    ensure_dirs()
    setup_file_logging()

    banner = """
    ╔══════════════════════════════════════════════════════╗
    ║   📚  PDF Ders Notu Otomasyon Sistemi               ║
    ║   PDF → Görüntü → AI → LaTeX → Doğrulama → PDF      ║
    ╚══════════════════════════════════════════════════════╝
    """
    print(f"{C.BO}{C.H}{banner}{C.E}")

    log_sub("Sistem Başlatılıyor")
    file_logger.info("=" * 70)
    log_info(f"Başlatıldı: {datetime.now():%Y-%m-%d %H:%M:%S} | Mod: {'tek seferlik' if args.once else 'izleme'}")
    log_config()
    check_deps()
    log_ok("Kontroller başarılı!")

    process_existing()

    if args.once:
        log_ok("Tek seferlik işlem tamamlandı.")
        sys.exit(0)

    # İzleme modu
    log_sub("Dosya İzleme Başlatılıyor")
    if Observer is None:
        log_err("İzleme modu için watchdog gerekli", "pip install watchdog  (ya da: python main.py --once)")
        sys.exit(1)
    handler = PDFHandler()
    observer = Observer()
    observer.schedule(handler, str(WATCH_FOLDER), recursive=False)

    shutdown_called = threading.Event()

    def shutdown(sig, frame):
        if shutdown_called.is_set():
            return
        shutdown_called.set()
        print(f"\n  {C.W}⏹️  Kapatılıyor...{C.E}")
        file_logger.info("Kapatılıyor (sinyal alındı)")
        observer.stop()
        observer.join(timeout=10)
        if observer.is_alive():
            log_warn("Devam eden işlem yarıda kesildi (geçici dosyalar temp/ klasöründe kalabilir)")
        log_ok("Güle güle! 👋")
        sys.exit(0)

    signal.signal(signal.SIGINT, shutdown)
    signal.signal(signal.SIGTERM, shutdown)

    observer.start()
    print_waiting()

    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        shutdown(None, None)


if __name__ == "__main__":
    main()
