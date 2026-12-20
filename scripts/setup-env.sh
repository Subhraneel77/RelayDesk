#!/usr/bin/env bash

set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
env_file="$repo_root/.env"

python3 - "$env_file" <<'PY'
import secrets
import sys
from pathlib import Path

env_file = Path(sys.argv[1])
existing = env_file.read_text(encoding="utf-8") if env_file.exists() else ""
lines = existing.splitlines()

values = {}
for line in lines:
    stripped = line.strip()
    if not stripped or stripped.startswith("#") or "=" not in stripped:
        continue
    key, value = stripped.split("=", 1)
    values[key.strip()] = value.strip()

updates = {
    "POSTGRES_PASSWORD": secrets.token_urlsafe(32),
    "JWT_SECRET": secrets.token_urlsafe(48),
}

changed = False
for key, generated in updates.items():
    if values.get(key):
        continue

    for index, line in enumerate(lines):
        stripped = line.strip()
        if stripped.startswith("#") or "=" not in stripped:
            continue
        existing_key = stripped.split("=", 1)[0].strip()
        if existing_key == key:
            lines[index] = f"{key}={generated}"
            changed = True
            break
    else:
        lines.append(f"{key}={generated}")
        changed = True

if changed or not env_file.exists():
    env_file.write_text("\n".join(lines).rstrip() + "\n", encoding="utf-8")
    env_file.chmod(0o600)
PY

echo "Development environment is configured in $env_file"
