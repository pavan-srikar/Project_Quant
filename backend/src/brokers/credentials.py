"""Encrypted broker credential store using a host 0600 master keyfile outside the repo."""

from __future__ import annotations

import base64
import hashlib
import json
import os
import stat
import uuid
from pathlib import Path

from cryptography.fernet import Fernet
from sqlalchemy.orm import Session

from quant_engine.db.models import BrokerCredentialRow

DEFAULT_KEY_FILE = Path.home() / ".config" / "project_quant" / "master.key"


def _resolve_key_bytes() -> tuple[bytes, str]:
    """Load symmetric Fernet key from env (tests) or 0600 keyfile outside the repo."""
    env_key = os.getenv("QUANT_MASTER_KEY")
    if env_key:
        digest = hashlib.sha256(env_key.encode("utf-8")).digest()
        return base64.urlsafe_b64encode(digest), "env-key"

    key_path = Path(os.getenv("QUANT_MASTER_KEY_FILE", str(DEFAULT_KEY_FILE)))
    if not key_path.exists():
        key_path.parent.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(key_path.parent, 0o700)
        except OSError:
            pass
        generated = Fernet.generate_key()
        fd = os.open(key_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as handle:
            handle.write(generated)
        os.chmod(key_path, stat.S_IRUSR | stat.S_IWUSR)
        return generated, f"file:{key_path.name}"

    raw = key_path.read_bytes().strip()
    return raw, f"file:{key_path.name}"


def encrypt_credentials(api_key: str, api_secret: str) -> tuple[str, str]:
    """Encrypt API key & secret into a Fernet token plus key_id."""
    key_bytes, key_id = _resolve_key_bytes()
    token = Fernet(key_bytes).encrypt(
        json.dumps({"api_key": api_key, "api_secret": api_secret}).encode("utf-8")
    )
    return token.decode("utf-8"), key_id


def decrypt_credentials(encrypted_payload: str) -> tuple[str, str]:
    """Decrypt Fernet payload into (api_key, api_secret)."""
    key_bytes, _ = _resolve_key_bytes()
    raw = Fernet(key_bytes).decrypt(encrypted_payload.encode("utf-8"))
    data = json.loads(raw.decode("utf-8"))
    return str(data["api_key"]), str(data["api_secret"])


def mask_api_key(api_key: str) -> str:
    if len(api_key) <= 8:
        return "****"
    return f"{api_key[:4]}...{api_key[-4:]}"


def store_broker_credential(
    session: Session,
    *,
    venue: str,
    label: str,
    api_key: str,
    api_secret: str,
) -> BrokerCredentialRow:
    token, key_id = encrypt_credentials(api_key.strip(), api_secret.strip())
    row = BrokerCredentialRow(
        id=str(uuid.uuid4()),
        venue=venue,
        label=label.strip() or f"{venue}:{mask_api_key(api_key)}",
        encrypted_payload=token,
        key_id=key_id,
    )
    session.add(row)
    session.commit()
    session.refresh(row)
    return row
