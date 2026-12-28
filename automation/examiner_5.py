#!/usr/bin/env python3
"""
Sınav Oluşturucu
=================
- Arayüzden seçilen bir veya birden fazla kaynak dosyadan (.pdf, .tex, .txt, .md) sınav + cevap anahtarı hazırlatır
- PDF kaynaklarda sayfa aralığı verilebilir (örn. "51-80, 95"); metin pdftotext ile çıkarılır
- Her istek için sistem promptuna ek olarak özel mesaj (ek talimat) yazılabilir
- Sistem promptu arayüzden elle veya "AI ile değiştir" ile (istenen değişiklik tarif edilerek) düzenlenebilir;
  özel prompt system_prompt.txt dosyasına kaydedilir
- İkinci AI kontrolü (derleme öncesi doğrulama) varsayılan olarak kapalı; arayüzden açılır
- Sınavı PDF olarak derler (ön düzeltmeler → derleme → AI onarımı → gerekirse hatalı ama kullanılabilir PDF)
- Sınavı seçilen çıktı klasörüne (boşsa ilk kaynağın yanındaki Sınavlar/ klasörüne) .pdf + .tex olarak kaydeder
- Kaynak dosyaları SİLMEZ
- Tüm loglar arayüzdeki log paneline, terminale ve logs/examiner.log dosyasına yazılır
- sync.py bu dosyayı arayüzsüz bir motor olarak da kullanır: siteden (Rondelet → Not otomasyonu)
  istenen sınavları create_exam() ile, "AI ile değiştir" önerilerini revise_system_prompt() ile
  hazırlar. Bunun için PyQt6 gerekmez; yalnızca masaüstü arayüzü onu ister.

Kullanım:
  python examiner_5.py

Ortam değişkenleri (.env):
  OPENROUTER_API_KEY   Zorunlu
  EXAM_MODEL           Sınav üretim modeli (varsayılan: anthropic/claude-opus-5.5)
  VALIDATOR_MODEL      Doğrulama/onarım modeli (varsayılan: xiaomi/mimo-v2.6-pro)
"""

from __future__ import annotations   # arayüz tipleri (PyQt6) yalnızca arayüz açılınca gerekir

import os
import re
import sys
import json
import time
import shutil
import signal
import difflib
import logging
import platform
import tempfile
import threading
import subprocess
from pathlib import Path
from datetime import datetime
from collections import Counter
from functools import lru_cache
from dataclasses import dataclass, field
from logging.handlers import RotatingFileHandler

import latex_security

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

# PyQt6 yalnızca masaüstü arayüzü için gerekir. Yoksa motor (create_exam, revise_system_prompt) yine
# kullanılabilir — sync.py sunucuda böyle çalışır; arayüz main() içinde aynı mesajla kapanır.
try:
    from PyQt6.QtCore import Qt, QObject, QSettings, QTimer, QUrl, pyqtSignal
    from PyQt6.QtGui import (
        QColor, QDesktopServices, QFont, QFontDatabase, QKeySequence, QPalette, QShortcut, QTextCharFormat, QTextCursor,
    )
    from PyQt6.QtWidgets import (
        QAbstractItemView, QApplication, QCheckBox, QDialog, QDialogButtonBox, QFileDialog, QGroupBox,
        QHBoxLayout, QHeaderView, QLabel, QLineEdit, QMainWindow, QMessageBox, QPlainTextEdit, QProgressBar,
        QPushButton, QSplitter, QTableWidget, QTableWidgetItem, QTabWidget, QVBoxLayout, QWidget,
    )
    QT_AVAILABLE = True
except ImportError:
    QT_AVAILABLE = False
    QObject = QDialog = QMainWindow = object   # arayüz sınıfları tanımlanabilsin; kullanılmazlar

    def pyqtSignal(*_types):
        return None


# ═══════════════════════════════════════════════
# YAPILANDIRMA
# ═══════════════════════════════════════════════

BASE_DIR = Path(__file__).resolve().parent
TEMP_FOLDER = BASE_DIR / "temp"
LATEX_CACHE_DIR = TEMP_FOLDER / "texmf-onbellek"   # lualatex yazı tipi önbelleği (her iş kopyasını alır)
LOG_DIR = BASE_DIR / "logs"
LOG_FILE = LOG_DIR / "examiner.log"
LATEX_LOG_DIR = LOG_DIR / "latex"
SYSTEM_PROMPT_FILE = BASE_DIR / "system_prompt.txt"   # arayüzden kaydedilen özel sistem promptu
SETTINGS_FILE = BASE_DIR / "examiner_gui.ini"          # arayüz ayarları (son klasör, seçenekler, kaynaklar)
EXAM_SUBFOLDER = "Sınavlar"                            # çıktı klasörü boşsa: <ilk kaynağın klasörü>/Sınavlar

load_dotenv(BASE_DIR / ".env")
OPENROUTER_API_KEY = os.getenv("OPENROUTER_API_KEY")
OPENROUTER_API_URL = os.getenv("OPENROUTER_API_URL", "https://openrouter.ai/api/v1/chat/completions")
MODEL = os.getenv("EXAM_MODEL", "anthropic/claude-opus-5.5")
DEFAULT_MODEL = MODEL                # .env'deki model; sitede model seçilmeyen işler bununla yazılır
REASONING_EFFORT = None             # Sitede seçilen düşünme seviyesi (none…max); None: modelin kendi seviyesi
VALIDATOR_MODEL = os.getenv("VALIDATOR_MODEL", "xiaomi/mimo-v2.6-pro")
APP_TITLE = "Exam Generator"

MAX_TOKENS = 32000
TEMPERATURE = 0.3
MAX_NOTES_CHARS = 80000              # tüm kaynakların toplam sınırı (aşılırsa her kaynak orantılı kısaltılır)
LARGE_PDF_PAGES = 60                 # bundan uzun PDF'lerde sayfa aralığı verilmesi önerilir
PDFTOTEXT_TIMEOUT = 120
PROMPT_EDIT_TEMPERATURE = 0.2
API_TIMEOUT = 600                    # saniye
API_MAX_RETRIES = 3
VALIDATOR_TEMPERATURE = 0.1
VALIDATOR_TIMEOUT = 600
VALIDATOR_MAX_RETRIES = 2
VALIDATOR_MIN_LENGTH_RATIO = 0.8     # doğrulayıcı çıktısı orijinalin %80'inden kısaysa reddedilir
LATEX_TIMEOUT = 180                  # her derleme geçişi için saniye
TEMP_PREFIX = "examiner_"
TIMEOUT_HINT = "Daha kısa not deneyin"

VALIDATE_BEFORE_COMPILE = False      # İkinci AI kontrolü: her belge derlemeden önce kontrol edilir (arayüzden açılır)
AI_REPAIR_ENABLED = True             # Derleme hata verirse hatalar ikinci modele gönderilip onarılır (arayüzden kapanır)

# Soru sayısı, zorluk dağılımı ve puanlar yalnızca sistem promptunda tanımlıdır;
# böylece prompt arayüzden değiştirildiğinde kullanıcı mesajıyla çelişmez.
EXAM_SYSTEM_PROMPT =r"""Act as an expert University Professor, Assessment Designer, and LaTeX Typesetter. Your objective is to generate a professional, university-level midterm or final exam based on the specific topic(s) provided by the user. The output must be a flawlessly structured, purely compilable LaTeX document.

CRITICAL DIRECTIVE - STRICT ORIGINALITY:
Generate completely new, original questions. Do NOT copy standard, widely known textbook problems. You must invent novel scenarios, conceptual setups, and algebraic variations that test deep understanding rather than rote memorization.

SOURCE MATERIAL (PDF-EXTRACTED TEXT):
The source material in the user message may be plain text extracted from PDF files rather than LaTeX source. Such text is often imperfect: equations can be garbled or flattened (fractions, subscripts, superscripts, Greek letters, integral limits, and summation bounds may be lost or scattered across lines), table and column order may be broken, and page headers, footers, and page numbers may be mixed into the text.
- Reconstruct the intended equations, symbols, and meaning from the surrounding context and the standard notation of the subject before designing questions.
- Never copy garbled or ambiguous fragments into the exam or the solutions; write every equation in correct, standard LaTeX notation. Do not mention extraction problems anywhere in the output.
- If a passage cannot be reconstructed with confidence, do not build a question on it; rely on the material that is clearly understood.

Follow these absolute, non-negotiable directives:

1. PURE LATEX OUTPUT (NO MARKDOWN):
Your output must be a single, fully compilable LaTeX document. Do not use Markdown (no ```, **, ##). Start immediately with \documentclass[12pt,a4paper]{article} and end exactly with \end{document}. Do not include conversational text before or after the code.

2. COMPILATION SAFETY & ERROR PREVENTION (CRITICAL):
To prevent "Misplaced \noalign", "enumitem Error", and other fatal compilation errors, you MUST strictly adhere to these formatting rules:
- Enumitem Syntax: When creating sub-parts using the `enumerate` environment, strictly use the format \begin{enumerate}[label=(\alph*)] or \begin{enumerate}[label=\alph*)]. NEVER use \begin{enumerate}[(a)] without the label parameter.
- Tabular Environments: Whenever using a `tabular` or `array` environment (especially for the header block), every single row MUST end with a double backslash (\\) before any \hline or \midrule command. Never place an \hline directly after text without a line break.
- Math Align Environments: In `align`, `align*`, or `cases` environments, do NOT put a double backslash (\\) on the very last line before the \end{...} command.
- TikZ Syntax: Ensure every TikZ command ends with a semicolon (;).
- Figure Captions: NEVER place \caption{...} or \label{...} inside the \begin{tikzpicture} ... \end{tikzpicture} environment.

3. DOCUMENT PREAMBLE & EXAM FORMATTING:
- Packages: amsmath, amssymb, amsthm, geometry, tikz, pgfplots, fancyhdr. Load enumitem strictly as: \usepackage[shortlabels]{enumitem}.
- Settings: \geometry{margin=2cm}, \pgfplotsset{compat=1.18}.
- Header/Footer: Use `fancyhdr`. Clear all default headers using \fancyhf{}. Set the header to only show the Course Name on the left and Page Number on the right. DO NOT put student name, ID, or time in the header.
- First Page Information Block: Create a clean, centered `tabular` block at the very beginning of the document body (NOT in the header) containing: Course Name, Exam Title, Date, Total Time, and blank lines for "Student Name:" and "Student ID:". Remember the compilation safety rules for this table.
- Instructions: Add a brief standard instructions block below the information block.

4. EXAM STRUCTURE & QUESTION DESIGN:
- Exact Question Count & Distribution: Generate exactly 5 questions. Distribution: 3 Medium, 2 Hard. Order them sequentially.
- Difficulty & Point Labeling: Next to each question number, explicitly state its point value and difficulty. Example: \textbf{Q1 [20 pts] (Difficulty: Medium)}. Total must be 100 points.
- Multi-Part Questions: Structure logical sub-parts using the `enumerate` environment. Ask students to derive symbolic/parametric expressions rather than purely numeric ones.
- Vertical Spacing: You MUST insert significant vertical space after EVERY question to allow students to write their answers. Use \vspace{5cm} or \vfill depending on the expected length of the derivation. 
- Page Breaks: Use \newpage strategically so questions and their answer spaces are not awkwardly split across pages. Limit to 2 or 3 questions per page.
- THE ULTIMATE TRAP QUESTION: Question 5 (Hard) MUST be the absolute hardest, most "trap-filled" question on the exam. It should specifically target the most common student misconceptions, contain highly confusing elements, and require deep, rigorous conceptual mastery to avoid common pitfalls.

5. DIAGRAMS WITH TIKZ:
If a question requires a visual setup, you MUST include the corresponding TikZ or pgfplots code. Wrap every `tikzpicture` environment strictly within a \begin{center} ... \end{center} block to ensure proper alignment.

6. DIFFICULTY DEFINITIONS:
- Medium (Q1-Q3): Standard multi-part derivations, combinations of two concepts, moderate algebraic manipulation.
- Hard (Q4-Q5): Tricky edge cases, complex algebra, non-standard geometries, combining multiple advanced concepts.

7. SOLUTIONS SECTION (ANSWER KEY):
- At the end of the exam, insert a \newpage and create a bold, large, centered heading: "SOLUTIONS / ANSWER KEY".
- Ensure the student information block (Name, ID) DOES NOT appear in this section.
- Provide step-by-step, mathematically rigorous solutions utilizing block LaTeX math ($$...$$ or \begin{align*}). 
- Explain the "trap" conceptually in the solution for Question 5.
- Box the final answer using \boxed{}.
- Prevent page breaks inside equations.

8. STRICTLY ENGLISH & ACADEMIC TONE:
Write the entire exam in formal academic English.
"""

# EKLENDİ: diğer sınav scriptlerindeki derleme güvenliği kuralları ve son kontrol listesi
EXAM_SYSTEM_PROMPT += r"""
9. ADDITIONAL COMPILATION SAFETY RULES (MATH, PHYSICS, CALCULUS):
- Strict Math Mode & Special Characters: Every variable, equation, subscript (_), superscript (^), and inequality (<, >) MUST be in math mode ($...$ or \[...\]). Escape literal text characters: \%, \#, \&, \_.
- No Blank Lines in Math Environments: NEVER leave a blank empty line inside \[ ... \], \begin{align*} ... \end{align*}, \begin{pmatrix} ... \end{pmatrix}, or \begin{cases} ... \end{cases}. This causes the "Paragraph ended before..." fatal error.
- Linear Algebra & Matrices: Ensure the exact number of ampersands (&) matches the columns in any array, bmatrix, or pmatrix. Do not exceed 10 columns in a matrix unless you add \setcounter{MaxMatrixCols}{20} in the preamble. If you use advanced matrix environments like bsmallmatrix, load the mathtools package.
- Physics & Calculus Notation: For degree symbols, strictly use ^\circ (e.g., 45^\circ). Do not use undefined \degree macros. For unit vectors, use \hat{i}, \hat{j}, \hat{k} or \mathbf{i}. Do not invent macros. Write physical units inside math mode using \mathrm (e.g., \mathrm{m/s^2}).
- TikZ & Diagram Failsafe: Use ONLY raw, hardcoded numeric values for coordinates, e.g., (0,0), (3,4), or (30:2). NEVER put words or calculations inside coordinate brackets. NEVER use \pgfmathsetmacro, \pgfmathparse, or the TikZ calc library. Place labels strictly inside node contents: \node[above] at (2,2) {Label};
- Mandatory Units: ALWAYS include valid LaTeX units in spacing commands (e.g., \vspace{5cm}, \\[10pt]). Never write \vspace{5}.
- Optional Titles: If a bracketed optional argument contains math with square brackets (e.g., an interval), wrap the whole argument in braces: \item[{$[0,1]$}].

10. FINAL SELF-CHECK BEFORE OUTPUT:
- Does the output begin with \documentclass and end with \end{document}?
- Are there exactly 5 questions (3 Medium, 2 Hard), and do the point values sum to exactly 100?
- Is Question 5 the hardest trap question, and does its solution explain the trap?
- Are there any blank lines inside align*, cases, pmatrix, bmatrix, or display math? (Remove them.)
- Are all underscores, superscripts, and inequalities safely inside math mode?
- Are there any words or calculations inside TikZ coordinates? (Replace them with hardcoded numbers.)
- Are there any \caption or \label commands inside a tikzpicture? (Move them outside.)
- Is every equation taken from the source material written in correct LaTeX notation, with no garbled fragments from PDF extraction?
- Does every \begin{...} have a matching \end{...}?
"""

# İkinci AI kontrolü promptu (orijinal) + doğrulayıcının belgeyi kısaltmasını önleyen ek kurallar
VALIDATOR_SYSTEM_PROMPT = (
    r"""You are an expert LaTeX proofreader.
Check the following LaTeX code for syntax errors, unclosed environments, missing math delimiters, and structural mistakes.
Return ONLY the corrected LaTeX code.
Do not add markdown code blocks, explanations, comments, or notes.
If the code is already correct, output it exactly as-is.
Be careful about that LaTeX code is produced by AI with the exam generation prompt, you have to apply the rules in this prompt also.

Prompt:
Act as an expert University Professor, Assessment Designer, and LaTeX Typesetter. Your objective is to generate a professional, university-level midterm or final exam.

CRITICAL COMPILATION SAFETY RULES:
- Enumitem Syntax: When creating sub-parts using the enumerate environment, strictly use the format \begin{enumerate}[label=(\alph*)] or \begin{enumerate}[label=\alph*)]. NEVER use \begin{enumerate}[(a)] without the label parameter.
- Tabular Environments: Every single row MUST end with a double backslash (\\) before any \hline or \midrule command.
- Math Align Environments: In align, align*, or cases environments, do NOT put a double backslash (\\) on the very last line before the \end{...} command.
- TikZ Syntax: Ensure every TikZ command ends with a semicolon (;).
- Figure Captions: NEVER place \caption{...} or \label{...} inside the \begin{tikzpicture} ... \end{tikzpicture} environment.
- No Blank Lines in Math Environments: NEVER leave a blank empty line inside \[ ... \], \begin{align} ... \end{align}, \begin{pmatrix} ... \end{pmatrix}, or \begin{cases} ... \end{cases}.
- Every \begin{...} must have a matching \end{...}.
- All underscores and superscripts must be inside math mode.
"""
    # EKLENDİ
    + r"""
ADDITIONAL RULES FOR YOUR REPLY AS THE PROOFREADER:
- Return the COMPLETE document, from \documentclass to \end{document}. Never truncate, shorten, or summarize any part of it.
- Preserve all of the content (questions, point values, diagrams, and solutions). Change only what is necessary to fix LaTeX errors or to enforce the rules above.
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

# Arayüzdeki "AI ile değiştir" özelliği: kullanıcının tarif ettiği değişiklikleri sistem promptuna uygular
PROMPT_EDITOR_SYSTEM_PROMPT = r"""You maintain the system prompt of an AI exam generator. The generator receives lecture notes and must return a single, fully compilable LaTeX document containing a university-level exam and its answer key.

The user will give you the CURRENT SYSTEM PROMPT and describe (possibly in Turkish) what they find missing or want changed.

Rules:
- Apply exactly the requested changes. Keep every other rule, section, numbering, and wording unchanged.
- Keep the prompt internally consistent: if a change affects several places (for example the number of questions, the difficulty distribution, or point values appear in the structure rules, the difficulty definitions, and the final self-check), update all of them.
- Never remove or weaken the LaTeX compilation safety rules unless the user explicitly asks for it.
- Write the prompt in English, in the same style as the current prompt, even if the request is in Turkish.
- Return ONLY the complete revised system prompt. No explanations, no notes, no markdown code fences.
"""


# ═══════════════════════════════════════════════
# TERMİNAL VE LOG
# ═══════════════════════════════════════════════

class C:
    H = '\033[95m'; B = '\033[94m'; CN = '\033[96m'; G = '\033[92m'
    W = '\033[93m'; F = '\033[91m'; E = '\033[0m'; BO = '\033[1m'; D = '\033[2m'


ANSI_RE = re.compile(r"\033\[[0-9;]*m")
file_logger = logging.getLogger("examiner")
file_logger.addHandler(logging.NullHandler())
file_logger.propagate = False

# Log satırlarını dinleyenler (arayüzdeki log paneli). Her biri ANSI renk kodlu terminal satırını alır.
LOG_LISTENERS = []
# Yapılandırılmış kayıt dinleyenleri (sync.py → sitenin Loglar sekmesi):
# {"level": "info|ok|warn|error|fix|step|header|sub", "message": ..., "step": n, "total": N}
LOG_RECORD_LISTENERS = []


def setup_file_logging():
    """Logları ekrana ek olarak logs/examiner.log dosyasına da yazar (5 MB × 3 yedek)."""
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
    for listener in LOG_LISTENERS:
        listener(console_line)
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
    Böylece klasörü izleyen scriptler (notion_upload.py vb.) yarım dosya görmez."""
    tmp = path.with_name(f".{path.name}.tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, path)


def copy_file_atomic(src: Path, dst: Path):
    tmp = dst.with_name(f".{dst.name}.tmp")
    shutil.copy2(src, tmp)
    os.replace(tmp, dst)


def ensure_dirs():
    for folder in [TEMP_FOLDER, LOG_DIR]:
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


def has_api_key():
    return bool(OPENROUTER_API_KEY) and OPENROUTER_API_KEY != "your_api_key_here"


def dependency_problems():
    """Sınav üretimini engelleyen eksikler: [(sorun, çözüm önerisi), ...]"""
    problems = []
    if not get_latex_engine():
        problems.append(("LaTeX motoru bulunamadı (lualatex/xelatex/pdflatex)", "sudo apt-get install texlive-full"))
    if not has_api_key():
        problems.append(("API anahtarı yok", f"{BASE_DIR / '.env'} → OPENROUTER_API_KEY=sk-or-..."))
    return problems


def check_deps():
    """Gereksinimleri loglar. Sınav üretimi mümkünse True döner."""
    log_sub("Kontroller")
    engine = get_latex_engine()
    if engine:
        log_ok(f"LaTeX motoru: {engine} ({tool_version([engine, '--version'])})")
    if has_api_key():
        log_ok(f"API anahtarı bulundu (...{OPENROUTER_API_KEY[-4:]})")
    if shutil.which("pdftotext"):
        log_ok(f"PDF okuyucu: pdftotext ({tool_version(['pdftotext', '-v'])})")
    else:
        log_warn("pdftotext bulunamadı: PDF kaynaklar okunamaz (sudo pacman -S poppler)")
    problems = dependency_problems()
    for problem, fix in problems:
        log_err(problem, fix)
    return not problems


def log_config():
    log_info(f"Log dosyası:     {LOG_FILE}")
    log_info(f"Model:           {MODEL} (max_tokens={MAX_TOKENS}, temperature={TEMPERATURE})")
    log_info(f"Doğrulama model: {VALIDATOR_MODEL} (ikinci AI kontrolü ve derleme hatası onarımı)")
    log_info(f"Sistem promptu:  {'özel (' + SYSTEM_PROMPT_FILE.name + ')' if SYSTEM_PROMPT_FILE.exists() else 'varsayılan'}")
    log_info(f"Python:          {platform.python_version()} | PID: {os.getpid()}")


def log_options():
    if VALIDATE_BEFORE_COMPILE:
        log_info(f"AI kontrolü:     AÇIK — belge derlemeden önce {VALIDATOR_MODEL} ile ayrıca kontrol edilir")
    else:
        log_info("AI kontrolü:     kapalı (ikinci AI kontrolü)")
    if AI_REPAIR_ENABLED:
        log_info(f"AI onarımı:      {VALIDATOR_MODEL} (sadece derleme hata verirse)")
    else:
        log_warn("AI onarımı:      KAPALI")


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
    413: ("İstek çok büyük", TIMEOUT_HINT),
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
            log_err(f"API zaman aşımı ({timeout}s aşıldı)", TIMEOUT_HINT)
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
            log_info("AI onarımı kapalı")

    best = next((a for a in attempts if a.clean), None)
    if best is None:
        with_pdf = [a for a in attempts if a.pdf]
        best = min(with_pdf, key=lambda a: len(a.errors)) if with_pdf else None

    if best is None:
        write_text_atomic(tex_target, attempts[-1].content)
        save_latex_log(output_name, attempts[-1].log_text)
        log_err(f"PDF oluşturulamadı ({len(attempts)} deneme)", f"Manuel derleme: {tex_target}")
        return BuildResult(False, False, None, tex_target, None, list(attempts[-1].errors))

    copy_file_atomic(best.pdf, pdf_target)
    write_text_atomic(tex_target, best.content)
    log_ok(f"PDF oluşturuldu: {pdf_target} ({best.pages or '?'} sayfa, {fmt_size(pdf_target.stat().st_size)})")
    log_info(f"LaTeX kaydedildi: {tex_target}")
    if not best.clean:
        log_warn(f"PDF, '{best.label}' denemesinden {len(best.errors)} hatayla birlikte üretildi — içeriği kontrol edin")
        save_latex_log(output_name, best.log_text)
    return BuildResult(True, best.clean, pdf_target, tex_target, best.pages, list(best.errors))


# ═══════════════════════════════════════════════
# SINAV YAPISI KONTROLÜ
# ═══════════════════════════════════════════════

QUESTION_HEADING_RE = re.compile(
    r"Q(\d+)\s*\[\s*(\d+(?:\.\d+)?)\s*pts?\s*\]\s*\(\s*Difficulty:\s*([A-Za-z]+)\s*\)", re.IGNORECASE)


def exam_structure(latex):
    """Soru başlıklarından soru sayısı, puan toplamı ve zorluk dağılımı (bulunamazsa None).
    Her soru numarasının ilk geçtiği yer kullanılır (cevap anahtarındaki tekrarlar sayılmaz)."""
    questions = {}
    for number, points, difficulty in QUESTION_HEADING_RE.findall(latex):
        questions.setdefault(int(number), (float(points), difficulty.capitalize()))
    if not questions:
        return None
    return {
        "questions": len(questions),
        "totalPoints": sum(points for points, _ in questions.values()),
        "distribution": dict(Counter(difficulty for _, difficulty in questions.values())),
        "points": [{"number": n, "points": p, "difficulty": d} for n, (p, d) in sorted(questions.items())],
    }


def log_exam_structure(latex):
    """Soru başlıklarından soru sayısını, puan toplamını ve zorluk dağılımını loglar. Yapıyı döndürür."""
    structure = exam_structure(latex)
    if not structure:
        log_warn("Soru başlıkları beklenen formatta bulunamadı (Q1 [.. pts] (Difficulty: ..))")
        return None
    log_info(f"Sınav yapısı: {structure['questions']} soru | Toplam puan: {structure['totalPoints']:g} | "
             f"Dağılım: {', '.join(f'{k}={v}' for k, v in structure['distribution'].items())}")
    log_info("Puanlar: " + ", ".join(f"Q{item['number']}={item['points']:g}" for item in structure["points"]))
    return structure


# ═══════════════════════════════════════════════
# KAYNAK DOSYALAR
# ═══════════════════════════════════════════════

SOURCE_TYPES = {".pdf": "PDF", ".tex": "LaTeX", ".txt": "Metin", ".md": "Markdown"}
PAGE_RANGE_RE = re.compile(r"^(\d+)?\s*(-)?\s*(\d+)?$")


class SourceError(Exception):
    """Kaynak dosya okunamadı. fix: kullanıcıya gösterilecek çözüm önerisi."""

    def __init__(self, message, fix=None):
        super().__init__(message)
        self.fix = fix


@dataclass
class Source:
    path: Path
    pages: str = ""          # yalnızca PDF: "51-80, 95" gibi sayfa aralığı; boşsa tüm sayfalar

    @property
    def kind(self):
        return SOURCE_TYPES.get(self.path.suffix.lower(), "Metin")

    @property
    def is_pdf(self):
        return self.path.suffix.lower() == ".pdf"


def parse_page_ranges(text: str) -> list:
    """'51-80, 95, 100-' → [(51, 80), (95, 95), (100, None)]. Boş metin → [] (tüm sayfalar)."""
    ranges = []
    for part in filter(None, (p.strip() for p in text.replace(";", ",").split(","))):
        match = PAGE_RANGE_RE.match(part)
        if not match or not (match.group(1) or match.group(3)):
            raise ValueError(f"Geçersiz sayfa aralığı: '{part}' (örnek: 51-80, 95, 100-)")
        first = int(match.group(1) or 1)
        last = int(match.group(3)) if match.group(3) else (None if match.group(2) else first)
        if first < 1 or (last is not None and last < first):
            raise ValueError(f"Geçersiz sayfa aralığı: '{part}'")
        ranges.append((first, last))
    return ranges


def pdf_page_count(path: Path):
    try:
        result = subprocess.run(["pdfinfo", str(path)], capture_output=True, text=True, errors="replace", timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        return None
    match = re.search(r"^Pages:\s+(\d+)", result.stdout, re.MULTILINE)
    return int(match.group(1)) if match else None


def extract_pdf_text(path: Path, ranges: list) -> str:
    """PDF'ten metin çıkarır (pdftotext). ranges boşsa tüm sayfalar."""
    if not shutil.which("pdftotext"):
        raise SourceError("pdftotext bulunamadı, PDF okunamıyor", "sudo pacman -S poppler")
    texts = []
    for first, last in ranges or [(None, None)]:
        cmd = ["pdftotext", "-enc", "UTF-8"]
        if first:
            cmd += ["-f", str(first)]
        if last:
            cmd += ["-l", str(last)]
        try:
            proc = subprocess.run(cmd + [str(path), "-"], capture_output=True, text=True, errors="replace",
                                  timeout=PDFTOTEXT_TIMEOUT)
        except subprocess.TimeoutExpired:
            raise SourceError(f"pdftotext zaman aşımı ({PDFTOTEXT_TIMEOUT}s)", "Sayfa aralığı vererek daha az sayfa seçin")
        except OSError as os_error:
            raise SourceError(f"pdftotext çalıştırılamadı: {os_error}")
        if proc.returncode != 0:
            raise SourceError(f"pdftotext hata verdi (kod {proc.returncode}): {proc.stderr.strip()[:300]}")
        texts.append(proc.stdout.replace("\f", "\n"))
    return "\n".join(texts)


def read_source(source: Source) -> str:
    if not source.path.is_file():
        raise SourceError(f"Dosya bulunamadı: {source.path}")
    if not source.is_pdf:
        try:
            return source.path.read_text(encoding="utf-8", errors="replace")
        except OSError as read_error:
            raise SourceError(f"Dosya okunamadı: {read_error}")
    try:
        ranges = parse_page_ranges(source.pages)
    except ValueError as range_error:
        raise SourceError(str(range_error))
    text = extract_pdf_text(source.path, ranges)
    if not text.strip():
        raise SourceError("PDF'ten metin çıkarılamadı (taranmış/görüntü PDF olabilir)",
                          "Metin içeren bir PDF veya notların .tex kaynağını seçin")
    return text


def describe_source(source: Source) -> str:
    if source.is_pdf:
        return "PDF'ten çıkarılan metin" + (f", sayfa {source.pages.strip()}" if source.pages.strip() else "")
    if source.kind == "LaTeX":
        return "LaTeX kaynak kodu"
    return "metin"


def fit_to_budget(texts: list, budget=MAX_NOTES_CHARS) -> list:
    """Toplam uzunluk sınırı aşılırsa her kaynağı uzunluğuyla orantılı kısaltır."""
    total = sum(len(text) for text in texts)
    if total <= budget:
        return texts
    ratio = budget / total
    log_warn(f"Kaynaklar kısaltılıyor: toplam {total} → {budget} karakter "
             f"(her kaynağın %{(1 - ratio) * 100:.0f} kısmı gönderilmeyecek; sayfa aralığı vermeyi deneyin)")
    return [text[:int(len(text) * ratio)] for text in texts]


# ═══════════════════════════════════════════════
# SINAV OLUŞTURMA
# ═══════════════════════════════════════════════

def build_user_message(sources: list, texts: list, extra_message: str) -> str:
    count = len(sources)
    lines = [f"Aşağıda {count} kaynak dosyanın içeriği var." if count > 1 else "Aşağıda bir kaynak dosyanın içeriği var.",
             "Bu kaynaklara dayalı bir sınav hazırla.",
             ""]
    for i, (source, text) in enumerate(zip(sources, texts), 1):
        lines += [f"--- KAYNAK {i}/{count}: {source.path.name} ({describe_source(source)}) ---",
                  text.strip(),
                  f"--- KAYNAK {i} BİTİŞ ---",
                  ""]
    if extra_message:
        lines += ["--- BU İSTEĞE ÖZEL EK TALİMATLAR ---",
                  extra_message,
                  "--- EK TALİMATLAR BİTİŞ ---",
                  "",
                  "Ek talimatlar sistem promptundaki içerik ve yapı kurallarıyla çelişirse ek talimatlara uy; "
                  "LaTeX derleme güvenliği kurallarına ise her durumda uy."]
    return "\n".join(lines).rstrip() + "\n"


def generate_exam(user_msg: str, system_prompt: str, job: Job) -> str:
    log_info(f"System prompt uzunluğu: {len(system_prompt)} karakter")
    log_info(f"User mesaj uzunluğu: {len(user_msg)} karakter")
    (job.work_dir / "istek.txt").write_text(user_msg, encoding="utf-8")

    messages = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_msg},
    ]
    result = call_openrouter("Sınav üretimi", MODEL, messages, job.usage,
                             max_tokens=MAX_TOKENS, temperature=TEMPERATURE, reasoning=REASONING_EFFORT)
    if not result:
        return ""
    (job.work_dir / "api_yaniti.txt").write_text(result.text, encoding="utf-8")
    return result.text


def resolve_exam_folder(sources: list, custom: str) -> Path:
    if custom.strip():
        return Path(custom.strip()).expanduser()
    return sources[0].path.parent / EXAM_SUBFOLDER


def exam_output_name(sources: list) -> str:
    stems = [re.sub(r"[^\w.-]+", "_", source.path.stem).strip("_") for source in sources]
    name = "_".join(stems)
    if len(name) > 60:
        name = f"{stems[0][:40]}_ve_{len(stems) - 1}_kaynak" if len(stems) > 1 else stems[0][:60]
    return f"SINAV_{name}_{datetime.now():%Y%m%d_%H%M%S}"


def create_exam(sources: list, extra_message: str, out_dir: Path, system_prompt: str, stats: dict | None = None):
    """Seçilen kaynaklardan sınav oluşturur. Kaynak dosyaları SİLMEZ. Dönüş: BuildResult veya None
    stats verilirse doldurulur: usage (UsageTotals), elapsed (saniye), structure (soru yapısı)."""
    log_header(f"📝 Sınav Oluşturuluyor: {', '.join(source.path.name for source in sources)}")
    job = new_job(sources[0].path.stem)
    build = None
    if stats is not None:
        stats["usage"] = job.usage
    try:
        build = _create_exam(sources, extra_message.strip(), out_dir, system_prompt, job, stats)
    except Exception as unexpected_error:
        # Arayüzün çalışmaya devam etmesi için beklenmeyen hatalar yakalanır, ayrıntısı log dosyasına yazılır
        log_err(f"Beklenmeyen hata: {type(unexpected_error).__name__}: {unexpected_error}")
        file_logger.exception("Beklenmeyen hata ayrıntısı")
    finally:
        if stats is not None:
            stats["elapsed"] = time.time() - job.started
        finish_job(job, bool(build and build.success))
    return build


def _create_exam(sources, extra_message, out_dir, system_prompt, job, stats=None):
    total_steps = 4 if VALIDATE_BEFORE_COMPILE else 3
    log_options()
    log_info(f"Çıktı klasörü:   {out_dir}")

    # Kaynakları oku
    log_step(1, total_steps, f"Kaynaklar okunuyor ({len(sources)} dosya)...")
    texts = []
    for source in sources:
        pages = f", sayfa {source.pages.strip()}" if source.is_pdf and source.pages.strip() else ""
        log_info(f"📄 {source.path.name} ({source.kind}{pages})")
        try:
            text = read_source(source)
        except SourceError as source_error:
            log_err(f"{source.path.name}: {source_error}", source_error.fix)
            return None
        log_ok(f"{len(text)} karakter, {len(text.splitlines())} satır okundu ({fmt_size(len(text.encode('utf-8')))})")
        texts.append(text)

    if sum(len(text.strip()) for text in texts) < 100:
        log_err("Kaynaklar çok kısa, sınav oluşturulamaz")
        return None
    texts = fit_to_budget(texts)

    if extra_message:
        log_info(f"Bu isteğe özel ek talimat ({len(extra_message)} karakter):")
        for line in extra_message.splitlines()[:8]:
            log_info(f"   💬 {line[:110]}")
    else:
        log_info("Ek talimat yok (yalnızca sistem promptu)")

    # API'ye gönder
    log_step(2, total_steps, "API'ye gönderiliyor (sınav üretimi)...")
    raw_response = generate_exam(build_user_message(sources, texts, extra_message), system_prompt, job)
    if not raw_response:
        log_err("API'den yanıt alınamadı")
        return None

    exam_latex = clean_latex(raw_response)
    if "\\documentclass" not in exam_latex:
        log_err("Yanıtta geçerli bir LaTeX belgesi yok", f"Ham yanıt: {job.work_dir / 'api_yaniti.txt'}")
        return None
    log_info(f"LaTeX belgesi: {len(exam_latex)} karakter, {len(exam_latex.splitlines())} satır")

    # İkinci AI kontrolü (varsayılan olarak kapalı; derleme hata verirse AI onarımı devreye girer)
    if VALIDATE_BEFORE_COMPILE:
        log_step(3, total_steps, "LaTeX doğrulanıyor (ikinci AI kontrolü)...")
        exam_latex = validate_latex(exam_latex, job.name, job)
    structure = log_exam_structure(exam_latex)
    if stats is not None:
        stats["structure"] = structure

    # PDF derle
    log_step(total_steps, total_steps, "PDF derleniyor...")
    out_dir.mkdir(parents=True, exist_ok=True)
    output_name = exam_output_name(sources)
    build = build_pdf(exam_latex, out_dir, output_name, job)

    elapsed = time.time() - job.started
    if build.success:
        status = "hatasız" if build.clean else "hatalarla"
        log_ok(f"✨ Sınav hazır ({status}): {build.pdf_path} ({fmt_duration(elapsed)})")
    else:
        log_warn(f"Sınav PDF derlenemedi ({fmt_duration(elapsed)})")
    return build


# ═══════════════════════════════════════════════
# SİSTEM PROMPTU
# ═══════════════════════════════════════════════

def load_system_prompt() -> str:
    """Kaydedilmiş özel prompt varsa onu, yoksa varsayılan EXAM_SYSTEM_PROMPT'u döndürür."""
    try:
        custom = SYSTEM_PROMPT_FILE.read_text(encoding="utf-8")
    except OSError:
        return EXAM_SYSTEM_PROMPT
    return custom if custom.strip() else EXAM_SYSTEM_PROMPT


def save_system_prompt(text: str):
    """Varsayılanla aynı metin kaydedilirse özel prompt dosyası silinir (varsayılana dönülür)."""
    if text.strip() == EXAM_SYSTEM_PROMPT.strip():
        SYSTEM_PROMPT_FILE.unlink(missing_ok=True)
        log_ok("Sistem promptu: varsayılan prompt kullanılıyor")
    else:
        write_text_atomic(SYSTEM_PROMPT_FILE, text)
        log_ok(f"Sistem promptu kaydedildi: {SYSTEM_PROMPT_FILE} ({len(text)} karakter)")


def diff_counts(before: str, after: str):
    diff = [line for line in difflib.unified_diff(before.splitlines(), after.splitlines(), lineterm="", n=0)
            if not line.startswith(("+++", "---", "@@"))]
    added = sum(1 for line in diff if line.startswith("+"))
    return added, len(diff) - added


def revise_system_prompt(current: str, request: str, usage: UsageTotals | None = None):
    """Kullanıcının tarif ettiği değişiklikleri AI ile sistem promptuna uygular. Dönüş: yeni prompt veya None"""
    log_header("✏️  Sistem Promptu Düzenleniyor (AI)")
    for line in request.splitlines()[:8]:
        log_info(f"   💬 {line[:110]}")
    usage = usage if usage is not None else UsageTotals()
    messages = [
        {"role": "system", "content": PROMPT_EDITOR_SYSTEM_PROMPT},
        {"role": "user", "content": f"REQUESTED CHANGES:\n{request}\n\n"
                                    f"--- CURRENT SYSTEM PROMPT ---\n{current}\n--- END OF CURRENT SYSTEM PROMPT ---"},
    ]
    result = call_openrouter("Sistem promptu düzenleme", MODEL, messages, usage,
                             max_tokens=MAX_TOKENS, temperature=PROMPT_EDIT_TEMPERATURE)
    log_info(f"Toplam API kullanımı: {usage.summary()}")
    if not result:
        log_err("Prompt önerisi alınamadı")
        return None
    if result.finish_reason == "length":
        log_err("Yanıt token limitinde kesildi, öneri kullanılmadı")
        return None

    text = result.text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```[A-Za-z]*[ \t]*\n?", "", text)
        text = re.sub(r"\n?```\s*$", "", text).strip()
    added, removed = diff_counts(current, text)
    log_ok(f"Öneri alındı: {len(text)} karakter | +{added} / -{removed} satır")
    if len(text) < 0.5 * len(current):
        log_warn(f"Öneri mevcut promptun %{len(text) / max(len(current), 1) * 100:.0f} uzunluğunda — farkları dikkatle inceleyin")
    return text + "\n"


# ═══════════════════════════════════════════════
# ARAYÜZ
# ═══════════════════════════════════════════════

LOG_BACKGROUND = "#1e1f22"
LOG_FOREGROUND = "#d7dae0"
ANSI_COLORS = {"91": "#ef6b73", "92": "#7fd18b", "93": "#e5c07b", "94": "#61afef",
               "95": "#c678dd", "96": "#56b6c2", "2": "#7f848e"}
ANSI_SPLIT_RE = re.compile(r"(\033\[[0-9;]*m)")
DIFF_ANSI = {"+": C.G, "-": C.F, "@": C.H}


class Bridge(QObject):
    """Arka plan iş parçacıklarından arayüze güvenli iletişim (sinyaller ana iş parçacığında işlenir)."""
    log_line = pyqtSignal(str)
    exam_finished = pyqtSignal(object)
    prompt_revised = pyqtSignal(object)


def make_log_view() -> QPlainTextEdit:
    view = QPlainTextEdit()
    view.setReadOnly(True)
    view.setFont(QFontDatabase.systemFont(QFontDatabase.SystemFont.FixedFont))
    view.setStyleSheet(f"QPlainTextEdit {{ background: {LOG_BACKGROUND}; color: {LOG_FOREGROUND}; }}")
    return view


def ansi_format(fmt: QTextCharFormat, codes: str) -> QTextCharFormat:
    fmt = QTextCharFormat(fmt)
    for code in (codes or "0").split(";"):
        if code == "0":
            fmt = QTextCharFormat()
        elif code == "1":
            fmt.setFontWeight(QFont.Weight.Bold)
        elif code in ANSI_COLORS:
            fmt.setForeground(QColor(ANSI_COLORS[code]))
    return fmt


def append_ansi(view: QPlainTextEdit, text: str):
    """ANSI renk kodlu terminal satırını renkleriyle birlikte görünümün sonuna ekler."""
    bar = view.verticalScrollBar()
    at_bottom = bar.value() >= bar.maximum() - 4
    cursor = QTextCursor(view.document())
    cursor.movePosition(QTextCursor.MoveOperation.End)
    if not view.document().isEmpty():
        cursor.insertBlock()
    fmt = QTextCharFormat()
    for token in ANSI_SPLIT_RE.split(text):
        if ANSI_RE.fullmatch(token):
            fmt = ansi_format(fmt, token[2:-1])
        elif token:
            cursor.insertText(token, fmt)
    if at_bottom:
        bar.setValue(bar.maximum())


def open_path(path):
    QDesktopServices.openUrl(QUrl.fromLocalFile(str(path)))


def hint_label(text: str) -> QLabel:
    label = QLabel(text)
    label.setWordWrap(True)
    label.setForegroundRole(QPalette.ColorRole.PlaceholderText)
    return label


class PromptDiffDialog(QDialog):
    """AI'ın önerdiği prompt değişikliklerini renkli fark olarak gösterir; kullanıcı onaylar veya reddeder."""

    def __init__(self, parent, before: str, after: str):
        super().__init__(parent)
        self.setWindowTitle("Önerilen sistem promptu değişiklikleri")
        self.resize(960, 680)
        added, removed = diff_counts(before, after)

        layout = QVBoxLayout(self)
        layout.addWidget(QLabel(f"<b>+{added}</b> satır eklenecek, <b>-{removed}</b> satır çıkarılacak. "
                                "Uygularsanız prompt kaydedilir ve sonraki sınavlarda kullanılır."))
        view = make_log_view()
        for line in list(difflib.unified_diff(before.splitlines(), after.splitlines(), lineterm="", n=2))[2:]:
            color = DIFF_ANSI.get(line[:1])
            append_ansi(view, f"{color}{line}{C.E}" if color else line)
        view.moveCursor(QTextCursor.MoveOperation.Start)
        layout.addWidget(view, 1)

        buttons = QDialogButtonBox()
        buttons.addButton("Uygula ve kaydet", QDialogButtonBox.ButtonRole.AcceptRole)
        buttons.addButton("Vazgeç", QDialogButtonBox.ButtonRole.RejectRole)
        buttons.accepted.connect(self.accept)
        buttons.rejected.connect(self.reject)
        layout.addWidget(buttons)


class MainWindow(QMainWindow):
    def __init__(self):
        super().__init__()
        self.setWindowTitle("Sınav Oluşturucu")
        self.setAcceptDrops(True)
        self.settings = QSettings(str(SETTINGS_FILE), QSettings.Format.IniFormat)
        self.saved_prompt = load_system_prompt()
        self.last_pdf = None
        self.busy_since = None
        self.busy_label = ""
        self.revision_base = ""

        self.bridge = Bridge()
        self.bridge.log_line.connect(lambda line: append_ansi(self.log_view, line))
        self.bridge.exam_finished.connect(self.on_exam_finished)
        self.bridge.prompt_revised.connect(self.on_prompt_revised)
        self.log_listener = self.bridge.log_line.emit
        LOG_LISTENERS.append(self.log_listener)

        self.tabs = QTabWidget()
        self.tabs.addTab(self.build_exam_tab(), "Sınav")
        self.tabs.addTab(self.build_prompt_tab(), "Sistem promptu")
        self.splitter = QSplitter(Qt.Orientation.Horizontal)
        self.splitter.addWidget(self.tabs)
        self.splitter.addWidget(self.build_log_panel())
        self.splitter.setStretchFactor(1, 1)
        self.splitter.setSizes([580, 780])
        self.setCentralWidget(self.splitter)

        self.status_label = QLabel("Hazır")
        self.progress = QProgressBar()
        self.progress.setRange(0, 0)
        self.progress.setMaximumWidth(160)
        self.progress.hide()
        self.statusBar().addWidget(self.status_label, 1)
        self.statusBar().addPermanentWidget(self.progress)
        self.busy_timer = QTimer(self)
        self.busy_timer.setInterval(1000)
        self.busy_timer.timeout.connect(self.update_busy_status)

        self.restore_settings()
        self.update_prompt_status()

    # ── Yerleşim ──────────────────────────────────

    def build_exam_tab(self):
        tab = QWidget()
        layout = QVBoxLayout(tab)

        sources_box = QGroupBox("Kaynak dosyalar")
        sources_layout = QVBoxLayout(sources_box)
        self.source_table = QTableWidget(0, 4)
        self.source_table.setHorizontalHeaderLabels(["Dosya", "Tür", "Boyut", "Sayfa aralığı"])
        self.source_table.horizontalHeaderItem(3).setToolTip("Yalnızca PDF: örn. 51-80, 95 — boşsa tüm sayfalar")
        header = self.source_table.horizontalHeader()
        header.setSectionResizeMode(0, QHeaderView.ResizeMode.Stretch)
        for column in (1, 2, 3):
            header.setSectionResizeMode(column, QHeaderView.ResizeMode.ResizeToContents)
        self.source_table.verticalHeader().setVisible(False)
        self.source_table.setSelectionBehavior(QAbstractItemView.SelectionBehavior.SelectRows)
        self.source_table.setEditTriggers(QAbstractItemView.EditTrigger.DoubleClicked
                                          | QAbstractItemView.EditTrigger.EditKeyPressed)
        QShortcut(QKeySequence.StandardKey.Delete, self.source_table, self.remove_selected_sources,
                  context=Qt.ShortcutContext.WidgetShortcut)
        sources_layout.addWidget(self.source_table)

        row = QHBoxLayout()
        add_button = QPushButton("Dosya ekle…")
        add_button.clicked.connect(self.choose_sources)
        remove_button = QPushButton("Seçilenleri kaldır")
        remove_button.clicked.connect(self.remove_selected_sources)
        clear_button = QPushButton("Temizle")
        clear_button.clicked.connect(lambda: self.source_table.setRowCount(0))
        for button in (add_button, remove_button, clear_button):
            row.addWidget(button)
        row.addStretch()
        sources_layout.addLayout(row)
        sources_layout.addWidget(hint_label(
            "PDF, LaTeX (.tex), .txt, .md — birden fazla seçilebilir, sürükle-bırak da olur. "
            "PDF'lerde yalnızca belli sayfaları kullanmak için 'Sayfa aralığı' hücresine çift tıklayın (örn. 51-80, 95)."))
        layout.addWidget(sources_box, 3)

        message_box = QGroupBox("Bu isteğe özel mesaj (sistem promptuna ek, isteğe bağlı)")
        message_layout = QVBoxLayout(message_box)
        self.extra_edit = QPlainTextEdit()
        self.extra_edit.setPlaceholderText(
            "Örn: Sadece sınır işi ve politropik süreçlerden sor. 5. soru piston–silindir düzeneği üzerine olsun. "
            "Sayısal verileri SI biriminde ver.")
        message_layout.addWidget(self.extra_edit)
        message_layout.addWidget(hint_label(
            "Yalnızca bu sınav için geçerlidir. Sistem promptuyla çelişirse bu mesaj öncelikli olur "
            "(LaTeX derleme güvenliği kuralları hariç)."))
        layout.addWidget(message_box, 2)

        options_box = QGroupBox("Çıktı ve seçenekler")
        options_layout = QVBoxLayout(options_box)
        row = QHBoxLayout()
        row.addWidget(QLabel("Çıktı klasörü:"))
        self.out_edit = QLineEdit()
        self.out_edit.setPlaceholderText(f"Boş: ilk kaynağın yanındaki {EXAM_SUBFOLDER}/ klasörü")
        self.out_edit.setClearButtonEnabled(True)
        row.addWidget(self.out_edit, 1)
        out_button = QPushButton("Seç…")
        out_button.clicked.connect(self.choose_output_dir)
        row.addWidget(out_button)
        options_layout.addLayout(row)
        self.validate_check = QCheckBox("İkinci AI kontrolü (derlemeden önce LaTeX'i ayrıca doğrula)")
        self.repair_check = QCheckBox("Derleme hata verirse AI ile onar")
        options_layout.addWidget(self.validate_check)
        options_layout.addWidget(self.repair_check)
        layout.addWidget(options_box)

        row = QHBoxLayout()
        self.run_button = QPushButton("▶  Sınav oluştur")
        self.run_button.setMinimumHeight(38)
        font = self.run_button.font()
        font.setBold(True)
        self.run_button.setFont(font)
        self.run_button.clicked.connect(self.start_exam)
        self.open_pdf_button = QPushButton("PDF'i aç")
        self.open_pdf_button.clicked.connect(lambda: open_path(self.last_pdf))
        self.open_dir_button = QPushButton("Klasörü aç")
        self.open_dir_button.clicked.connect(lambda: open_path(self.last_pdf.parent))
        for button in (self.open_pdf_button, self.open_dir_button):
            button.setEnabled(False)
            button.setMinimumHeight(38)
        row.addWidget(self.run_button, 1)
        row.addWidget(self.open_pdf_button)
        row.addWidget(self.open_dir_button)
        layout.addLayout(row)
        return tab

    def build_prompt_tab(self):
        tab = QWidget()
        layout = QVBoxLayout(tab)
        self.prompt_status = QLabel()
        layout.addWidget(self.prompt_status)

        self.prompt_edit = QPlainTextEdit()
        self.prompt_edit.setFont(QFontDatabase.systemFont(QFontDatabase.SystemFont.FixedFont))
        self.prompt_edit.setPlainText(self.saved_prompt)
        self.prompt_edit.textChanged.connect(self.update_prompt_status)
        layout.addWidget(self.prompt_edit, 1)

        row = QHBoxLayout()
        self.save_prompt_button = QPushButton("Kaydet")
        self.save_prompt_button.clicked.connect(self.save_prompt)
        self.revert_prompt_button = QPushButton("Değişiklikleri geri al")
        self.revert_prompt_button.clicked.connect(lambda: self.prompt_edit.setPlainText(self.saved_prompt))
        self.default_prompt_button = QPushButton("Varsayılana dön")
        self.default_prompt_button.clicked.connect(self.load_default_prompt)
        for button in (self.save_prompt_button, self.revert_prompt_button, self.default_prompt_button):
            row.addWidget(button)
        row.addStretch()
        layout.addLayout(row)

        ai_box = QGroupBox("AI ile değiştir")
        ai_layout = QVBoxLayout(ai_box)
        ai_layout.addWidget(QLabel("Promptta neyi eksik buluyorsun, nasıl değişmesini istiyorsun?"))
        self.change_edit = QPlainTextEdit()
        self.change_edit.setPlaceholderText(
            "Örn: Cevap anahtarında her adımda birim analizi de yapılsın. "
            "Zor sorulardan biri tablo/diyagram okuma gerektirsin.")
        self.change_edit.setMaximumHeight(110)
        ai_layout.addWidget(self.change_edit)
        row = QHBoxLayout()
        self.revise_button = QPushButton("Öneri oluştur")
        self.revise_button.clicked.connect(self.start_prompt_revision)
        row.addWidget(self.revise_button)
        row.addWidget(hint_label("AI, editördeki promptu isteğine göre düzenler; "
                                 "farkları görüp onaylarsan kaydedilir."), 1)
        ai_layout.addLayout(row)
        layout.addWidget(ai_box)
        return tab

    def build_log_panel(self):
        box = QGroupBox("Loglar")
        layout = QVBoxLayout(box)
        self.log_view = make_log_view()
        self.log_view.setMaximumBlockCount(20000)
        layout.addWidget(self.log_view, 1)
        row = QHBoxLayout()
        clear_button = QPushButton("Temizle")
        clear_button.clicked.connect(self.log_view.clear)
        file_button = QPushButton("Log dosyasını aç")
        file_button.clicked.connect(lambda: open_path(LOG_FILE))
        row.addWidget(clear_button)
        row.addWidget(file_button)
        row.addStretch()
        layout.addLayout(row)
        return box

    # ── Kaynaklar ─────────────────────────────────

    def source_paths(self):
        return [Path(self.source_table.item(row, 0).data(Qt.ItemDataRole.UserRole))
                for row in range(self.source_table.rowCount())]

    def collect_sources(self):
        sources = []
        for row, path in enumerate(self.source_paths()):
            pages = self.source_table.item(row, 3).text().strip()
            sources.append(Source(path, pages if path.suffix.lower() == ".pdf" else ""))
        return sources

    def insert_source_row(self, source: Source):
        path = source.path
        size = fmt_size(path.stat().st_size)
        if source.is_pdf:
            pages = pdf_page_count(path)
            if pages:
                size = f"{pages} sayfa · {size}"
            if pages and pages > LARGE_PDF_PAGES and not source.pages:
                log_warn(f"{path.name}: {pages} sayfa — 'Sayfa aralığı' hücresine ilgili bölümün sayfalarını yazın "
                         f"(gönderilen metin toplam {MAX_NOTES_CHARS:,} karakterle sınırlı)")

        row = self.source_table.rowCount()
        self.source_table.insertRow(row)
        name_item = QTableWidgetItem(path.name)
        name_item.setToolTip(str(path))
        name_item.setData(Qt.ItemDataRole.UserRole, str(path))
        pages_item = QTableWidgetItem(source.pages if source.is_pdf else "—")
        pages_item.setToolTip("Örn. 51-80, 95 — boşsa tüm sayfalar" if source.is_pdf else "Yalnızca PDF'lerde")
        items = [name_item, QTableWidgetItem(source.kind), QTableWidgetItem(size), pages_item]
        for column, item in enumerate(items):
            if column != 3 or not source.is_pdf:
                item.setFlags(item.flags() & ~Qt.ItemFlag.ItemIsEditable)
            self.source_table.setItem(row, column, item)
        return size

    def add_sources(self, paths):
        existing = set(self.source_paths())
        for raw in paths:
            path = Path(raw).expanduser().resolve()
            if path in existing:
                continue
            if path.suffix.lower() not in SOURCE_TYPES:
                log_warn(f"Desteklenmeyen dosya türü, eklenmedi: {path.name} (desteklenen: {', '.join(SOURCE_TYPES)})")
                continue
            if not path.is_file():
                log_warn(f"Dosya bulunamadı: {path}")
                continue
            size = self.insert_source_row(Source(path))
            existing.add(path)
            log_info(f"➕ Kaynak eklendi: {path.name} ({size})")

    def choose_sources(self):
        start = self.settings.value("last_dir", str(BASE_DIR), type=str)
        paths, _ = QFileDialog.getOpenFileNames(self, "Kaynak dosyaları seç", start,
                                                "Ders notları (*.pdf *.tex *.txt *.md);;Tüm dosyalar (*)")
        if paths:
            self.settings.setValue("last_dir", str(Path(paths[0]).parent))
            self.add_sources(paths)

    def remove_selected_sources(self):
        for row in sorted({index.row() for index in self.source_table.selectionModel().selectedRows()}, reverse=True):
            self.source_table.removeRow(row)

    def restore_sources(self):
        try:
            saved = json.loads(self.settings.value("sources", "[]", type=str))
        except ValueError:
            saved = []
        sources = [Source(Path(item["path"]), item.get("pages", "")) for item in saved if Path(item["path"]).is_file()]
        for source in sources:
            self.insert_source_row(source)
        if sources:
            log_info(f"Son oturumdan {len(sources)} kaynak yüklendi")

    def choose_output_dir(self):
        start = self.out_edit.text().strip() or self.settings.value("last_dir", str(BASE_DIR), type=str)
        folder = QFileDialog.getExistingDirectory(self, "Çıktı klasörünü seç", start)
        if folder:
            self.out_edit.setText(folder)

    def dragEnterEvent(self, event):
        if event.mimeData().hasUrls():
            event.acceptProposedAction()

    def dropEvent(self, event):
        self.add_sources([url.toLocalFile() for url in event.mimeData().urls() if url.isLocalFile()])
        event.acceptProposedAction()

    # ── Sınav üretimi ─────────────────────────────

    def start_exam(self):
        global VALIDATE_BEFORE_COMPILE, AI_REPAIR_ENABLED
        if self.is_busy():
            return
        sources = self.collect_sources()
        if not sources:
            QMessageBox.information(self, "Kaynak yok", "Önce en az bir kaynak dosya ekleyin.")
            return
        problems = dependency_problems()
        if problems:
            QMessageBox.warning(self, "Eksik gereksinim", "\n\n".join(f"• {problem}\n   → {fix}" for problem, fix in problems))
            return
        for source in sources:
            try:
                parse_page_ranges(source.pages)
            except ValueError as range_error:
                QMessageBox.warning(self, "Sayfa aralığı", f"{source.path.name}: {range_error}")
                return
        if not self.confirm_unsaved_prompt():
            return

        VALIDATE_BEFORE_COMPILE = self.validate_check.isChecked()
        AI_REPAIR_ENABLED = self.repair_check.isChecked()
        extra_message = self.extra_edit.toPlainText()
        out_dir = resolve_exam_folder(sources, self.out_edit.text())
        system_prompt = self.saved_prompt
        self.save_settings()
        self.set_busy("Sınav oluşturuluyor")
        self.run_in_background(lambda: create_exam(sources, extra_message, out_dir, system_prompt),
                               self.bridge.exam_finished)

    def on_exam_finished(self, build):
        if build and build.success:
            self.last_pdf = build.pdf_path
            self.open_pdf_button.setEnabled(True)
            self.open_dir_button.setEnabled(True)
            state = "✅ Sınav hazır" if build.clean else "⚠️ Sınav hazır (derleme hatalarıyla, PDF'i kontrol edin)"
            self.set_idle(f"{state}: {build.pdf_path}")
        else:
            self.set_idle("❌ Sınav oluşturulamadı, ayrıntılar log panelinde")

    # ── Sistem promptu ────────────────────────────

    def prompt_dirty(self):
        return self.prompt_edit.toPlainText().strip() != self.saved_prompt.strip()

    def update_prompt_status(self):
        dirty = self.prompt_dirty()
        in_use = f"özel prompt ({SYSTEM_PROMPT_FILE.name})" if SYSTEM_PROMPT_FILE.exists() else "varsayılan prompt"
        text = f"Sınavlarda kullanılan: <b>{in_use}</b>"
        if dirty:
            text += " · <span style='color:#d08770'><b>kaydedilmemiş değişiklik var</b></span>"
        self.prompt_status.setText(text)
        self.save_prompt_button.setEnabled(dirty)
        self.revert_prompt_button.setEnabled(dirty)
        self.default_prompt_button.setEnabled(self.prompt_edit.toPlainText().strip() != EXAM_SYSTEM_PROMPT.strip())

    def save_prompt(self):
        text = self.prompt_edit.toPlainText()
        if not text.strip():
            QMessageBox.warning(self, "Boş prompt", "Sistem promptu boş olamaz.")
            return False
        save_system_prompt(text)
        self.saved_prompt = load_system_prompt()
        self.update_prompt_status()
        return True

    def load_default_prompt(self):
        answer = QMessageBox.question(self, "Varsayılana dön",
                                      "Varsayılan sistem promptu editöre yüklensin mi?\n"
                                      "Kaydettiğinizde özel prompt silinir ve varsayılan kullanılır.")
        if answer == QMessageBox.StandardButton.Yes:
            self.prompt_edit.setPlainText(EXAM_SYSTEM_PROMPT)

    def confirm_unsaved_prompt(self):
        """Editörde kaydedilmemiş prompt varsa ne yapılacağını sorar. Devam edilecekse True."""
        if not self.prompt_dirty():
            return True
        box = QMessageBox(self)
        box.setIcon(QMessageBox.Icon.Question)
        box.setWindowTitle("Kaydedilmemiş prompt")
        box.setText("Sistem promptunda kaydedilmemiş değişiklikler var.")
        save = box.addButton("Kaydet ve devam et", QMessageBox.ButtonRole.AcceptRole)
        keep = box.addButton("Kayıtlı promptla devam et", QMessageBox.ButtonRole.ActionRole)
        box.addButton("İptal", QMessageBox.ButtonRole.RejectRole)
        box.exec()
        if box.clickedButton() is save:
            return self.save_prompt()
        return box.clickedButton() is keep

    def start_prompt_revision(self):
        if self.is_busy():
            return
        request = self.change_edit.toPlainText().strip()
        if not request:
            QMessageBox.information(self, "Değişiklik yazılmadı",
                                    "Önce promptta neyi eksik bulduğunu ve nasıl değişmesini istediğini yaz.")
            return
        if not has_api_key():
            QMessageBox.warning(self, "API anahtarı yok", f"{BASE_DIR / '.env'} → OPENROUTER_API_KEY=sk-or-...")
            return
        self.revision_base = self.prompt_edit.toPlainText()
        self.prompt_edit.setReadOnly(True)
        self.set_busy("Prompt önerisi hazırlanıyor")
        base = self.revision_base
        self.run_in_background(lambda: revise_system_prompt(base, request), self.bridge.prompt_revised)

    def on_prompt_revised(self, revised):
        self.prompt_edit.setReadOnly(False)
        self.set_idle()
        if not revised:
            QMessageBox.warning(self, "Öneri alınamadı", "Ayrıntılar log panelinde.")
            return
        if revised.strip() == self.revision_base.strip():
            QMessageBox.information(self, "Değişiklik yok", "AI promptta bir değişiklik önermedi.")
            return
        if PromptDiffDialog(self, self.revision_base, revised).exec() == QDialog.DialogCode.Accepted:
            self.prompt_edit.setPlainText(revised)
            if self.save_prompt():
                self.change_edit.clear()
                log_ok("AI önerisi uygulandı")
        else:
            log_info("AI önerisi reddedildi, prompt değişmedi")

    # ── Durum ve arka plan işleri ─────────────────

    def run_in_background(self, work, done_signal):
        def runner():
            result = None
            try:
                result = work()
            except Exception as unexpected_error:
                log_err(f"Beklenmeyen hata: {type(unexpected_error).__name__}: {unexpected_error}")
                file_logger.exception("Beklenmeyen hata ayrıntısı")
            finally:
                done_signal.emit(result)
        threading.Thread(target=runner, daemon=True).start()

    def is_busy(self):
        return self.busy_since is not None

    def set_busy(self, label):
        self.busy_label = label
        self.busy_since = time.time()
        self.run_button.setEnabled(False)
        self.revise_button.setEnabled(False)
        self.progress.show()
        self.busy_timer.start()
        self.update_busy_status()

    def set_idle(self, message="Hazır"):
        self.busy_since = None
        self.busy_timer.stop()
        self.progress.hide()
        self.run_button.setEnabled(True)
        self.revise_button.setEnabled(True)
        self.status_label.setText(message)

    def update_busy_status(self):
        elapsed = int(time.time() - self.busy_since)
        self.status_label.setText(f"⏳ {self.busy_label}… {elapsed // 60}:{elapsed % 60:02d}")

    # ── Ayarlar ve kapanış ────────────────────────

    def restore_settings(self):
        geometry = self.settings.value("geometry")
        if geometry:
            self.restoreGeometry(geometry)
        else:
            self.resize(1380, 880)
        splitter = self.settings.value("splitter")
        if splitter:
            self.splitter.restoreState(splitter)
        self.out_edit.setText(self.settings.value("output_dir", "", type=str))
        self.validate_check.setChecked(self.settings.value("validate", VALIDATE_BEFORE_COMPILE, type=bool))
        self.repair_check.setChecked(self.settings.value("repair", AI_REPAIR_ENABLED, type=bool))

    def save_settings(self):
        self.settings.setValue("geometry", self.saveGeometry())
        self.settings.setValue("splitter", self.splitter.saveState())
        self.settings.setValue("output_dir", self.out_edit.text().strip())
        self.settings.setValue("validate", self.validate_check.isChecked())
        self.settings.setValue("repair", self.repair_check.isChecked())
        self.settings.setValue("sources", json.dumps(
            [{"path": str(source.path), "pages": source.pages} for source in self.collect_sources()],
            ensure_ascii=False))
        self.settings.sync()

    def closeEvent(self, event):
        if self.is_busy():
            answer = QMessageBox.question(self, "Çıkış", "Bir işlem devam ediyor. Yine de çıkılsın mı?\n"
                                                         "(Yarım kalan işin geçici dosyaları temp/ klasöründe kalabilir)")
            if answer != QMessageBox.StandardButton.Yes:
                event.ignore()
                return
        if self.prompt_dirty():
            answer = QMessageBox.question(
                self, "Kaydedilmemiş prompt", "Sistem promptundaki değişiklikler kaydedilsin mi?",
                QMessageBox.StandardButton.Save | QMessageBox.StandardButton.Discard | QMessageBox.StandardButton.Cancel)
            if answer == QMessageBox.StandardButton.Cancel or (
                    answer == QMessageBox.StandardButton.Save and not self.save_prompt()):
                event.ignore()
                return
        self.save_settings()
        LOG_LISTENERS.remove(self.log_listener)
        file_logger.info("Kapatıldı")
        event.accept()


# ═══════════════════════════════════════════════
# ANA PROGRAM
# ═══════════════════════════════════════════════

def main():
    if not QT_AVAILABLE:
        print("❌ pip install PyQt6   (Arch/CachyOS: sudo pacman -S python-pyqt6)")
        sys.exit(1)
    signal.signal(signal.SIGINT, signal.SIG_DFL)   # terminalden Ctrl+C ile kapatılabilsin
    ensure_dirs()
    setup_file_logging()

    banner = """
    ╔══════════════════════════════════════════════════════╗
    ║   📝  Sınav Oluşturucu                              ║
    ║   Ders Notları → Sınav + Cevap Anahtarı             ║
    ╚══════════════════════════════════════════════════════╝
    """
    print(f"{C.BO}{C.H}{banner}{C.E}")

    app = QApplication(sys.argv)
    app.setApplicationName("Sınav Oluşturucu")
    window = MainWindow()

    file_logger.info("=" * 70)
    log_info(f"Başlatıldı: {datetime.now():%Y-%m-%d %H:%M:%S} | Mod: arayüz")
    log_config()
    check_deps()
    window.restore_sources()
    window.show()
    sys.exit(app.exec())


if __name__ == "__main__":
    main()
