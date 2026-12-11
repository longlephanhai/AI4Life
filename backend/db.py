"""
db.py
-----
Quản lý kết nối MongoDB Atlas (PyMongo) và khởi tạo index cho các collection:
- staff_users
- counters
- patient_sessions
- session_messages
- session_events

Hỗ trợ đọc `MONGODB_URL` (hoặc `MONGODB_URI`) từ os.environ hoặc file `.env`.
Nếu chưa cấu hình URL, hệ thống vẫn khởi động được ở chế độ in-memory fallback
và báo trạng thái rõ ràng qua `/health`.
"""

import logging
import os
from pathlib import Path
from typing import Any, Dict, Optional

from pymongo import ASCENDING, DESCENDING, MongoClient
from pymongo.database import Database
from pymongo.errors import PyMongoError

logger = logging.getLogger("signbridge.db")

BASE_DIR = Path(__file__).resolve().parent.parent
ENV_CANDIDATES = [
    Path(__file__).resolve().parent / ".env",
    BASE_DIR / ".env",
]
PLACEHOLDER_URLS = {
    "",
    "your_mongodb_url_here",
    "paste_your_mongodb_url_here",
}

_client: Optional[MongoClient] = None
_db: Optional[Database] = None
_last_error: Optional[str] = None
_initialized: bool = False


def _read_env_file(path: Path) -> Dict[str, str]:
    values: Dict[str, str] = {}
    if not path.exists():
        return values
    try:
        for raw_line in path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k:
                values[k] = v
    except Exception as exc:
        logger.warning("Không đọc được file env %s: %s", path, exc)
    return values


def get_env_value(key: str, default: str = "") -> str:
    merged: Dict[str, str] = {}
    for env_path in reversed(ENV_CANDIDATES):
        merged.update(_read_env_file(env_path))
    val = os.environ.get(key)
    if val is None or val == "":
        val = merged.get(key, default)
    return (val or default).strip()


def get_mongo_url() -> str:
    for key in ("MONGODB_URL", "MONGODB_URI"):
        val = get_env_value(key, "")
        if val and val not in PLACEHOLDER_URLS:
            return val
    return ""


def get_mongo_db_name() -> str:
    return get_env_value("MONGODB_DB_NAME", "signbridge_ai") or "signbridge_ai"


def _ensure_indexes(db: Database) -> None:
    db.staff_users.create_index([("username", ASCENDING)], unique=True)
    try:
        db.staff_users.drop_index("email_1")
    except Exception:
        pass
    db.staff_users.create_index([("is_active", ASCENDING), ("role", ASCENDING)])

    db.patient_sessions.create_index(
        [("session_date", ASCENDING), ("ticket_number", ASCENDING)],
        unique=True,
    )
    db.patient_sessions.create_index(
        [("session_status", ASCENDING), ("is_emergency", DESCENDING), ("created_at_ts", ASCENDING)]
    )
    db.patient_sessions.create_index(
        [("assigned_staff_id", ASCENDING), ("session_status", ASCENDING)]
    )

    db.session_messages.create_index(
        [("session_id", ASCENDING), ("seq", ASCENDING)],
        unique=True,
    )
    db.session_messages.create_index([("ticket_number", ASCENDING), ("created_at_ts", ASCENDING)])

    db.session_events.create_index([("session_id", ASCENDING), ("created_at_ts", ASCENDING)])

    db.kiosk_devices.create_index([("kiosk_id", ASCENDING)], unique=True)


def init_db(force_reconnect: bool = False) -> Optional[Database]:
    global _client, _db, _last_error, _initialized

    if _initialized and not force_reconnect:
        return _db

    _initialized = True
    url = get_mongo_url()
    if not url:
        _db = None
        _last_error = "Chưa cấu hình MONGODB_URL trong backend/.env (đang dùng bộ nhớ tạm in-memory)."
        logger.warning("[DB] %s", _last_error)
        return None

    db_name = get_mongo_db_name()
    try:
        client = MongoClient(
            url,
            serverSelectionTimeoutMS=5000,
            connectTimeoutMS=5000,
            socketTimeoutMS=10000,
        )
        client.admin.command("ping")
        db = client[db_name]
        _ensure_indexes(db)
        _client = client
        _db = db
        _last_error = None
        logger.info("[DB] Đã kết nối MongoDB Atlas thành công (database=%s).", db_name)
        return _db
    except PyMongoError as exc:
        _client = None
        _db = None
        _last_error = f"Lỗi kết nối MongoDB Atlas: {exc}"
        logger.error("[DB] %s", _last_error)
        return None
    except Exception as exc:
        _client = None
        _db = None
        _last_error = f"Lỗi khởi tạo MongoDB: {exc}"
        logger.error("[DB] %s", _last_error)
        return None


def get_db() -> Optional[Database]:
    if not _initialized:
        return init_db()
    return _db


def close_db() -> None:
    global _client, _db, _initialized
    if _client is not None:
        try:
            _client.close()
        except Exception:
            pass
    _client = None
    _db = None
    _initialized = False


def get_db_status() -> Dict[str, Any]:
    url = get_mongo_url()
    db = get_db()
    return {
        "configured": bool(url),
        "connected": db is not None,
        "mode": "mongodb" if db is not None else "in_memory_fallback",
        "db_name": get_mongo_db_name() if url else None,
        "error": _last_error,
    }

