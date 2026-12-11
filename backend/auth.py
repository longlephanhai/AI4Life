"""
auth.py
-------
Xác thực JWT và quản lý tài khoản nhân viên tiếp nhận / bác sĩ (`staff_users`).
Hỗ trợ lưu trữ trên MongoDB Atlas và fallback in-memory khi chưa cấu hình MONGODB_URL.
"""

from datetime import datetime, timedelta, timezone
import logging
import secrets
from typing import Any, Dict, List, Optional

import bcrypt
import jwt
from bson import ObjectId
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pymongo.errors import DuplicateKeyError

from db import get_db, get_env_value

logger = logging.getLogger("signbridge.auth")

security = HTTPBearer(auto_error=False)

_RUNTIME_FALLBACK_SECRET = secrets.token_urlsafe(32)
_MEM_STAFF: Dict[str, Dict[str, Any]] = {}
_MEM_STAFF_SEEDED = False

DEFAULT_SEED_STAFF = [
    {
        "username": "tieptan1",
        "password": "123456",
        "full_name": "NV. Minh Anh",
        "role": "receptionist",
        "default_room": "Quầy Tiếp Nhận 1",
    },
    {
        "username": "tieptan2",
        "password": "123456",
        "full_name": "NV. Thu Hà",
        "role": "receptionist",
        "default_room": "Quầy Tiếp Nhận 2",
    },
    {
        "username": "bacsi1",
        "password": "123456",
        "full_name": "BS. Hoàng Nam",
        "role": "clinician",
        "default_room": "Phòng Khám Nội 1 - Tầng 1",
    },
    {
        "username": "admin",
        "password": "Admin@123",
        "full_name": "Quản Trị Điều Phối",
        "role": "admin",
        "default_room": "Bàn Điều Phối Chung",
    },
]


def _jwt_secret() -> str:
    secret = get_env_value("JWT_SECRET", "")
    return secret or _RUNTIME_FALLBACK_SECRET


def _jwt_expire_hours() -> int:
    raw = get_env_value("JWT_EXPIRE_HOURS", "12")
    try:
        return max(1, int(raw))
    except ValueError:
        return 12


def hash_password(password: str) -> str:
    salt = bcrypt.gensalt(rounds=10)
    return bcrypt.hashpw(password.encode("utf-8"), salt).decode("utf-8")


def verify_password(plain_password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(plain_password.encode("utf-8"), password_hash.encode("utf-8"))
    except Exception:
        return False


def serialize_staff(doc: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": str(doc["_id"]),
        "username": doc["username"],
        "full_name": doc["full_name"],
        "role": doc.get("role", "receptionist"),
        "default_room": doc.get("default_room") or "Quầy Tiếp Nhận 1",
        "is_active": bool(doc.get("is_active", True)),
        "last_login_at": doc.get("last_login_at"),
    }


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def seed_default_staff() -> None:
    global _MEM_STAFF_SEEDED
    db = get_db()
    if db is not None:
        if db.staff_users.count_documents({}) > 0:
            db.staff_users.update_many(
                {"email": {"$exists": True}},
                {"$unset": {"email": ""}},
            )
            return
        now = _now_iso()
        docs = [
            {
                "username": item["username"],
                "password_hash": hash_password(item["password"]),
                "full_name": item["full_name"],
                "role": item["role"],
                "default_room": item["default_room"],
                "is_active": True,
                "created_at": now,
                "last_login_at": None,
            }
            for item in DEFAULT_SEED_STAFF
        ]
        try:
            db.staff_users.insert_many(docs, ordered=False)
            logger.info("[Auth] Đã khởi tạo %d tài khoản nhân viên mặc định trong MongoDB.", len(docs))
        except Exception as exc:
            logger.warning("[Auth] Seed tài khoản mặc định gặp lỗi: %s", exc)
        return

    if _MEM_STAFF_SEEDED:
        return
    now = _now_iso()
    for idx, item in enumerate(DEFAULT_SEED_STAFF, start=1):
        sid = f"staff-{idx}"
        _MEM_STAFF[sid] = {
            "_id": sid,
            "username": item["username"],
            "password_hash": hash_password(item["password"]),
            "full_name": item["full_name"],
            "role": item["role"],
            "default_room": item["default_room"],
            "is_active": True,
            "created_at": now,
            "last_login_at": None,
        }
    _MEM_STAFF_SEEDED = True


def _find_staff_by_username(username: str) -> Optional[Dict[str, Any]]:
    norm = username.strip().lower()
    db = get_db()
    if db is not None:
        return db.staff_users.find_one({"username": norm})
    seed_default_staff()
    for doc in _MEM_STAFF.values():
        if doc["username"].lower() == norm:
            return doc
    return None


def find_staff_by_id(staff_id: str) -> Optional[Dict[str, Any]]:
    db = get_db()
    if db is not None:
        try:
            oid = ObjectId(staff_id)
        except Exception:
            return None
        return db.staff_users.find_one({"_id": oid})
    seed_default_staff()
    return _MEM_STAFF.get(staff_id)


def authenticate_staff(username: str, password: str) -> Dict[str, Any]:
    seed_default_staff()
    doc = _find_staff_by_username(username)
    if not doc or not verify_password(password, doc["password_hash"]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Tên đăng nhập hoặc mật khẩu không đúng.",
        )
    if not doc.get("is_active", True):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Tài khoản nhân viên đã bị khóa.",
        )

    now = _now_iso()
    db = get_db()
    if db is not None:
        db.staff_users.update_one({"_id": doc["_id"]}, {"$set": {"last_login_at": now}})
    doc["last_login_at"] = now

    staff_data = serialize_staff(doc)
    expire_at = datetime.now(timezone.utc) + timedelta(hours=_jwt_expire_hours())
    token = jwt.encode(
        {
            "sub": staff_data["id"],
            "username": staff_data["username"],
            "role": staff_data["role"],
            "exp": expire_at,
        },
        _jwt_secret(),
        algorithm="HS256",
    )
    return {
        "access_token": token,
        "token_type": "bearer",
        "expires_in_hours": _jwt_expire_hours(),
        "staff": staff_data,
    }


def list_active_staff() -> List[Dict[str, Any]]:
    seed_default_staff()
    db = get_db()
    if db is not None:
        docs = db.staff_users.find({"is_active": True}).sort("full_name", 1)
        return [serialize_staff(d) for d in docs]
    return [serialize_staff(d) for d in _MEM_STAFF.values() if d.get("is_active", True)]


def create_staff_user(
    username: str,
    password: str,
    full_name: str,
    role: str = "receptionist",
    default_room: str = "Quầy Tiếp Nhận 1",
) -> Dict[str, Any]:
    seed_default_staff()
    norm_username = username.strip().lower()
    if len(norm_username) < 3:
        raise HTTPException(status_code=400, detail="Tên đăng nhập phải có ít nhất 3 ký tự.")
    if len(password) < 4:
        raise HTTPException(status_code=400, detail="Mật khẩu phải có ít nhất 4 ký tự.")
    if role not in ("receptionist", "clinician", "admin"):
        raise HTTPException(status_code=400, detail="Vai trò không hợp lệ.")

    doc: Dict[str, Any] = {
        "username": norm_username,
        "password_hash": hash_password(password),
        "full_name": full_name.strip() or norm_username,
        "role": role,
        "default_room": default_room.strip() or "Quầy Tiếp Nhận 1",
        "is_active": True,
        "created_at": _now_iso(),
        "last_login_at": None,
    }

    db = get_db()
    if db is not None:
        try:
            res = db.staff_users.insert_one(doc)
            doc["_id"] = res.inserted_id
            return serialize_staff(doc)
        except DuplicateKeyError:
            raise HTTPException(status_code=409, detail=f"Tài khoản '{norm_username}' đã tồn tại.")

    if _find_staff_by_username(norm_username):
        raise HTTPException(status_code=409, detail=f"Tài khoản '{norm_username}' đã tồn tại.")
    sid = f"staff-{len(_MEM_STAFF) + 1}"
    doc["_id"] = sid
    _MEM_STAFF[sid] = doc
    return serialize_staff(doc)


def get_current_staff(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security),
) -> Dict[str, Any]:
    if not credentials or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Yêu cầu đăng nhập nhân viên tiếp nhận.",
        )

    token = credentials.credentials
    try:
        payload = jwt.decode(token, _jwt_secret(), algorithms=["HS256"])
        staff_id = payload.get("sub")
        if not staff_id:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token không hợp lệ.")
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Phiên đăng nhập đã hết hạn.")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Token xác thực không hợp lệ.")

    doc = find_staff_by_id(str(staff_id))
    if not doc or not doc.get("is_active", True):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Tài khoản không tồn tại hoặc đã bị khóa.",
        )
    return serialize_staff(doc)


def require_admin(staff: Dict[str, Any] = Depends(get_current_staff)) -> Dict[str, Any]:
    if staff.get("role") != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Chỉ quản trị viên mới có quyền thực hiện thao tác này.",
        )
    return staff

