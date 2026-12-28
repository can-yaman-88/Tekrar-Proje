#!/usr/bin/env python3
"""Rondelet <-> local Notes bidirectional sync client (Python 3 stdlib only).

Syncs:
  - Bidirectional: `memory/**/*.md` and `_Genel/**/*.md` between Rondelet's
    `agent_files` and the local Notes root (default `~/İndirilenler/Notlar`).
  - One-way (Rondelet -> local): library PDFs into `<root>/<DERS>/Notlar/` or
    `<root>/<DERS>/Sınavlar/` (for exam/past_exam/answer_key roles).

Safety invariants:
  - Never deletes files on either side.
  - Refuses to run unless the token file has strict 0600 permissions.
  - Never writes outside the configured Notes root (`Path.resolve()` containment).
  - On two-sided conflict, writes the server version to the original path and
    saves the local version to `<stem> (çakışma YYYY-MM-DD HHMM).md` both
    locally and on Rondelet.
  - Exits cleanly (code 0, silent) when offline or unreachable.
"""

from __future__ import annotations

import argparse
import dataclasses
import datetime
import hashlib
import json
import os
import re
import socket
import stat
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Callable, Protocol

DEFAULT_ROOT = "~/İndirilenler/Notlar"
DEFAULT_CONFIG_PATH = "~/.config/tekrar-sync/config.json"
DEFAULT_TOKEN_PATH = "~/.config/tekrar-sync/token"
DEFAULT_STATE_DIR = "~/.local/state/tekrar-sync"

MAX_AGENT_FILE_BYTES = 524_288
SYNC_PREFIXES = ("memory/", "_Genel/")
EXAM_ROLES = frozenset({"past_exam", "answer_key"})
TOKEN_RE = re.compile(r"^tsync_[0-9a-f]{64}$")
CONTROL_CHAR_RE = re.compile(r"[\x00-\x1f\x7f]")
CONFLICT_RE = re.compile(r"\(çakışma \d{4}-\d{2}-\d{2} \d{4}(?:-\d+)?\)\.[^/]+$", re.IGNORECASE)


class SyncError(Exception):
    """Non-network operational error (invalid config, bad token, HTTP 4xx/5xx)."""


class TokenPermissionError(SyncError):
    """Raised when the token file is missing or does not have 0600 permissions."""


class OfflineError(Exception):
    """Raised when the server cannot be reached (DNS, offline, timeout)."""


class VersionConflictError(Exception):
    """Raised on HTTP 409 VERSION_CONFLICT from PUT /file."""

    def __init__(self, path: str, current_version: int, current_content: str, sha256: str) -> None:
        super().__init__(f"VERSION_CONFLICT on {path} (v{current_version})")
        self.path = path
        self.current_version = current_version
        self.current_content = current_content
        self.sha256 = sha256


@dataclasses.dataclass(frozen=True)
class SyncConfig:
    root: Path
    server_url: str
    course_dirs: dict[str, str]
    timeout_seconds: float = 20.0


@dataclasses.dataclass
class SyncSummary:
    pulled_files: list[str] = dataclasses.field(default_factory=list)
    pushed_files: list[str] = dataclasses.field(default_factory=list)
    conflicts: list[dict[str, str]] = dataclasses.field(default_factory=list)
    downloaded_pdfs: list[str] = dataclasses.field(default_factory=list)
    skipped_files: int = 0
    offline: bool = False
    dry_run: bool = False


class SyncClientProtocol(Protocol):
    def get_manifest(self) -> dict[str, Any]: ...
    def get_file(self, path: str) -> dict[str, Any]: ...
    def put_file(self, path: str, content: str, if_version: int | str) -> dict[str, Any]: ...
    def list_library_pdfs(self) -> list[dict[str, Any]]: ...
    def download_library_pdf(self, pdf_id: str) -> bytes: ...
    def send_heartbeat(self, synced_at: str, conflicts: list[dict[str, str]]) -> dict[str, Any]: ...


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_text(text: str) -> str:
    return sha256_bytes(text.encode("utf-8"))


def read_token_strict(token_path: Path) -> str:
    """Reads the sync token file, refusing to proceed unless its mode is 0600."""
    resolved = token_path.expanduser()
    if not resolved.exists():
        raise TokenPermissionError(f"Jeton dosyası bulunamadı: {resolved}")
    if resolved.is_symlink():
        raise TokenPermissionError(f"Jeton dosyası sembolik bağ olamaz: {resolved}")
    st = resolved.stat()
    if not stat.S_ISREG(st.st_mode):
        raise TokenPermissionError(f"Jeton dosyası normal bir dosya olmalıdır: {resolved}")
    mode = stat.S_IMODE(st.st_mode)
    if mode != 0o600:
        raise TokenPermissionError(
            f"Jeton dosyası izinleri {oct(mode)}; güvenlik için tam 0600 olmalıdır "
            f"(çalıştır: chmod 600 {resolved})."
        )
    token = resolved.read_text(encoding="utf-8").strip()
    if not TOKEN_RE.match(token):
        raise SyncError("Jeton biçimi geçersiz (tsync_<64 onaltılık hane> beklenir).")
    return token


LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


def check_server_url(server_url: str) -> None:
    """The token travels in every request: https only, plain http just for a server on this machine."""
    parsed = urllib.parse.urlsplit(server_url)
    if parsed.scheme == "https" and parsed.hostname:
        return
    if parsed.scheme == "http" and (parsed.hostname or "") in LOCAL_HOSTS:
        return
    raise SyncError("config.json içindeki `server_url` https:// ile başlamalı (http yalnız bu bilgisayardaki sunucu için).")


def save_token(token_path: Path, token: str) -> Path:
    """Writes the token file with mode 0600 from the start (never readable by others, not even briefly)."""
    token = token.strip()
    if not TOKEN_RE.match(token):
        raise SyncError("Jeton biçimi geçersiz (tsync_<64 onaltılık hane> beklenir).")
    resolved = token_path.expanduser()
    resolved.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    tmp = resolved.with_name(f".{resolved.name}.{os.getpid()}.tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        os.fchmod(fd, 0o600)
        os.write(fd, (token + "\n").encode("utf-8"))
    finally:
        os.close(fd)
    os.replace(tmp, resolved)
    return resolved


def write_default_config(config_path: Path, server_url: str) -> Path | None:
    """Writes config.json once (root ~/İndirilenler/Notlar); an existing file is left as it is."""
    check_server_url(server_url.strip().rstrip("/"))
    resolved = config_path.expanduser()
    if resolved.exists():
        return None
    resolved.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    body = {"root": DEFAULT_ROOT, "server_url": server_url.strip().rstrip("/"), "course_dirs": {}}
    resolved.write_text(json.dumps(body, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return resolved


def setup(args: argparse.Namespace) -> int:
    """`--setup`: asks for the token without echoing it, saves it 0600 and writes config.json if missing."""
    import getpass

    try:
        if sys.stdin.isatty():
            token = getpass.getpass("Rondelet'teki eşitleme jetonunu yapıştır (görünmez): ")
        else:
            token = sys.stdin.readline()
        saved = save_token(Path(args.token_file), token)
        print(f"Jeton kaydedildi (izin 600): {saved}")
        if args.server_url:
            written = write_default_config(Path(args.config), args.server_url)
            if written:
                print(f"Ayar dosyası yazıldı: {written}")
            else:
                print(f"Ayar dosyası zaten var, dokunulmadı: {Path(args.config).expanduser()}")
    except SyncError as exc:
        print(f"tekrar-sync hata: {exc}", file=sys.stderr)
        return 1
    return 0


def load_config(config_path: Path) -> SyncConfig:
    resolved = config_path.expanduser()
    if not resolved.exists():
        raise SyncError(f"Ayar dosyası bulunamadı: {resolved}")
    try:
        raw = json.loads(resolved.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise SyncError(f"Ayar dosyası okunamadı: {exc}") from exc
    if not isinstance(raw, dict):
        raise SyncError("Ayar dosyası bir JSON nesnesi olmalıdır.")
    server_url = str(raw.get("server_url") or "").strip().rstrip("/")
    check_server_url(server_url)
    root_raw = str(raw.get("root") or DEFAULT_ROOT).strip()
    root = Path(root_raw).expanduser().resolve()
    course_dirs_raw = raw.get("course_dirs") or {}
    if not isinstance(course_dirs_raw, dict):
        raise SyncError("`course_dirs` bir nesne olmalıdır.")
    course_dirs = {str(k): str(v) for k, v in course_dirs_raw.items() if str(k).strip() and str(v).strip()}
    timeout = float(raw.get("timeout_seconds") or 20.0)
    return SyncConfig(root=root, server_url=server_url, course_dirs=course_dirs, timeout_seconds=max(3.0, timeout))


def validate_relative_path(rel_path: str) -> str:
    """Validates a relative POSIX path so it cannot escape the Notes root."""
    if not isinstance(rel_path, str) or not rel_path or rel_path != rel_path.strip():
        raise SyncError(f"Geçersiz göreli yol: {rel_path!r}")
    if len(rel_path) > 240:
        raise SyncError(f"Dosya yolu çok uzun: {rel_path!r}")
    if CONTROL_CHAR_RE.search(rel_path):
        raise SyncError(f"Dosya yolunda kontrol karakteri var: {rel_path!r}")
    if "\\" in rel_path or rel_path.startswith("/") or rel_path.endswith("/") or "//" in rel_path:
        raise SyncError(f"Geçersiz yol ayırıcı: {rel_path!r}")
    if re.match(r"^[a-zA-Z]:", rel_path):
        raise SyncError(f"Mutlak sürücü yolu yasak: {rel_path!r}")
    parts = rel_path.split("/")
    for part in parts:
        if part in ("", ".", ".."):
            raise SyncError(f"Üst klasör referansı yasak: {rel_path!r}")
    return rel_path


def safe_local_path(root: Path, rel_path: str) -> Path:
    """Resolves `rel_path` strictly inside `root`, rejecting traversal and escaping symlinks."""
    clean = validate_relative_path(rel_path)
    root_resolved = root.resolve()
    candidate = root_resolved.joinpath(*clean.split("/"))
    # Reject any existing symlink component inside root that points outside root.
    cur = root_resolved
    for part in clean.split("/"):
        cur = cur / part
        if cur.is_symlink():
            target = cur.resolve()
            if not target.is_relative_to(root_resolved):
                raise SyncError(f"Kök klasör dışına çıkan sembolik bağ yasak: {rel_path}")
    resolved = candidate.resolve()
    if resolved == root_resolved or not resolved.is_relative_to(root_resolved):
        raise SyncError(f"Yol Notlar kökünün dışına çıkıyor: {rel_path}")
    return resolved


def is_bidirectional_path(rel_path: str) -> bool:
    return any(rel_path.startswith(prefix) for prefix in SYNC_PREFIXES)


def sanitize_folder_segment(raw: str) -> str:
    cleaned = re.sub(r'[/\\:*?"<>|\x00-\x1f\x7f]+', " ", raw).strip()
    cleaned = re.sub(r"\s+", "_", cleaned)
    cleaned = re.sub(r"_+", "_", cleaned).strip("._-")
    return cleaned or "_Genel"


def sanitize_pdf_filename(title: str) -> str:
    base = re.sub(r'[/\\:*?"<>|\x00-\x1f\x7f]+', " ", title).strip()
    base = re.sub(r"\s+", "_", base)
    base = re.sub(r"_+", "_", base).strip("._-")
    if not base:
        base = "Belge"
    if not base.lower().endswith(".pdf"):
        base = f"{base}.pdf"
    return base[:160]


def pdf_relative_target(pdf_meta: dict[str, Any], course_dirs: dict[str, str]) -> str:
    """Computes `Notlar/<DERS>/Notlar/<ad>.pdf` or `<DERS>/Sınavlar/<ad>.pdf` relative to root."""
    course_code = (pdf_meta.get("courseCode") or "").strip()
    course_name = (pdf_meta.get("courseName") or "").strip()
    course_dir = (
        course_dirs.get(course_code)
        or course_dirs.get(course_code.replace(" ", ""))
        or course_dirs.get(course_name)
        or (sanitize_folder_segment(course_code.replace(" ", "")) if course_code else "")
        or (sanitize_folder_segment(course_name) if course_name else "")
        or "_Genel"
    )
    course_dir = sanitize_folder_segment(course_dir)
    role = str(pdf_meta.get("fileRole") or "other").strip().lower()
    category = str(pdf_meta.get("category") or "other").strip().lower()
    subfolder = "Sınavlar" if (role in EXAM_ROLES or category == "exam") else "Notlar"
    filename = sanitize_pdf_filename(str(pdf_meta.get("title") or "Belge.pdf"))
    return f"{course_dir}/{subfolder}/{filename}"


def make_conflict_path(
    rel_path: str,
    now: datetime.datetime,
    taken: set[str],
    root: Path,
) -> str:
    """Builds `<dir>/<stem> (çakışma YYYY-MM-DD HHMM)<ext>`, avoiding collisions."""
    p = Path(rel_path)
    parent = "" if str(p.parent) == "." else f"{p.parent.as_posix()}/"
    stem = p.stem
    suffix = p.suffix or ".md"
    stamp = now.strftime("%Y-%m-%d %H%M")
    candidate = f"{parent}{stem} (çakışma {stamp}){suffix}"
    counter = 2
    while candidate in taken or safe_local_path(root, candidate).exists():
        candidate = f"{parent}{stem} (çakışma {stamp}-{counter}){suffix}"
        counter += 1
    return candidate


def atomic_write_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.tekrar-sync.tmp")
    tmp.write_bytes(data)
    os.replace(tmp, path)


def atomic_write_text(path: Path, text: str) -> None:
    atomic_write_bytes(path, text.encode("utf-8"))


def load_state(state_dir: Path) -> dict[str, Any]:
    state_file = state_dir.expanduser() / "state.json"
    if not state_file.exists():
        return {"files": {}, "pdfs": {}, "last_sync_at": None}
    try:
        raw = json.loads(state_file.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            return {
                "files": raw.get("files") if isinstance(raw.get("files"), dict) else {},
                "pdfs": raw.get("pdfs") if isinstance(raw.get("pdfs"), dict) else {},
                "last_sync_at": raw.get("last_sync_at"),
            }
    except (OSError, json.JSONDecodeError):
        pass
    return {"files": {}, "pdfs": {}, "last_sync_at": None}


def save_state(state_dir: Path, state: dict[str, Any]) -> None:
    target = state_dir.expanduser() / "state.json"
    atomic_write_text(target, json.dumps(state, ensure_ascii=False, indent=2) + "\n")


class HttpSyncClient:
    """Minimal stdlib HTTP client for `/functions/v1/agent-sync`."""

    def __init__(self, server_url: str, token: str, timeout: float = 20.0) -> None:
        self._base = server_url.rstrip("/")
        self._token = token
        self._timeout = timeout

    def _request(
        self,
        method: str,
        subpath: str,
        *,
        query: dict[str, str] | None = None,
        json_body: dict[str, Any] | None = None,
        expect_bytes: bool = False,
    ) -> Any:
        url = f"{self._base}{subpath}"
        if query:
            url = f"{url}?{urllib.parse.urlencode(query)}"
        headers = {"Authorization": f"Bearer {self._token}"}
        data: bytes | None = None
        if json_body is not None:
            data = json.dumps(json_body, ensure_ascii=False).encode("utf-8")
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=self._timeout) as resp:
                raw = resp.read()
                if expect_bytes:
                    return raw
                return json.loads(raw.decode("utf-8"))
        except urllib.error.HTTPError as exc:
            body_bytes = exc.read()
            payload: dict[str, Any] = {}
            try:
                payload = json.loads(body_bytes.decode("utf-8"))
            except Exception:
                payload = {}
            err = payload.get("error") if isinstance(payload, dict) else {}
            code = err.get("code") if isinstance(err, dict) else None
            if exc.code == 409 and code == "VERSION_CONFLICT":
                details = err.get("details") if isinstance(err, dict) else {}
                raise VersionConflictError(
                    path=str(details.get("path") or ""),
                    current_version=int(details.get("currentVersion") or 1),
                    current_content=str(details.get("currentContent") or ""),
                    sha256=str(details.get("sha256") or ""),
                ) from exc
            msg = err.get("message") if isinstance(err, dict) else f"HTTP {exc.code}"
            raise SyncError(f"Sunucu hatası ({exc.code}): {msg}") from exc
        except (urllib.error.URLError, TimeoutError, socket.timeout, ConnectionError, OSError) as exc:
            raise OfflineError(str(exc)) from exc

    def get_manifest(self) -> dict[str, Any]:
        return self._request("GET", "/manifest")

    def get_file(self, path: str) -> dict[str, Any]:
        res = self._request("GET", "/file", query={"path": path})
        return res["file"]

    def put_file(self, path: str, content: str, if_version: int | str) -> dict[str, Any]:
        res = self._request("PUT", "/file", json_body={"path": path, "content": content, "ifVersion": if_version})
        return res["file"]

    def list_library_pdfs(self) -> list[dict[str, Any]]:
        res = self._request("GET", "/library-pdfs")
        return list(res.get("files") or [])

    def download_library_pdf(self, pdf_id: str) -> bytes:
        return self._request("GET", f"/library-pdfs/{urllib.parse.quote(pdf_id, safe='')}", expect_bytes=True)

    def send_heartbeat(self, synced_at: str, conflicts: list[dict[str, str]]) -> dict[str, Any]:
        return self._request("POST", "/heartbeat", json_body={"syncedAt": synced_at, "conflicts": conflicts})


def scan_local_markdown(root: Path, prefixes: tuple[str, ...] = SYNC_PREFIXES) -> dict[str, Path]:
    """Discovers `.md` files under the allowed local subdirectories (never follows escaping symlinks)."""
    root_resolved = root.resolve()
    found: dict[str, Path] = {}
    if not root_resolved.exists():
        return found
    for prefix in prefixes:
        folder_name = prefix.rstrip("/")
        base_dir = root_resolved / folder_name
        if not base_dir.exists() or not base_dir.is_dir():
            continue
        if base_dir.is_symlink() and not base_dir.resolve().is_relative_to(root_resolved):
            continue
        for dirpath, dirnames, filenames in os.walk(base_dir, followlinks=False):
            # Skip hidden directories such as .git
            dirnames[:] = sorted(d for d in dirnames if not d.startswith("."))
            for fname in sorted(filenames):
                if fname.startswith(".") or not fname.lower().endswith(".md"):
                    continue
                full = Path(dirpath) / fname
                if full.is_symlink():
                    continue
                rel = full.relative_to(root_resolved).as_posix()
                try:
                    validate_relative_path(rel)
                    resolved = safe_local_path(root_resolved, rel)
                except SyncError:
                    continue
                found[rel] = resolved
    return found


def sync_once(
    config: SyncConfig,
    client: SyncClientProtocol,
    state_dir: Path,
    *,
    dry_run: bool = False,
    seed_prefix: str | None = None,
    now_fn: Callable[[], datetime.datetime] | None = None,
) -> SyncSummary:
    """Runs one full bidirectional sync cycle (or `--seed <dir>` upload)."""
    summary = SyncSummary(dry_run=dry_run)
    now = (now_fn or (lambda: datetime.datetime.now(datetime.timezone.utc)))()
    now_iso = now.astimezone(datetime.timezone.utc).isoformat().replace("+00:00", "Z")
    state = load_state(state_dir)
    file_state: dict[str, dict[str, Any]] = state["files"]
    pdf_state: dict[str, dict[str, Any]] = state["pdfs"]

    try:
        manifest = client.get_manifest()
    except OfflineError:
        summary.offline = True
        return summary

    remote_files: dict[str, dict[str, Any]] = {}
    for entry in manifest.get("files") or []:
        rel = str(entry.get("path") or "")
        if not rel or not is_bidirectional_path(rel):
            continue
        try:
            validate_relative_path(rel)
        except SyncError:
            continue
        remote_files[rel] = entry

    if seed_prefix is not None:
        norm_prefix = seed_prefix.strip().strip("/") + "/"
        if norm_prefix not in SYNC_PREFIXES:
            raise SyncError(f"Desteklenmeyen --seed klasörü: {seed_prefix!r} (izinliler: memory, _Genel)")
        local_map = scan_local_markdown(config.root, (norm_prefix,))
        for rel, local_path in sorted(local_map.items()):
            content = local_path.read_text(encoding="utf-8")
            raw_bytes = content.encode("utf-8")
            if len(raw_bytes) > MAX_AGENT_FILE_BYTES:
                summary.skipped_files += 1
                continue
            local_sha = sha256_bytes(raw_bytes)
            remote = remote_files.get(rel)
            if remote is not None and remote.get("sha256") == local_sha:
                file_state[rel] = {"version": int(remote["version"]), "sha256": local_sha}
                summary.skipped_files += 1
                continue
            if remote is None:
                if not dry_run:
                    try:
                        saved = client.put_file(rel, content, "new")
                        file_state[rel] = {"version": int(saved["version"]), "sha256": saved["sha256"]}
                    except OfflineError:
                        summary.offline = True
                        return summary
                summary.pushed_files.append(rel)
            else:
                # Existing file with different content on seed: resolve via normal conflict-safe push below.
                if not dry_run:
                    try:
                        saved = client.put_file(rel, content, int(remote["version"]))
                        file_state[rel] = {"version": int(saved["version"]), "sha256": saved["sha256"]}
                        summary.pushed_files.append(rel)
                    except VersionConflictError as conflict:
                        _handle_conflict(
                            rel=rel,
                            local_content=content,
                            local_sha=local_sha,
                            server_content=conflict.current_content,
                            server_version=conflict.current_version,
                            server_sha=conflict.sha256,
                            config=config,
                            client=client,
                            file_state=file_state,
                            taken_paths=set(remote_files.keys()) | set(local_map.keys()),
                            now=now,
                            now_iso=now_iso,
                            dry_run=dry_run,
                            summary=summary,
                        )
                    except OfflineError:
                        summary.offline = True
                        return summary
                else:
                    summary.pushed_files.append(rel)

        if not dry_run:
            state["last_sync_at"] = now_iso
            save_state(state_dir, state)
            try:
                client.send_heartbeat(now_iso, summary.conflicts)
            except OfflineError:
                summary.offline = True
        return summary

    # Standard bidirectional sync over `memory/**` and `_Genel/**`
    local_files = scan_local_markdown(config.root, SYNC_PREFIXES)
    all_paths = sorted(set(remote_files.keys()) | set(local_files.keys()))
    taken_paths = set(all_paths)

    for rel in all_paths:
        remote = remote_files.get(rel)
        local_path = local_files.get(rel)
        base = file_state.get(rel) or {}
        base_sha = base.get("sha256")

        if remote is not None and local_path is None:
            # Remote only → pull to local (never delete remote!).
            if dry_run:
                summary.pulled_files.append(rel)
                continue
            try:
                fetched = client.get_file(rel)
            except OfflineError:
                summary.offline = True
                return summary
            target = safe_local_path(config.root, rel)
            atomic_write_text(target, fetched["content"])
            file_state[rel] = {"version": int(fetched["version"]), "sha256": fetched["sha256"]}
            summary.pulled_files.append(rel)
            continue

        if local_path is not None and remote is None:
            # Local only → push to Rondelet (only .md files are in local_files).
            content = local_path.read_text(encoding="utf-8")
            raw_bytes = content.encode("utf-8")
            if len(raw_bytes) > MAX_AGENT_FILE_BYTES:
                summary.skipped_files += 1
                continue
            local_sha = sha256_bytes(raw_bytes)
            # If the file was synced earlier and unchanged locally, it was archived on Rondelet:
            # keep the local copy untouched without deleting it or falsely re-uploading it.
            if base_sha is not None and base_sha == local_sha:
                summary.skipped_files += 1
                continue
            if dry_run:
                summary.pushed_files.append(rel)
                continue
            try:
                saved = client.put_file(rel, content, "new")
                file_state[rel] = {"version": int(saved["version"]), "sha256": saved["sha256"]}
                summary.pushed_files.append(rel)
            except VersionConflictError as conflict:
                _handle_conflict(
                    rel=rel,
                    local_content=content,
                    local_sha=local_sha,
                    server_content=conflict.current_content,
                    server_version=conflict.current_version,
                    server_sha=conflict.sha256,
                    config=config,
                    client=client,
                    file_state=file_state,
                    taken_paths=taken_paths,
                    now=now,
                    now_iso=now_iso,
                    dry_run=dry_run,
                    summary=summary,
                )
            except OfflineError:
                summary.offline = True
                return summary
            continue

        # Both remote and local exist.
        assert remote is not None and local_path is not None
        local_content = local_path.read_text(encoding="utf-8")
        local_bytes = local_content.encode("utf-8")
        local_sha = sha256_bytes(local_bytes)
        remote_sha = str(remote.get("sha256") or "")
        remote_version = int(remote.get("version") or 1)

        if local_sha == remote_sha:
            file_state[rel] = {"version": remote_version, "sha256": remote_sha}
            summary.skipped_files += 1
            continue

        local_changed = base_sha != local_sha
        remote_changed = base_sha != remote_sha

        if remote_changed and not local_changed:
            # Only remote changed → pull to local.
            if dry_run:
                summary.pulled_files.append(rel)
                continue
            try:
                fetched = client.get_file(rel)
            except OfflineError:
                summary.offline = True
                return summary
            target = safe_local_path(config.root, rel)
            atomic_write_text(target, fetched["content"])
            file_state[rel] = {"version": int(fetched["version"]), "sha256": fetched["sha256"]}
            summary.pulled_files.append(rel)
            continue

        if local_changed and not remote_changed:
            # Only local changed → push to Rondelet with ifVersion=remote_version.
            if len(local_bytes) > MAX_AGENT_FILE_BYTES:
                summary.skipped_files += 1
                continue
            if dry_run:
                summary.pushed_files.append(rel)
                continue
            try:
                saved = client.put_file(rel, local_content, remote_version)
                file_state[rel] = {"version": int(saved["version"]), "sha256": saved["sha256"]}
                summary.pushed_files.append(rel)
            except VersionConflictError as conflict:
                _handle_conflict(
                    rel=rel,
                    local_content=local_content,
                    local_sha=local_sha,
                    server_content=conflict.current_content,
                    server_version=conflict.current_version,
                    server_sha=conflict.sha256,
                    config=config,
                    client=client,
                    file_state=file_state,
                    taken_paths=taken_paths,
                    now=now,
                    now_iso=now_iso,
                    dry_run=dry_run,
                    summary=summary,
                )
            except OfflineError:
                summary.offline = True
                return summary
            continue

        # Both sides changed (or diverged without prior state): server wins at `rel`,
        # local version is saved as `<stem> (çakışma YYYY-MM-DD HHMM).md` locally AND on Rondelet.
        try:
            fetched = client.get_file(rel) if not dry_run else {
                "content": "",
                "version": remote_version,
                "sha256": remote_sha,
            }
        except OfflineError:
            summary.offline = True
            return summary
        _handle_conflict(
            rel=rel,
            local_content=local_content,
            local_sha=local_sha,
            server_content=str(fetched["content"]),
            server_version=int(fetched["version"]),
            server_sha=str(fetched["sha256"]),
            config=config,
            client=client,
            file_state=file_state,
            taken_paths=taken_paths,
            now=now,
            now_iso=now_iso,
            dry_run=dry_run,
            summary=summary,
        )

    # One-way Rondelet → local library PDFs
    try:
        pdf_list = client.list_library_pdfs()
    except OfflineError:
        summary.offline = True
        return summary

    for pdf in pdf_list:
        pdf_id = str(pdf.get("id") or "")
        if not pdf_id:
            continue
        rel_pdf = pdf_relative_target(pdf, config.course_dirs)
        target_pdf = safe_local_path(config.root, rel_pdf)
        remote_pdf_sha = pdf.get("sha256")
        known_pdf = pdf_state.get(pdf_id) or {}
        if (
            remote_pdf_sha
            and known_pdf.get("sha256") == remote_pdf_sha
            and target_pdf.exists()
            and sha256_bytes(target_pdf.read_bytes()) == remote_pdf_sha
        ):
            continue
        if dry_run:
            summary.downloaded_pdfs.append(rel_pdf)
            continue
        try:
            pdf_bytes = client.download_library_pdf(pdf_id)
        except OfflineError:
            summary.offline = True
            return summary
        atomic_write_bytes(target_pdf, pdf_bytes)
        pdf_state[pdf_id] = {
            "sha256": remote_pdf_sha or sha256_bytes(pdf_bytes),
            "local_path": rel_pdf,
        }
        summary.downloaded_pdfs.append(rel_pdf)

    if not dry_run:
        state["last_sync_at"] = now_iso
        save_state(state_dir, state)
        try:
            client.send_heartbeat(now_iso, summary.conflicts)
        except OfflineError:
            summary.offline = True

    return summary


def _handle_conflict(
    *,
    rel: str,
    local_content: str,
    local_sha: str,
    server_content: str,
    server_version: int,
    server_sha: str,
    config: SyncConfig,
    client: SyncClientProtocol,
    file_state: dict[str, dict[str, Any]],
    taken_paths: set[str],
    now: datetime.datetime,
    now_iso: str,
    dry_run: bool,
    summary: SyncSummary,
) -> None:
    conflict_rel = make_conflict_path(rel, now, taken_paths, config.root)
    taken_paths.add(conflict_rel)
    record = {"path": rel, "conflictPath": conflict_rel, "at": now_iso}
    summary.conflicts.append(record)
    if dry_run:
        return
    # 1. Server version lands on the original path locally.
    target = safe_local_path(config.root, rel)
    atomic_write_text(target, server_content)
    file_state[rel] = {"version": server_version, "sha256": server_sha}

    # 2. Local version is preserved in `<stem> (çakışma YYYY-MM-DD HHMM).md` locally AND on Rondelet.
    conflict_target = safe_local_path(config.root, conflict_rel)
    atomic_write_text(conflict_target, local_content)
    if len(local_content.encode("utf-8")) <= MAX_AGENT_FILE_BYTES:
        saved = client.put_file(conflict_rel, local_content, "new")
        file_state[conflict_rel] = {"version": int(saved["version"]), "sha256": saved["sha256"]}


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Rondelet <-> yerel Notlar iki yönlü eşitleyici")
    parser.add_argument("--once", action="store_true", help="Tek eşitleme turu çalıştırıp çık (varsayılan).")
    parser.add_argument(
        "--seed",
        metavar="DIR",
        default=None,
        help="Belirtilen yerel klasörü (örn. memory) Rondelet'e yükle.",
    )
    parser.add_argument("--dry-run", action="store_true", help="Hiçbir dosya yazmadan yapılacakları göster.")
    parser.add_argument("--config", default=DEFAULT_CONFIG_PATH, help="config.json yolu.")
    parser.add_argument("--token-file", default=DEFAULT_TOKEN_PATH, help="0600 izinli jeton dosyası yolu.")
    parser.add_argument("--state-dir", default=DEFAULT_STATE_DIR, help="Durum klasörü yolu.")
    parser.add_argument("--verbose", action="store_true", help="Ayrıntılı çıktı yazdır.")
    parser.add_argument(
        "--setup",
        action="store_true",
        help="Jetonu görünmeden sor, 0600 izinle kaydet; --server-url verilirse config.json'u da yaz.",
    )
    parser.add_argument("--server-url", default=None, help="--setup ile: agent-sync adresi (https://…/functions/v1/agent-sync).")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_arg_parser().parse_args(argv)
    if args.setup:
        return setup(args)
    try:
        token = read_token_strict(Path(args.token_file))
        config = load_config(Path(args.config))
        client = HttpSyncClient(config.server_url, token, timeout=config.timeout_seconds)
        summary = sync_once(
            config,
            client,
            Path(args.state_dir),
            dry_run=args.dry_run,
            seed_prefix=args.seed,
        )
    except OfflineError:
        # Offline: exit silently with code 0 so systemd timer never raises noisy alerts.
        return 0
    except SyncError as exc:
        print(f"tekrar-sync hata: {exc}", file=sys.stderr)
        return 1

    if summary.offline:
        return 0

    if args.verbose or args.dry_run:
        prefix = "[dry-run] " if args.dry_run else ""
        print(
            f"{prefix}indirilen={len(summary.pulled_files)} "
            f"yüklenen={len(summary.pushed_files)} "
            f"çakışma={len(summary.conflicts)} "
            f"pdf={len(summary.downloaded_pdfs)} "
            f"atlanan={summary.skipped_files}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
