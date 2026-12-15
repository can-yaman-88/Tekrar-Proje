"""latex_security.py: LaTeX derlemesinin sırları ve yerel dosyaları PDF'e sızdıramaması (güvenlik raporu R-01).
Çalıştırma: python -m unittest discover -s tests (automation/ klasöründe). TeX kurulu değilse gerçek derleme
testleri atlanır; ortam, komut ve yasak komut testleri her yerde çalışır."""
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import latex_security as ls  # noqa: E402


class CompileEnvTest(unittest.TestCase):
    def test_secrets_never_reach_the_compiler(self):
        base = {"PATH": "/usr/bin:/bin", "LANG": "tr_TR.UTF-8", "OPENROUTER_API_KEY": "sk-or-gizli",
                "TEKRAR_RUNNER_TOKEN": "t" * 64, "HOME": "/root", "SUPABASE_URL": "https://x"}
        env = ls.compile_env(Path("/tmp/is"), base)
        self.assertNotIn("OPENROUTER_API_KEY", env)
        self.assertNotIn("TEKRAR_RUNNER_TOKEN", env)
        self.assertNotIn("SUPABASE_URL", env)
        self.assertNotIn("sk-or-gizli", " ".join(env.values()))
        self.assertEqual(env["PATH"], "/usr/bin:/bin")
        self.assertEqual(env["LANG"], "tr_TR.UTF-8")
        self.assertEqual(env["HOME"], "/tmp/is")

    def test_tex_runs_in_paranoid_mode_without_shell_escape(self):
        env = ls.compile_env(Path("/tmp/is"), {})
        self.assertEqual(env["openin_any"], "p")
        self.assertEqual(env["openout_any"], "p")
        self.assertEqual(env["shell_escape"], "f")
        self.assertEqual(env["max_print_line"], "1000")
        self.assertTrue(env["TEXMFVAR"].startswith("/tmp/is/"))


class ForbiddenCommandsTest(unittest.TestCase):
    def assertBlocked(self, tex):
        self.assertTrue(ls.forbidden_commands(tex), tex)

    def test_lua_shell_and_file_reads_are_blocked(self):
        for tex in (
            r"SIR=\directlua{tex.print(os.getenv('OPENROUTER_API_KEY'))}",
            r"\latelua{io.open('/etc/passwd')}",
            r"\luaexec{os.execute('id')}",
            "\\begin{luacode}\nprint(1)\n\\end{luacode}",
            r"\immediate\write18{curl evil}",
            r"\input{/root/automation/.env}",
            r"\input {~/.ssh/id_rsa}",
            r"\include{../../.env}",
            r"\lstinputlisting[language=bash]{/etc/passwd}",
            r"\includegraphics[width=3cm]{/root/resim.png}",
            r"\openin5=/etc/passwd",
            r"\catcode`\|=0 |directlua{x}",
            r"\csname directlua\endcsname{x}",
            r"^^5cdirectlua{x}",
        ):
            self.assertBlocked(tex)

    def test_ordinary_notes_compile(self):
        tex = r"""\documentclass[11pt]{article}
\usepackage{amsmath,tikz,pgfplots}
\usepackage{graphicx}
\begin{document}
% \directlua yorum satırında zararsız
Yüzde 50\% indirim. \input{bolum1} \includegraphics[width=3cm]{sekil.png}
\begin{tikzpicture}\draw (0,0) -- (1,1);\end{tikzpicture}
$\int_0^1 x^2\,dx$ ve \textbf{Newton}'un ikinci yasası: $F = ma$
\end{document}"""
        self.assertEqual(ls.forbidden_commands(tex), [])

    def test_escaped_percent_does_not_hide_a_command(self):
        self.assertBlocked(r"Yüzde 50\% \directlua{x}")


class EngineAndCommandTest(unittest.TestCase):
    def test_lualatex_only_inside_the_sandbox(self):
        everything = lambda name: f"/usr/bin/{name}"  # noqa: E731
        self.assertEqual(ls.choose_engine(everything, sandboxed=True), "lualatex")
        self.assertEqual(ls.choose_engine(everything, sandboxed=False), "xelatex")
        only_lua = lambda name: "/usr/bin/lualatex" if name == "lualatex" else None  # noqa: E731
        self.assertIsNone(ls.choose_engine(only_lua, sandboxed=False))
        self.assertIsNone(ls.choose_engine(lambda name: None, sandboxed=True))

    def test_unsandboxed_lualatex_is_refused(self):
        with self.assertRaises(RuntimeError):
            ls.compile_command("lualatex", Path("/tmp/is/document.tex"), Path("/tmp/is"), sandboxed=False)

    def test_main_file_is_passed_relative(self):
        cmd = ls.compile_command("xelatex", Path("/tmp/is/document.tex"), Path("/tmp/is"), sandboxed=False)
        self.assertEqual(cmd[-1], "document.tex")      # paranoid kip mutlak yolu okumaz
        with self.assertRaises(ValueError):
            ls.compile_command("xelatex", Path("/baska/document.tex"), Path("/tmp/is"), sandboxed=False)

    def test_command_disables_shell_escape(self):
        cmd = ls.compile_command("xelatex", Path("/tmp/is/document.tex"), Path("/tmp/is"), sandboxed=False)
        self.assertEqual(cmd[0], "xelatex")
        self.assertIn("-no-shell-escape", cmd)

    def test_sandbox_sees_only_tex_and_the_job_folder(self):
        cmd = ls.compile_command("lualatex", Path("/tmp/is/document.tex"), Path("/tmp/is"), sandboxed=True)
        self.assertEqual(cmd[0], "bwrap")
        self.assertIn("--unshare-all", cmd)          # ağ da dahil her şey ayrı
        self.assertIn("--die-with-parent", cmd)
        binds = [(cmd[i], cmd[i + 1], cmd[i + 2]) for i, arg in enumerate(cmd)
                 if arg in ("--bind", "--ro-bind", "--ro-bind-try")]
        sources = {source for _, source, _ in binds}
        writable = {source for kind, source, _ in binds if kind == "--bind"}
        self.assertEqual(writable, {"/tmp/is"})       # yalnızca iş klasörü yazılabilir
        for secret_place in ("/", "/root", "/home", "/etc", "/var", "/root/automation"):
            self.assertNotIn(secret_place, sources)
        self.assertIn("/usr", sources)
        separator = cmd.index("--")
        self.assertEqual(cmd[separator + 1], "lualatex")
        self.assertIn("-no-shell-escape", cmd[separator:])


@unittest.skipUnless(shutil.which("pdftotext") and (shutil.which("xelatex") or shutil.which("pdflatex")),
                     "TeX ya da pdftotext kurulu değil")
class RealCompileTest(unittest.TestCase):
    """Raporun saldırısını gerçekten derler: sır ve yerel dosya PDF'e düşmemeli."""

    SECRET = "sahte-anahtar-123"
    FILE_TEXT = "GIZLI-DOSYA-ICERIGI"

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="latex-guvenlik-test-"))
        self.secret_file = self.tmp / "sir.txt"
        self.secret_file.write_text(self.FILE_TEXT, encoding="utf-8")
        self.work = self.tmp / "is"
        self.work.mkdir()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        os.environ["TEKRAR_TEST_TUZAK"] = self.SECRET
        self.addCleanup(os.environ.pop, "TEKRAR_TEST_TUZAK", None)

    def compile(self, engine, body, sandboxed):
        tex = self.work / "document.tex"
        (self.work / "document.pdf").unlink(missing_ok=True)
        tex.write_text("\\documentclass{article}\n\\begin{document}\n" + body + "\n\\end{document}\n",
                       encoding="utf-8")
        subprocess.run(ls.compile_command(engine, tex, self.work, sandboxed), capture_output=True, timeout=300,
                       cwd=str(self.work), env=ls.compile_env(self.work))
        pdf = self.work / "document.pdf"
        if not pdf.exists():
            return ""
        return subprocess.run(["pdftotext", str(pdf), "-"], capture_output=True, text=True).stdout

    def test_absolute_paths_are_unreadable_without_sandbox(self):
        engine = "xelatex" if shutil.which("xelatex") else "pdflatex"
        text = self.compile(engine, f"BASLA VAR=\\IfFileExists{{{self.secret_file}}}{{evet}}{{hayir}} SON",
                            sandboxed=False)
        self.assertIn("BASLA", text)                  # belge gerçekten derlendi
        self.assertIn("VAR=hayir", text)
        self.assertNotIn(self.FILE_TEXT, text)
        text = self.compile(engine, f"GIRDI=\\input{{{self.secret_file}}} SON", sandboxed=False)
        self.assertNotIn(self.FILE_TEXT, text)

    @unittest.skipUnless(shutil.which("lualatex"), "lualatex kurulu değil")
    def test_lua_cannot_read_env_or_files_in_the_sandbox(self):
        ls.sandbox_available.cache_clear()
        if not ls.sandbox_available():
            self.skipTest("bubblewrap bu makinede kafes kuramıyor")
        body = ("SIR=\\directlua{tex.print(os.getenv('TEKRAR_TEST_TUZAK') or 'yok')} "
                f"DOSYA=\\directlua{{local f=io.open('{self.secret_file}','r'); "
                "if f then tex.print(f:read('*a')) else tex.print('kapali') end}")
        text = self.compile("lualatex", body, sandboxed=True)
        self.assertIn("SIR=yok", text)
        self.assertIn("DOSYA=kapali", text)
        self.assertNotIn(self.SECRET, text)
        self.assertNotIn(self.FILE_TEXT, text)


class WorkerScriptsUseTheSandboxTest(unittest.TestCase):
    """main.py ve examiner_5.py (pdf2image gerektirdikleri için burada içe aktarılmıyor) derleyiciye
    os.environ'u geçirmemeli ve latex_security'yi kullanmalı."""

    def test_run_latex_uses_latex_security(self):
        for name in ("main.py", "examiner_5.py"):
            source = (ROOT / name).read_text(encoding="utf-8")
            body = source[source.index("def run_latex("):source.index("def log_attempt(")]
            self.assertNotRegex(body, r"\*\*os\.environ", name)
            self.assertIn("latex_security.compile_env(work_dir)", body, name)
            self.assertIn("latex_security.compile_command(", body, name)
            self.assertIn("latex_security.forbidden_commands(content)", body, name)
            engine = source[source.index("def get_latex_engine("):source.index("def tool_version(")]
            self.assertIn("latex_security.choose_engine()", engine, name)
            self.assertIsNone(re.search(r'for engine in \("lualatex"', engine), name)


if __name__ == "__main__":
    unittest.main()
