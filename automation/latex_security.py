"""LaTeX derlemesini kafese alır (güvenlik raporu R-01).

Derlenen belgeyi yapay zekâ yazar ve o yapay zekâ, öğrencinin yüklediği bir belgedeki gizli talimata uyabilir.
Bu yüzden belge güvenilmez kod gibi çalıştırılır:

1. Ortam beyaz listeyle kurulur: .env'den os.environ'a giren anahtarlar (OPENROUTER_API_KEY, çalıştırıcı
   anahtarı...) derleyiciye hiç geçmez.
2. TeX "paranoid" kipte çalışır (openin_any=p, openout_any=p) ve kabuk kaçışı kapalıdır.
3. bubblewrap (bwrap) varsa derleyici ağsız, ayrı bir kafeste çalışır; yalnızca TeX'in ihtiyaç duyduğu sistem
   klasörlerini salt okunur, iş klasörünü yazılabilir görür. /root, .env ve öteki işlerin klasörleri görünmez.
4. lualatex yalnızca kafesle kullanılır: Lua'nın io.open'ı paranoid kipe uymuyor, kafessiz lualatex her dosyayı
   okuyabilir. bwrap yoksa xelatex ya da pdflatex seçilir.
5. Belgede Lua, kabuk ya da mutlak yollu dosya okuma komutları varsa derleme hiç başlatılmaz ve bu bir derleme
   hatası olarak döner (yapay zekâ onarımı bunu düzeltir). Bu liste tek başına yetmez; 1-4 asıl korumadır.
"""
from __future__ import annotations

import os
import re
import shutil
import subprocess
import tempfile
from functools import lru_cache
from pathlib import Path

ENGINES = ("lualatex", "xelatex", "pdflatex")
LUA_ENGINES = frozenset({"lualatex"})

# Derleyiciye geçen ortam değişkenleri: yalnızca dil ve yol. Başka hiçbir şey geçmez.
ENV_KEEP = ("PATH", "LANG", "LC_ALL", "LC_CTYPE", "TZ")

# Kafesin salt okunur gördüğü sistem yolları (varsa). /etc'nin tamamı bağlanmaz: /etc/shadow gibi dosyalar
# kafes içinden görünmesin.
RO_PATHS = (
    "/usr",
    "/etc/texmf",
    "/etc/fonts",
    "/etc/alternatives",
    "/etc/ld.so.cache",
    "/etc/ld.so.conf",
    "/etc/ld.so.conf.d",
    "/etc/localtime",
    "/var/lib/texmf",
    "/usr/local",
    "/opt/texlive",
)
# Birleşik /usr düzeninde bunlar /usr'e bağlantıdır; değilse kendileri salt okunur bağlanır.
ROOT_LINKS = ("/bin", "/sbin", "/lib", "/lib32", "/lib64", "/libx32")

CACHE_DIR_NAME = ".texmf-var"

# Belgede bulunursa derlenmeyen komutlar. Yorum satırları (%'den sonrası) taranmaz.
_FORBIDDEN = (
    (re.compile(r"\\(?:direct|late)lua(?![A-Za-z])"), r"\directlua / \latelua (Lua kodu)"),
    (re.compile(r"\\lua(?:exec|direct|code|escapestring)(?![A-Za-z])"), r"\luaexec / \luacode (Lua kodu)"),
    (re.compile(r"\\begin\s*\{\s*luacode\*?\s*\}"), "luacode ortamı (Lua kodu)"),
    (re.compile(r"\\(?:immediate\s*)?\\?write18(?![A-Za-z])"), r"\write18 (kabuk komutu)"),
    (re.compile(r"\\ShellEscape(?![A-Za-z])"), r"\ShellEscape (kabuk komutu)"),
    (re.compile(r"\\(?:openin|openout|readline)(?![A-Za-z])"), r"\openin / \openout (dosya okuma-yazma)"),
    (re.compile(r"\\(?:input|include|InputIfFileExists|lstinputlisting|verbatiminput|includegraphics"
                r"|includepdf|import|subimport|usepackage|documentclass)\s*(?:\[[^\]]*\])?\s*\{\s*(?:/|~|\.\.)"),
     "mutlak ya da üst klasör yolu olan dosya (/, ~ ya da ..)"),
    (re.compile(r"\\catcode(?![A-Za-z])"), r"\catcode (komut adlarını gizleyebilir)"),
    (re.compile(r"\\csname\s*[^\\]*?(?:lua|write|open|input|read)", re.IGNORECASE),
     r"\csname ile kurulan Lua / dosya komutu"),
)


def _strip_comments(content: str) -> str:
    """Satır sonu yorumlarını atar (\\% kaçışı korunur)."""
    return re.sub(r"(?<!\\)%[^\n]*", "", content)


def forbidden_commands(content: str) -> list[str]:
    """Belgede bulunan yasak komutların açıklamalarını döndürür (yoksa boş liste)."""
    text = _strip_comments(content)
    found = []
    for pattern, label in _FORBIDDEN:
        if pattern.search(text) and label not in found:
            found.append(label)
    # ^^5c gibi kaçışlarla yasak komut gizlenmesin: ^^ dizisi varsa reddet.
    if re.search(r"\^\^[0-9a-fA-F]{2}", text) and "^^ karakter kaçışı" not in found:
        found.append("^^ karakter kaçışı")
    return found


def compile_env(work_dir: Path, base: dict | None = None) -> dict:
    """Derleyicinin göreceği ortam: beyaz liste + paranoid TeX ayarları."""
    source = os.environ if base is None else base
    env = {key: source[key] for key in ENV_KEEP if key in source}
    env.setdefault("PATH", "/usr/local/bin:/usr/bin:/bin")
    work = str(work_dir)
    env.update(
        HOME=work,
        TEXMFVAR=str(Path(work) / CACHE_DIR_NAME),
        TEXMFCACHE=str(Path(work) / CACHE_DIR_NAME),
        max_print_line="1000",        # log satırları bölünmesin
        openin_any="p",               # yalnızca TeX ağacı ve iş klasörü okunur
        openout_any="p",              # yalnızca iş klasörüne yazılır
        shell_escape="f",             # \write18 kapalı
    )
    return env


def _install_roots(engine: str) -> list[str]:
    """Motor /usr dışında kuruluysa (ör. /root/texlive/2025/bin/x86_64-linux/lualatex) kurulum kökünü
    (/root/texlive/2025) de kafese salt okunur bağlamak için döndürür."""
    found = shutil.which(engine)
    if not found:
        return []
    real = Path(os.path.realpath(found))
    if any(str(real).startswith(path.rstrip("/") + "/") for path in RO_PATHS):
        return []
    for parent in real.parents:
        if parent.name == "bin" and parent.parent != Path("/"):
            return [str(parent.parent)]
    return [str(real.parent)]


def bwrap_prefix(engine: str, work_dir: Path) -> list[str]:
    """bwrap ile ağsız, ayrı süreç ağaçlı, en az görünürlüklü kafesin komut öneki."""
    args = ["bwrap", "--unshare-all", "--die-with-parent", "--new-session"]
    seen = set()
    for path in (*RO_PATHS, *_install_roots(engine)):
        if path in seen:
            continue
        seen.add(path)
        args += ["--ro-bind-try", path, path]
    for link in ROOT_LINKS:
        if os.path.islink(link):
            args += ["--symlink", os.readlink(link), link]
        elif os.path.isdir(link):
            args += ["--ro-bind", link, link]
    work = str(work_dir)
    args += ["--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp",
             "--bind", work, work, "--chdir", work, "--"]
    return args


def compile_command(engine: str, tex_file: Path, work_dir: Path, sandboxed: bool) -> list[str]:
    # Dosya adı göreli verilir: paranoid kip (openin_any=p) mutlak yolları, ana belgeyi bile, okumaz.
    # Derleme iş klasöründe (cwd) çalışır; çıktılar oraya yazılır.
    if Path(tex_file).parent != Path(work_dir):
        raise ValueError("tex dosyası iş klasöründe olmalı")
    cmd = [engine, "-no-shell-escape", "-interaction=nonstopmode", "-file-line-error",
           "-output-directory", ".", Path(tex_file).name]
    if sandboxed:
        return bwrap_prefix(engine, work_dir) + cmd
    if engine in LUA_ENGINES:
        raise RuntimeError("lualatex kafessiz çalıştırılmaz (Lua dosya okuması paranoid kipe uymuyor)")
    return cmd


@lru_cache(maxsize=1)
def sandbox_available() -> bool:
    """bwrap kurulu ve bu makinede kafes kurabiliyor mu (kullanıcı ad alanları açık mı)?"""
    if not shutil.which("bwrap"):
        return False
    with tempfile.TemporaryDirectory(prefix="tekrar-bwrap-") as probe:
        cmd = bwrap_prefix("true", Path(probe)) + ["true"]
        try:
            proc = subprocess.run(cmd, capture_output=True, timeout=15, env={"PATH": "/usr/bin:/bin"})
        except (OSError, subprocess.TimeoutExpired):
            return False
        return proc.returncode == 0


def choose_engine(which=shutil.which, sandboxed: bool | None = None) -> str | None:
    """Kurulu motorlardan güvenli olanı seçer: kafes varsa lualatex → xelatex → pdflatex, yoksa lualatex hariç."""
    if sandboxed is None:
        sandboxed = sandbox_available()
    for engine in ENGINES:
        if engine in LUA_ENGINES and not sandboxed:
            continue
        if which(engine):
            return engine
    return None


def seed_cache(work_dir: Path, cache_root: Path | None) -> None:
    """Önceki işlerin kurduğu yazı tipi önbelleğini bu işin klasörüne kopyalar (kafes onu yalnızca kendi
    kopyasında değiştirebilir; bir belge sonraki işlerin önbelleğini bozamaz)."""
    if not cache_root or not cache_root.is_dir():
        return
    target = work_dir / CACHE_DIR_NAME
    if target.exists():
        return
    try:
        shutil.copytree(cache_root, target, symlinks=True)
    except OSError:
        shutil.rmtree(target, ignore_errors=True)


WARMUP_TEX = r"""\documentclass{article}
\usepackage{fontspec}
\usepackage{amsmath}
\begin{document}
Ağaç ışık şüphe öğrenci çözüm $x^2$
\end{document}
"""


def warm_cache(engine: str, cache_root: Path, timeout: int = 900) -> bool:
    """Sabit, güvenilir bir belgeyi bir kez derleyip yazı tipi önbelleğini kurar. Sonraki işler bunun kopyasını
    alır; böylece her iş önbelleği baştan kurmaz. Başarısızsa her iş kendi önbelleğini kurar (yavaş ama çalışır)."""
    if engine not in LUA_ENGINES or (cache_root.is_dir() and any(cache_root.iterdir())):
        return cache_root.is_dir()
    sandboxed = sandbox_available()
    if not sandboxed:
        return False
    with tempfile.TemporaryDirectory(prefix="tekrar-latex-isinma-") as tmp:
        work = Path(tmp)
        tex = work / "isinma.tex"
        tex.write_text(WARMUP_TEX, encoding="utf-8")
        try:
            subprocess.run(compile_command(engine, tex, work, sandboxed), capture_output=True, timeout=timeout,
                           cwd=str(work), env=compile_env(work))
        except (OSError, subprocess.TimeoutExpired):
            return False
        built = work / CACHE_DIR_NAME
        if not built.is_dir():
            return False
        cache_root.parent.mkdir(parents=True, exist_ok=True)
        staging = cache_root.with_name(cache_root.name + ".yeni")
        shutil.rmtree(staging, ignore_errors=True)
        shutil.copytree(built, staging, symlinks=True)
        shutil.rmtree(cache_root, ignore_errors=True)
        staging.rename(cache_root)
        return True


@lru_cache(maxsize=None)
def _warm_once(engine: str, cache_root: str) -> bool:
    return warm_cache(engine, Path(cache_root))


def ensure_warm_cache(engine: str, cache_root: Path) -> bool:
    """warm_cache'i süreç başına bir kez dener (başarısız olursa her işte yeniden denemez)."""
    return _warm_once(engine, str(cache_root))
