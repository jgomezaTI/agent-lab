from __future__ import annotations

from pathlib import Path
import subprocess
import sys
import tempfile
import time

from backend.app.agents.ports import SandboxResult
from backend.app.audit.events import redact_text
from backend.app.orchestration.models import validate_relative_file_map

MAX_OUTPUT_CHARS = 8000


class SubprocessSandboxRunner:
    """Isolated local unittest runner using Python isolated mode (-I) and scrubbed env."""

    def __init__(self, *, max_output_chars: int = MAX_OUTPUT_CHARS) -> None:
        self.max_output_chars = max_output_chars

    def _cap_and_redact(self, text: str) -> str:
        redacted = redact_text(text)
        if len(redacted) <= self.max_output_chars:
            return redacted
        return redacted[: self.max_output_chars] + "\n...[truncated]"

    def run_tests(
        self,
        *,
        source_files: dict[str, str],
        test_files: dict[str, str],
        timeout_seconds: float,
    ) -> SandboxResult:
        if timeout_seconds <= 0:
            raise ValueError("timeout_seconds must be > 0")
        validate_relative_file_map(source_files, "source_files")
        validate_relative_file_map(test_files, "test_files")

        started = time.monotonic()
        with tempfile.TemporaryDirectory(prefix="agentlab_sandbox_") as tmp_dir:
            root = Path(tmp_dir)
            for rel_path, content in {**source_files, **test_files}.items():
                target = (root / rel_path).resolve()
                if not str(target).startswith(str(root.resolve())):
                    raise ValueError(f"sandbox path escapes root: {rel_path!r}")
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text(content, encoding="utf-8")

            scrubbed_env = {
                "PYTHONDONTWRITEBYTECODE": "1",
                "PYTHONNOUSERSITE": "1",
                "LANG": "C.UTF-8",
            }
            # Note: -I isolates Python from user site-packages and PYTHONPATH;
            # add cwd explicitly via -c so unittest imports files only from tmp_dir.
            runner_code = (
                "import sys, unittest; "
                "sys.path.insert(0, '.'); "
                "suite = unittest.defaultTestLoader.discover('.', pattern='test_*.py'); "
                "res = unittest.TextTestRunner(verbosity=2).run(suite); "
                "sys.exit(0 if res.wasSuccessful() and res.testsRun > 0 else 1)"
            )
            try:
                completed = subprocess.run(
                    [sys.executable, "-I", "-c", runner_code],
                    cwd=str(root),
                    env=scrubbed_env,
                    capture_output=True,
                    text=True,
                    timeout=timeout_seconds,
                    check=False,
                )
                duration_ms = round((time.monotonic() - started) * 1000.0, 2)
                return SandboxResult(
                    passed=completed.returncode == 0,
                    returncode=completed.returncode,
                    stdout=self._cap_and_redact(completed.stdout or ""),
                    stderr=self._cap_and_redact(completed.stderr or ""),
                    timed_out=False,
                    duration_ms=duration_ms,
                )
            except subprocess.TimeoutExpired as exc:
                duration_ms = round((time.monotonic() - started) * 1000.0, 2)
                raw_out = exc.stdout.decode("utf-8", errors="replace") if isinstance(exc.stdout, bytes) else (exc.stdout or "")
                raw_err = exc.stderr.decode("utf-8", errors="replace") if isinstance(exc.stderr, bytes) else (exc.stderr or "")
                return SandboxResult(
                    passed=False,
                    returncode=124,
                    stdout=self._cap_and_redact(raw_out),
                    stderr=self._cap_and_redact(f"sandbox execution timed out after {timeout_seconds}s\n{raw_err}"),
                    timed_out=True,
                    duration_ms=duration_ms,
                )
