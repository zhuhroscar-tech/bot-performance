"""Refuse to publish anything that looks like a credential.

Checks every file git would push (tracked + staged) for:
  * the literal values found in the bots' .env files (compared in memory, never printed)
  * private-key blocks, GitHub/AWS/OpenAI-style tokens, wallet addresses, UUIDs (Kalshi key IDs)
  * forbidden paths: .env files, key files, anything under local/

Exit code 0 = clean, 1 = something found (only the file name and rule are printed).
Used by export.py before every push and installed as the repo's pre-push hook.
"""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ENV_FILES = [Path(r"C:\Kalshi Trading\.env"), Path(r"C:\polymarket\.env")]

PATTERNS = {
    "private key block": re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    "github token": re.compile(r"\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}"),
    "aws key": re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
    "api token": re.compile(r"\bsk-[A-Za-z0-9_-]{20,}"),
    "telegram token": re.compile(r"\b\d{8,10}:[A-Za-z0-9_-]{35}\b"),
    "wallet address": re.compile(r"\b0x[0-9a-fA-F]{40}\b"),
    "uuid / key id": re.compile(r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b"),
    "env assignment": re.compile(r"(KALSHI_[A-Z_]*KEY[A-Z_]*|POLYMARKET_(KEY_ID|SECRET_KEY)|TELEGRAM_[A-Z_]+)\s*=\s*\S{6,}"),
}
BAD_PATH = re.compile(r"(^|/)(\.env(\..*)?|.*\.pem|.*\.key|id_rsa.*|id_ed25519.*|deploy_key.*)$|^local/", re.I)


def secret_values() -> list[str]:
    vals = []
    for p in ENV_FILES:
        try:
            for line in p.read_text(encoding="utf-8", errors="ignore").splitlines():
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                v = line.split("=", 1)[1].strip().strip("'\"")
                if len(v) >= 8:
                    vals.append(v)
                    if Path(v).suffix.lower() in (".pem", ".key") and Path(v).exists():
                        body = Path(v).read_text(errors="ignore")
                        vals += [ln for ln in body.splitlines() if len(ln) >= 20 and "-----" not in ln]
        except OSError:
            pass
    return vals


def files_to_check() -> list[str]:
    out = subprocess.run(["git", "ls-files", "-c", "-o", "--exclude-standard"], cwd=ROOT,
                         capture_output=True, text=True, check=True).stdout
    return [f for f in out.splitlines() if f]


def scan() -> list[str]:
    problems, values = [], secret_values()
    for rel in files_to_check():
        if BAD_PATH.search(rel.replace("\\", "/")):
            problems.append(f"{rel}: forbidden path")
            continue
        path = ROOT / rel
        try:
            text = path.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue
        for name, rx in PATTERNS.items():
            if rx.search(text):
                problems.append(f"{rel}: {name}")
        if any(v in text for v in values):
            problems.append(f"{rel}: contains a value from a bot .env file")
    return problems


if __name__ == "__main__":
    found = scan()
    for p in found:
        print("SECRET SCAN:", p)
    print("secret scan:", "FAILED" if found else "clean")
    sys.exit(1 if found else 0)
