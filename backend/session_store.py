"""
session_store.py
----------------
Lớp lưu trữ phiên tiếp nhận bệnh nhân (`patient_sessions`), hội thoại (`session_messages`),
nhật ký thao tác (`session_events`) và bộ đếm số phiếu (`counters`) trên MongoDB Atlas,
kèm cơ chế fallback in-memory nếu chưa cấu hình MONGODB_URL.

Hỗ trợ cơ chế nhiều nhân viên tiếp nhận cùng làm việc:
- Atomic claim (`claim_session`) chống 2 người nhận trùng 1 bệnh nhân.
- Phân quyền thao tác theo chủ sở hữu ca (`assigned_staff_id`), chuyển ca (`reassign_session`),
  trả ca về hàng đợi chung (`release_session`).
"""

from datetime import datetime, timezone
import threading
import time
from typing import Any, Dict, List, Optional
import uuid

from bson import ObjectId
from fastapi import HTTPException
from pymongo import ASCENDING, DESCENDING, ReturnDocument

from auth import find_staff_by_id, serialize_staff
from db import get_db

# Bộ nhớ tạm khi chưa kết nối MongoDB Atlas
_MEM_LOCK = threading.Lock()
_MEM_COUNTERS: Dict[str, int] = {}
_MEM_SESSIONS: List[Dict[str, Any]] = []
_MEM_MESSAGES: Dict[str, List[Dict[str, Any]]] = {}
_MEM_EVENTS: List[Dict[str, Any]] = []
_MEM_KIOSKS: Dict[str, Dict[str, Any]] = {}

DEFAULT_KIOSKS = [
    {"kiosk_id": "MAY-1", "label": "Máy 1", "room_name": "Quầy Tiếp Nhận 1"},
    {"kiosk_id": "MAY-2", "label": "Máy 2", "room_name": "Quầy Tiếp Nhận 2"},
    {"kiosk_id": "MAY-3", "label": "Máy 3 (Phòng Nội 1)", "room_name": "Phòng Khám Nội 1 - Tầng 1"},
]


def normalize_kiosk_id(raw: Optional[str]) -> str:
    cleaned = "".join(ch if ch.isalnum() or ch in ("-", "_") else "-" for ch in (raw or "").strip().upper())
    cleaned = "-".join(part for part in cleaned.split("-") if part)
    return cleaned or "MAY-1"


def default_kiosk_id_for_room(room_name: Optional[str]) -> str:
    r = (room_name or "").lower()
    if "quầy" in r and "2" in r:
        return "MAY-2"
    if "nội 1" in r or "noi 1" in r:
        return "MAY-3"
    if "quầy" in r and "1" in r:
        return "MAY-1"
    return "MAY-1"


def _today_str() -> str:
    return datetime.now().strftime("%Y-%m-%d")


def _now_hms() -> str:
    return datetime.now().strftime("%H:%M:%S")


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _next_ticket_number(is_emergency: bool) -> str:
    today = _today_str()
    counter_id = f"ticket_{today}"
    prefix = "E" if is_emergency else "A"
    db = get_db()
    if db is not None:
        doc = db.counters.find_one_and_update(
            {"_id": counter_id},
            {"$inc": {"seq": 1}},
            upsert=True,
            return_document=ReturnDocument.AFTER,
        )
        seq = int(doc["seq"])
        return f"{prefix}{seq:03d}"

    with _MEM_LOCK:
        seq = _MEM_COUNTERS.get(counter_id, 0) + 1
        _MEM_COUNTERS[counter_id] = seq
        return f"{prefix}{seq:03d}"


def _serialize_message(doc: Dict[str, Any]) -> Dict[str, Any]:
    out = {
        "id": int(doc["seq"]),
        "sender": doc["sender"],
        "text": doc["text"],
        "vsl_text": doc.get("vsl_text"),
        "timestamp": doc.get("timestamp") or _now_hms(),
    }
    if doc.get("sender_name"):
        out["sender_name"] = doc["sender_name"]
    if doc.get("staff_id"):
        out["staff_id"] = str(doc["staff_id"])
    if doc.get("source"):
        out["source"] = doc["source"]
    if doc.get("category"):
        out["category"] = doc["category"]
    if doc.get("gloss_sequence") is not None:
        out["gloss_sequence"] = doc["gloss_sequence"]
    if doc.get("matched_sample_id") is not None:
        out["matched_sample_id"] = doc["matched_sample_id"]
    if doc.get("vsl_mode") is not None:
        out["vsl_mode"] = doc["vsl_mode"]
    if doc.get("vsl_glosses") is not None:
        out["vsl_glosses"] = doc["vsl_glosses"]
    if doc.get("missing_terms") is not None:
        out["missing_terms"] = doc["missing_terms"]
    if doc.get("patient_quick_replies") is not None:
        out["patient_quick_replies"] = doc["patient_quick_replies"]
    if doc.get("patient_quick_reply_items") is not None:
        out["patient_quick_reply_items"] = doc["patient_quick_reply_items"]
    if doc.get("send_vsl") is not None:
        out["send_vsl"] = doc["send_vsl"]
    return out


def _serialize_session(doc: Dict[str, Any], messages: List[Dict[str, Any]]) -> Dict[str, Any]:
    assigned_staff_id = doc.get("assigned_staff_id")
    return {
        "session_id": str(doc["_id"]),
        "ticket_number": doc["ticket_number"],
        "session_date": doc.get("session_date"),
        "patient_name": doc.get("patient_name", "Bệnh nhân VSL"),
        "status": doc.get("status", "confirmed"),
        "confirmed_text": doc.get("confirmed_text", ""),
        "gloss_sequence": doc.get("gloss_sequence", []),
        "vsl_text": doc.get("vsl_text"),
        "confidence": doc.get("confidence", 0.96),
        "semantic_frame": doc.get("semantic_frame", {}),
        "created_at": doc.get("created_at_hms") or doc.get("created_at"),
        "session_status": doc.get("session_status", "waiting"),
        "kiosk_id": doc.get("kiosk_id"),
        "assigned_staff_id": str(assigned_staff_id) if assigned_staff_id else None,
        "assigned_staff_name": doc.get("assigned_staff_name"),
        "assigned_at": doc.get("assigned_at"),
        "qr_pass_enabled": bool(doc.get("qr_pass_enabled", False)),
        "call_status": doc.get("call_status", "waiting"),
        "assigned_room": doc.get("assigned_room"),
        "called_at": doc.get("called_at"),
        "called_at_ts": doc.get("called_at_ts"),
        "on_the_way_at": doc.get("on_the_way_at"),
        "call_count": int(doc.get("call_count") or 0),
        "call_vsl_text": doc.get("call_vsl_text"),
        "doctor_reply": doc.get("doctor_reply"),
        "messages": messages,
    }


def _record_event(
    session_id: Any,
    ticket_number: str,
    event_type: str,
    actor_staff: Optional[Dict[str, Any]] = None,
    target_staff: Optional[Dict[str, Any]] = None,
    detail: Optional[Dict[str, Any]] = None,
) -> None:
    event_doc = {
        "session_id": session_id,
        "ticket_number": ticket_number,
        "event_type": event_type,
        "actor_staff_id": actor_staff["id"] if actor_staff else None,
        "actor_name": actor_staff["full_name"] if actor_staff else "Hệ thống / Kiosk",
        "target_staff_id": target_staff["id"] if target_staff else None,
        "target_staff_name": target_staff["full_name"] if target_staff else None,
        "detail": detail or {},
        "created_at": _now_iso(),
        "created_at_ts": time.time(),
    }
    db = get_db()
    if db is not None:
        db.session_events.insert_one(event_doc)
    else:
        with _MEM_LOCK:
            _MEM_EVENTS.append(event_doc)


def _append_message(session_id: Any, ticket_number: str, msg_fields: Dict[str, Any]) -> Dict[str, Any]:
    db = get_db()
    if db is not None:
        last_msg = db.session_messages.find_one(
            {"session_id": session_id},
            sort=[("seq", DESCENDING)],
        )
        next_seq = (int(last_msg["seq"]) + 1) if last_msg else 1
        doc = {
            "session_id": session_id,
            "ticket_number": ticket_number,
            "seq": next_seq,
            "created_at": _now_iso(),
            "created_at_ts": time.time(),
            **msg_fields,
        }
        db.session_messages.insert_one(doc)
        return _serialize_message(doc)

    with _MEM_LOCK:
        sid_key = str(session_id)
        msgs = _MEM_MESSAGES.setdefault(sid_key, [])
        next_seq = len(msgs) + 1
        doc = {
            "session_id": sid_key,
            "ticket_number": ticket_number,
            "seq": next_seq,
            "created_at": _now_iso(),
            "created_at_ts": time.time(),
            **msg_fields,
        }
        msgs.append(doc)
        return _serialize_message(doc)


def _find_session_by_ticket(ticket_number: str, include_served: bool = True) -> Optional[Dict[str, Any]]:
    norm = ticket_number.strip().upper()
    today = _today_str()
    db = get_db()
    if db is not None:
        # Ưu tiên phiếu trong ngày hiện tại, nếu không có tìm bản mới nhất
        query: Dict[str, Any] = {"ticket_number": norm, "session_date": today}
        if not include_served:
            query["session_status"] = {"$in": ["waiting", "in_progress"]}
        doc = db.patient_sessions.find_one(query, sort=[("created_at_ts", DESCENDING)])
        if doc is not None:
            return doc
        fallback_query: Dict[str, Any] = {"ticket_number": norm}
        if not include_served:
            fallback_query["session_status"] = {"$in": ["waiting", "in_progress"]}
        return db.patient_sessions.find_one(fallback_query, sort=[("created_at_ts", DESCENDING)])

    with _MEM_LOCK:
        candidates = [
            s for s in _MEM_SESSIONS
            if s["ticket_number"].upper() == norm
            and (include_served or s.get("session_status") in ("waiting", "in_progress"))
        ]
        if not candidates:
            return None
        return candidates[-1]


def _get_messages_map(session_ids: List[Any]) -> Dict[str, List[Dict[str, Any]]]:
    if not session_ids:
        return {}
    db = get_db()
    if db is not None:
        cursor = db.session_messages.find({"session_id": {"$in": session_ids}}).sort(
            [("session_id", ASCENDING), ("seq", ASCENDING)]
        )
        grouped: Dict[str, List[Dict[str, Any]]] = {}
        for m in cursor:
            key = str(m["session_id"])
            grouped.setdefault(key, []).append(_serialize_message(m))
        return grouped

    with _MEM_LOCK:
        return {
            str(sid): [_serialize_message(m) for m in _MEM_MESSAGES.get(str(sid), [])]
            for sid in session_ids
        }


def _ensure_staff_can_operate(session_doc: Dict[str, Any], staff: Dict[str, Any]) -> Dict[str, Any]:
    """
    Kiểm tra nhân viên hiện tại có quyền thao tác trên ca bệnh hay không:
    - Nếu ca chưa có người nhận -> tự động gán (atomic claim) cho nhân viên này.
    - Nếu ca đang thuộc nhân viên khác -> từ chối (403) trừ khi vai trò là admin.
    """
    if session_doc.get("session_status") == "served":
        raise HTTPException(status_code=409, detail=f"Phiếu {session_doc['ticket_number']} đã hoàn tất tiếp nhận.")

    assigned_id = session_doc.get("assigned_staff_id")
    if assigned_id is None:
        return claim_session(session_doc["ticket_number"], staff, room_name=None)

    if str(assigned_id) != staff["id"] and staff.get("role") != "admin":
        owner_name = session_doc.get("assigned_staff_name") or "nhân viên khác"
        owner_room = session_doc.get("assigned_room")
        room_note = f" ({owner_room})" if owner_room else ""
        raise HTTPException(
            status_code=403,
            detail=f"Ca {session_doc['ticket_number']} đang được {owner_name}{room_note} tiếp nhận. Hãy dùng 'Chuyển ca' nếu cần hỗ trợ.",
        )
    return session_doc


def create_patient_session(
    *,
    patient_name: Optional[str],
    status: str,
    confirmed_text: str,
    gloss_sequence: List[str],
    vsl_text: Optional[str],
    confidence: float,
    semantic_frame: Dict[str, Any],
    is_emergency: bool,
    kiosk_id: Optional[str] = None,
) -> Dict[str, Any]:
    ticket_number = _next_ticket_number(is_emergency)
    now_hms = _now_hms()
    now_iso = _now_iso()
    now_ts = time.time()
    today = _today_str()
    norm_kiosk = normalize_kiosk_id(kiosk_id) if kiosk_id else None

    session_doc: Dict[str, Any] = {
        "session_date": today,
        "ticket_number": ticket_number,
        "patient_name": patient_name or "Bệnh nhân VSL",
        "status": status,
        "confirmed_text": confirmed_text,
        "gloss_sequence": gloss_sequence or [],
        "vsl_text": vsl_text,
        "confidence": confidence or 0.96,
        "semantic_frame": semantic_frame,
        "is_emergency": bool(is_emergency),
        "session_status": "waiting",
        "kiosk_id": norm_kiosk,
        "assigned_staff_id": None,
        "assigned_staff_name": None,
        "assigned_at": None,
        "qr_pass_enabled": False,
        "call_status": "waiting",
        "assigned_room": None,
        "called_at": None,
        "called_at_ts": None,
        "on_the_way_at": None,
        "call_count": 0,
        "call_vsl_text": None,
        "doctor_reply": None,
        "created_at": now_iso,
        "created_at_hms": now_hms,
        "created_at_ts": now_ts,
        "updated_at": now_iso,
        "served_at": None,
        "served_by_staff_id": None,
    }

    db = get_db()
    if db is not None:
        res = db.patient_sessions.insert_one(session_doc)
        session_doc["_id"] = res.inserted_id
    else:
        with _MEM_LOCK:
            session_doc["_id"] = uuid.uuid4().hex
            if is_emergency:
                _MEM_SESSIONS.insert(0, session_doc)
            else:
                _MEM_SESSIONS.append(session_doc)

    _append_message(
        session_doc["_id"],
        ticket_number,
        {
            "sender": "patient",
            "staff_id": None,
            "sender_name": session_doc["patient_name"],
            "text": confirmed_text,
            "vsl_text": vsl_text,
            "source": status,
            "gloss_sequence": gloss_sequence or [],
            "timestamp": now_hms,
        },
    )
    if norm_kiosk:
        _bind_ticket_to_kiosk(norm_kiosk, ticket_number)
    _record_event(session_doc["_id"], ticket_number, "created", detail={"is_emergency": is_emergency, "kiosk_id": norm_kiosk})

    return {
        "success": True,
        "ticket_number": ticket_number,
        "created_at": now_hms,
        "message": f"Đã gửi thành công! Số thứ tự của bạn là {ticket_number}.",
    }


def _ensure_default_kiosks() -> None:
    now_iso = _now_iso()
    db = get_db()
    if db is not None:
        db.kiosk_devices.delete_many(
            {"kiosk_id": {"$in": ["QUAY-1", "QUAY-2", "PHONG-NOI-1"]}, "active_ticket": None}
        )
        for item in DEFAULT_KIOSKS:
            db.kiosk_devices.update_one(
                {"kiosk_id": item["kiosk_id"]},
                {
                    "$setOnInsert": {
                        "kiosk_id": item["kiosk_id"],
                        "label": item["label"],
                        "room_name": item["room_name"],
                        "active_ticket": None,
                        "created_at": now_iso,
                        "last_seen_at": None,
                        "last_seen_ts": 0.0,
                    }
                },
                upsert=True,
            )
        return

    with _MEM_LOCK:
        for item in DEFAULT_KIOSKS:
            if item["kiosk_id"] not in _MEM_KIOSKS:
                _MEM_KIOSKS[item["kiosk_id"]] = {
                    "kiosk_id": item["kiosk_id"],
                    "label": item["label"],
                    "room_name": item["room_name"],
                    "active_ticket": None,
                    "created_at": now_iso,
                    "last_seen_at": None,
                    "last_seen_ts": 0.0,
                }


def _bind_ticket_to_kiosk(kiosk_id: str, ticket_number: str, room_name: Optional[str] = None) -> None:
    norm_kiosk = normalize_kiosk_id(kiosk_id)
    norm_ticket = ticket_number.strip().upper()
    now_iso = _now_iso()
    _ensure_default_kiosks()
    db = get_db()
    if db is not None:
        db.kiosk_devices.update_many(
            {"active_ticket": norm_ticket, "kiosk_id": {"$ne": norm_kiosk}},
            {"$set": {"active_ticket": None, "updated_at": now_iso}},
        )
        set_on_insert = {
            "kiosk_id": norm_kiosk,
            "label": f"Kiosk {norm_kiosk}",
            "room_name": room_name or norm_kiosk,
            "created_at": now_iso,
            "last_seen_at": None,
            "last_seen_ts": 0.0,
        }
        db.kiosk_devices.update_one(
            {"kiosk_id": norm_kiosk},
            {
                "$set": {"active_ticket": norm_ticket, "updated_at": now_iso},
                "$setOnInsert": set_on_insert,
            },
            upsert=True,
        )
        return

    with _MEM_LOCK:
        for k in _MEM_KIOSKS.values():
            if k.get("active_ticket") == norm_ticket and k["kiosk_id"] != norm_kiosk:
                k["active_ticket"] = None
        if norm_kiosk not in _MEM_KIOSKS:
            _MEM_KIOSKS[norm_kiosk] = {
                "kiosk_id": norm_kiosk,
                "label": f"Kiosk {norm_kiosk}",
                "room_name": room_name or norm_kiosk,
                "active_ticket": norm_ticket,
                "created_at": now_iso,
                "last_seen_at": None,
                "last_seen_ts": 0.0,
            }
        else:
            _MEM_KIOSKS[norm_kiosk]["active_ticket"] = norm_ticket


def _unbind_ticket_from_kiosks(ticket_number: str) -> None:
    norm_ticket = ticket_number.strip().upper()
    now_iso = _now_iso()
    db = get_db()
    if db is not None:
        db.kiosk_devices.update_many(
            {"active_ticket": norm_ticket},
            {"$set": {"active_ticket": None, "updated_at": now_iso}},
        )
        return

    with _MEM_LOCK:
        for k in _MEM_KIOSKS.values():
            if k.get("active_ticket") == norm_ticket:
                k["active_ticket"] = None


def list_kiosks() -> List[Dict[str, Any]]:
    _ensure_default_kiosks()
    now_ts = time.time()
    db = get_db()
    if db is not None:
        docs = list(db.kiosk_devices.find({}).sort("kiosk_id", ASCENDING))
    else:
        with _MEM_LOCK:
            docs = sorted(_MEM_KIOSKS.values(), key=lambda x: x["kiosk_id"])

    return [
        {
            "kiosk_id": d["kiosk_id"],
            "label": d.get("label") or f"Kiosk {d['kiosk_id']}",
            "room_name": d.get("room_name") or d["kiosk_id"],
            "active_ticket": d.get("active_ticket"),
            "online": (now_ts - float(d.get("last_seen_ts") or 0.0)) <= 12.0,
            "last_seen_at": d.get("last_seen_at"),
        }
        for d in docs
    ]


def ping_and_get_kiosk_state(
    kiosk_id: str,
    label: Optional[str] = None,
    room_name: Optional[str] = None,
) -> Dict[str, Any]:
    _ensure_default_kiosks()
    norm_kiosk = normalize_kiosk_id(kiosk_id)
    now_iso = _now_iso()
    now_ts = time.time()
    db = get_db()

    if db is not None:
        set_fields: Dict[str, Any] = {
            "last_seen_at": now_iso,
            "last_seen_ts": now_ts,
        }
        if label:
            set_fields["label"] = label.strip()
        if room_name:
            set_fields["room_name"] = room_name.strip()
        doc = db.kiosk_devices.find_one_and_update(
            {"kiosk_id": norm_kiosk},
            {
                "$set": set_fields,
                "$setOnInsert": {
                    "kiosk_id": norm_kiosk,
                    "label": label or f"Kiosk {norm_kiosk}",
                    "room_name": room_name or norm_kiosk,
                    "active_ticket": None,
                    "created_at": now_iso,
                },
            },
            upsert=True,
            return_document=ReturnDocument.AFTER,
        )
    else:
        with _MEM_LOCK:
            doc = _MEM_KIOSKS.get(norm_kiosk)
            if doc is None:
                doc = {
                    "kiosk_id": norm_kiosk,
                    "label": label or f"Kiosk {norm_kiosk}",
                    "room_name": room_name or norm_kiosk,
                    "active_ticket": None,
                    "created_at": now_iso,
                    "last_seen_at": now_iso,
                    "last_seen_ts": now_ts,
                }
                _MEM_KIOSKS[norm_kiosk] = doc
            else:
                doc["last_seen_at"] = now_iso
                doc["last_seen_ts"] = now_ts
                if label:
                    doc["label"] = label.strip()
                if room_name:
                    doc["room_name"] = room_name.strip()

    active_ticket = doc.get("active_ticket")
    active_session = None
    if active_ticket:
        try:
            st = get_ticket_status(active_ticket)
            if st.get("session_status") == "served" or st.get("call_status") == "served":
                _unbind_ticket_from_kiosks(active_ticket)
                active_ticket = None
            else:
                active_session = st
        except HTTPException:
            _unbind_ticket_from_kiosks(active_ticket)
            active_ticket = None

    return {
        "kiosk_id": norm_kiosk,
        "label": doc.get("label") or f"Kiosk {norm_kiosk}",
        "room_name": doc.get("room_name") or norm_kiosk,
        "online": True,
        "active_ticket": active_ticket,
        "active_session": active_session,
    }


def _find_active_session_for_staff(staff_id: str) -> Optional[Dict[str, Any]]:
    db = get_db()
    if db is not None:
        return db.patient_sessions.find_one(
            {"assigned_staff_id": staff_id, "session_status": "in_progress"},
            sort=[("created_at_ts", DESCENDING)],
        )
    with _MEM_LOCK:
        for s in reversed(_MEM_SESSIONS):
            if str(s.get("assigned_staff_id")) == staff_id and s.get("session_status") == "in_progress":
                return s
    return None


def _find_active_session_on_kiosk(kiosk_id: str) -> Optional[Dict[str, Any]]:
    norm_kiosk = normalize_kiosk_id(kiosk_id)
    db = get_db()
    active_ticket: Optional[str] = None
    if db is not None:
        kdoc = db.kiosk_devices.find_one({"kiosk_id": norm_kiosk})
        active_ticket = (kdoc or {}).get("active_ticket")
    else:
        with _MEM_LOCK:
            kdoc = _MEM_KIOSKS.get(norm_kiosk)
            active_ticket = (kdoc or {}).get("active_ticket")

    if not active_ticket:
        return None
    sess = _find_session_by_ticket(active_ticket, include_served=False)
    if sess is None:
        _unbind_ticket_from_kiosks(active_ticket)
        return None
    return sess


def create_staff_session(
    *,
    staff: Dict[str, Any],
    patient_name: Optional[str] = None,
    kiosk_id: Optional[str] = None,
    room_name: Optional[str] = None,
    initial_note: Optional[str] = None,
) -> Dict[str, Any]:
    target_room = (room_name or "").strip() or staff.get("default_room") or "Quầy Tiếp Nhận 1"
    target_kiosk = normalize_kiosk_id(kiosk_id) if kiosk_id else default_kiosk_id_for_room(target_room)

    if staff.get("role") != "admin":
        active_staff_case = _find_active_session_for_staff(staff["id"])
        if active_staff_case is not None:
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Bạn đang tiếp nhận phiên #{active_staff_case['ticket_number']}. "
                    "Vui lòng hoàn thành, chuyển ca hoặc trả lại hàng đợi trước khi tạo phiên mới."
                ),
            )

    active_kiosk_case = _find_active_session_on_kiosk(target_kiosk)
    if active_kiosk_case is not None:
        raise HTTPException(
            status_code=409,
            detail=(
                f"Màn hình {target_kiosk} đang phục vụ phiên #{active_kiosk_case['ticket_number']}. "
                "Vui lòng hoàn thành hoặc chuyển phiên hiện tại trước khi mở phiên mới."
            ),
        )

    ticket_number = _next_ticket_number(False)
    now_hms = _now_hms()
    now_iso = _now_iso()
    now_ts = time.time()
    today = _today_str()
    resolved_patient_name = (patient_name or "").strip() or "Bệnh nhân VSL"
    note_text = (initial_note or "").strip()

    default_frame = {
        "intent": "registration",
        "specialty": "Tiếp nhận chung",
        "visit_reason": note_text or "Đang chờ người bệnh khai báo tại Kiosk",
        "symptoms": [],
        "body_location": None,
        "onset": None,
        "severity": None,
        "allergy_status": "not_confirmed",
        "medication_status": "unknown",
        "needs_human_review": False,
        "review_reasons": [],
        "summary_for_clinician": note_text
        or f"Phiên tiếp nhận được mở bởi {staff['full_name']} tại {target_room}. Đang chờ bệnh nhân khai báo trên màn hình {target_kiosk}.",
        "patient_confirmation_text": "Mời bạn thực hiện ký hiệu VSL hoặc chạm chọn thông tin trên màn hình.",
        "suggested_action": "Chờ bệnh nhân khai báo qua Kiosk đối diện",
        "doctor_quick_responses": [
            "Xin chào, hôm nay bạn đến khám vấn đề gì?",
            "Vui lòng đưa thẻ BHYT và CCCD.",
            "Bạn có đang đau ở đâu không?",
        ],
    }

    session_doc: Dict[str, Any] = {
        "session_date": today,
        "ticket_number": ticket_number,
        "patient_name": resolved_patient_name,
        "status": "awaiting_intake",
        "confirmed_text": note_text or f"Phiên mới mở tại {target_room} — đang chờ bệnh nhân khai báo...",
        "gloss_sequence": [],
        "vsl_text": None,
        "confidence": 1.0,
        "semantic_frame": default_frame,
        "is_emergency": False,
        "session_status": "in_progress",
        "kiosk_id": target_kiosk,
        "assigned_staff_id": staff["id"],
        "assigned_staff_name": staff["full_name"],
        "assigned_at": now_iso,
        "qr_pass_enabled": False,
        "call_status": "waiting",
        "assigned_room": target_room,
        "called_at": None,
        "called_at_ts": None,
        "on_the_way_at": None,
        "call_count": 0,
        "call_vsl_text": None,
        "doctor_reply": None,
        "created_at": now_iso,
        "created_at_hms": now_hms,
        "created_at_ts": now_ts,
        "updated_at": now_iso,
        "served_at": None,
        "served_by_staff_id": None,
    }

    db = get_db()
    if db is not None:
        res = db.patient_sessions.insert_one(session_doc)
        session_doc["_id"] = res.inserted_id
    else:
        with _MEM_LOCK:
            session_doc["_id"] = uuid.uuid4().hex
            _MEM_SESSIONS.append(session_doc)

    _bind_ticket_to_kiosk(target_kiosk, ticket_number, room_name=target_room)
    _record_event(
        session_doc["_id"],
        ticket_number,
        "created_by_staff",
        actor_staff=staff,
        detail={"kiosk_id": target_kiosk, "room": target_room},
    )
    return _serialize_session(session_doc, [])


def submit_patient_intake(
    *,
    ticket_number: str,
    patient_name: Optional[str],
    status: str,
    confirmed_text: str,
    gloss_sequence: List[str],
    vsl_text: Optional[str],
    confidence: float,
    semantic_frame: Dict[str, Any],
    is_emergency: bool,
    kiosk_id: Optional[str] = None,
) -> Dict[str, Any]:
    norm = ticket_number.strip().upper()
    existing = _find_session_by_ticket(norm, include_served=False)
    if not existing:
        raise HTTPException(status_code=404, detail=f"Không tìm thấy phiên {norm}")

    now_hms = _now_hms()
    now_iso = _now_iso()
    next_name = existing.get("patient_name") or "Bệnh nhân VSL"
    if patient_name and patient_name.strip() and patient_name.strip() != "Bệnh nhân VSL":
        next_name = patient_name.strip()

    update_fields: Dict[str, Any] = {
        "patient_name": next_name,
        "status": status,
        "confirmed_text": confirmed_text,
        "gloss_sequence": gloss_sequence or [],
        "vsl_text": vsl_text,
        "confidence": confidence or 0.96,
        "semantic_frame": semantic_frame,
        "is_emergency": bool(is_emergency),
        "updated_at": now_iso,
    }
    if kiosk_id:
        update_fields["kiosk_id"] = normalize_kiosk_id(kiosk_id)

    db = get_db()
    if db is not None:
        db.patient_sessions.update_one({"_id": existing["_id"]}, {"$set": update_fields})
    else:
        with _MEM_LOCK:
            existing.update(update_fields)

    _append_message(
        existing["_id"],
        norm,
        {
            "sender": "patient",
            "staff_id": None,
            "sender_name": next_name,
            "text": confirmed_text,
            "vsl_text": vsl_text,
            "source": status,
            "gloss_sequence": gloss_sequence or [],
            "timestamp": now_hms,
        },
    )
    _record_event(
        existing["_id"],
        norm,
        "patient_submitted",
        detail={"is_emergency": is_emergency, "status": status},
    )
    return {
        "success": True,
        "ticket_number": norm,
        "created_at": existing.get("created_at_hms") or now_hms,
        "message": f"Đã gửi thông tin vào phiên {norm}.",
    }


def bind_session_to_kiosk(
    ticket_number: str,
    kiosk_id: str,
    staff: Dict[str, Any],
) -> Dict[str, Any]:
    norm = ticket_number.strip().upper()
    existing = _find_session_by_ticket(norm, include_served=False)
    if not existing:
        raise HTTPException(status_code=404, detail=f"Không tìm thấy phiếu {norm}")

    session_doc = _ensure_staff_can_operate(existing, staff)
    norm_kiosk = normalize_kiosk_id(kiosk_id)
    now_iso = _now_iso()
    db = get_db()
    if db is not None:
        updated = db.patient_sessions.find_one_and_update(
            {"_id": session_doc["_id"]},
            {"$set": {"kiosk_id": norm_kiosk, "updated_at": now_iso}},
            return_document=ReturnDocument.AFTER,
        )
    else:
        with _MEM_LOCK:
            session_doc["kiosk_id"] = norm_kiosk
            session_doc["updated_at"] = now_iso
            updated = session_doc

    _bind_ticket_to_kiosk(norm_kiosk, norm, room_name=updated.get("assigned_room"))
    _record_event(
        session_doc["_id"],
        norm,
        "bound_to_kiosk",
        actor_staff=staff,
        detail={"kiosk_id": norm_kiosk},
    )
    msg_map = _get_messages_map([updated["_id"]])
    return _serialize_session(updated, msg_map.get(str(updated["_id"]), []))


def list_queue(scope: str = "all", staff: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    today = _today_str()
    db = get_db()

    if db is not None:
        query: Dict[str, Any] = {"session_status": {"$in": ["waiting", "in_progress"]}}
        if scope == "unassigned":
            query["assigned_staff_id"] = None
        elif scope == "mine" and staff is not None:
            query["assigned_staff_id"] = staff["id"]

        docs = list(
            db.patient_sessions.find(query).sort(
                [("is_emergency", DESCENDING), ("created_at_ts", ASCENDING)]
            )
        )
        msg_map = _get_messages_map([d["_id"] for d in docs])
        cases = [_serialize_session(d, msg_map.get(str(d["_id"]), [])) for d in docs]

        served_count = db.patient_sessions.count_documents(
            {"session_date": today, "session_status": "served"}
        )
        served_docs = db.patient_sessions.find(
            {"session_date": today, "session_status": "served"},
            {"ticket_number": 1},
        )
        served_tickets = [d["ticket_number"] for d in served_docs]
        doctor_replies = {
            c["ticket_number"]: c["doctor_reply"]
            for c in cases
            if c.get("doctor_reply") is not None
        }
        return {
            "total_cases": len(cases),
            "served_count": served_count,
            "cases": cases,
            "doctor_replies": doctor_replies,
            "served_tickets": served_tickets,
        }

    with _MEM_LOCK:
        active = [s for s in _MEM_SESSIONS if s.get("session_status") in ("waiting", "in_progress")]
        if scope == "unassigned":
            active = [s for s in active if s.get("assigned_staff_id") is None]
        elif scope == "mine" and staff is not None:
            active = [s for s in active if str(s.get("assigned_staff_id")) == staff["id"]]
        active_sorted = sorted(
            active,
            key=lambda s: (0 if s.get("is_emergency") else 1, s.get("created_at_ts", 0)),
        )
        served = [
            s for s in _MEM_SESSIONS
            if s.get("session_date") == today and s.get("session_status") == "served"
        ]

    msg_map = _get_messages_map([d["_id"] for d in active_sorted])
    cases = [_serialize_session(d, msg_map.get(str(d["_id"]), [])) for d in active_sorted]
    return {
        "total_cases": len(cases),
        "served_count": len(served),
        "cases": cases,
        "doctor_replies": {
            c["ticket_number"]: c["doctor_reply"]
            for c in cases
            if c.get("doctor_reply") is not None
        },
        "served_tickets": [s["ticket_number"] for s in served],
    }


def claim_session(
    ticket_number: str,
    staff: Dict[str, Any],
    room_name: Optional[str] = None,
) -> Dict[str, Any]:
    norm = ticket_number.strip().upper()
    now_iso = _now_iso()
    resolved_room = (room_name or "").strip() or staff.get("default_room") or "Quầy Tiếp Nhận 1"
    db = get_db()

    if db is not None:
        existing = _find_session_by_ticket(norm, include_served=True)
        if not existing:
            raise HTTPException(status_code=404, detail=f"Không tìm thấy số phiếu {norm}")
        if existing.get("session_status") == "served":
            raise HTTPException(status_code=409, detail=f"Phiếu {norm} đã hoàn tất tiếp nhận.")
        if existing.get("assigned_staff_id") == staff["id"]:
            return existing

        if staff.get("role") != "admin":
            active_staff_case = _find_active_session_for_staff(staff["id"])
            if active_staff_case is not None:
                raise HTTPException(
                    status_code=409,
                    detail=(
                        f"Bạn đang tiếp nhận phiên #{active_staff_case['ticket_number']}. "
                        "Hãy hoàn thành hoặc chuyển ca hiện tại trước khi nhận thêm ca mới."
                    ),
                )

        updated = db.patient_sessions.find_one_and_update(
            {
                "_id": existing["_id"],
                "session_status": "waiting",
                "assigned_staff_id": None,
            },
            {
                "$set": {
                    "session_status": "in_progress",
                    "assigned_staff_id": staff["id"],
                    "assigned_staff_name": staff["full_name"],
                    "assigned_room": existing.get("assigned_room") or resolved_room,
                    "assigned_at": now_iso,
                    "updated_at": now_iso,
                }
            },
            return_document=ReturnDocument.AFTER,
        )
        if updated is None:
            latest = db.patient_sessions.find_one({"_id": existing["_id"]})
            owner = (latest or {}).get("assigned_staff_name") or "nhân viên khác"
            raise HTTPException(
                status_code=409,
                detail=f"Ca {norm} vừa được {owner} tiếp nhận trước đó.",
            )
        _record_event(
            updated["_id"],
            norm,
            "claimed",
            actor_staff=staff,
            detail={"room": updated.get("assigned_room")},
        )
        return updated

    with _MEM_LOCK:
        target = None
        for s in reversed(_MEM_SESSIONS):
            if s["ticket_number"].upper() == norm:
                target = s
                break
        if not target:
            raise HTTPException(status_code=404, detail=f"Không tìm thấy số phiếu {norm}")
        if target.get("session_status") == "served":
            raise HTTPException(status_code=409, detail=f"Phiếu {norm} đã hoàn tất tiếp nhận.")
        if target.get("assigned_staff_id") is not None:
            if str(target.get("assigned_staff_id")) == staff["id"]:
                return target
            raise HTTPException(
                status_code=409,
                detail=f"Ca {norm} vừa được {target.get('assigned_staff_name')} tiếp nhận trước đó.",
            )
        if staff.get("role") != "admin":
            active_staff_case = _find_active_session_for_staff(staff["id"])
            if active_staff_case is not None:
                raise HTTPException(
                    status_code=409,
                    detail=(
                        f"Bạn đang tiếp nhận phiên #{active_staff_case['ticket_number']}. "
                        "Hãy hoàn thành hoặc chuyển ca hiện tại trước khi nhận thêm ca mới."
                    ),
                )
        target["session_status"] = "in_progress"
        target["assigned_staff_id"] = staff["id"]
        target["assigned_staff_name"] = staff["full_name"]
        target["assigned_room"] = target.get("assigned_room") or resolved_room
        target["assigned_at"] = now_iso
        target["updated_at"] = now_iso

    _record_event(
        target["_id"],
        norm,
        "claimed",
        actor_staff=staff,
        detail={"room": target.get("assigned_room")},
    )
    return target


def claim_session_serialized(
    ticket_number: str,
    staff: Dict[str, Any],
    room_name: Optional[str] = None,
) -> Dict[str, Any]:
    doc = claim_session(ticket_number, staff, room_name=room_name)
    msg_map = _get_messages_map([doc["_id"]])
    return _serialize_session(doc, msg_map.get(str(doc["_id"]), []))


def release_session(ticket_number: str, staff: Dict[str, Any]) -> Dict[str, Any]:
    norm = ticket_number.strip().upper()
    existing = _find_session_by_ticket(norm, include_served=False)
    if not existing:
        raise HTTPException(status_code=404, detail=f"Không tìm thấy phiếu đang chờ {norm}")

    if (
        existing.get("assigned_staff_id") is not None
        and str(existing.get("assigned_staff_id")) != staff["id"]
        and staff.get("role") != "admin"
    ):
        raise HTTPException(
            status_code=403,
            detail=f"Chỉ {existing.get('assigned_staff_name')} hoặc quản trị viên mới có thể trả ca này.",
        )

    now_iso = _now_iso()
    db = get_db()
    if db is not None:
        updated = db.patient_sessions.find_one_and_update(
            {"_id": existing["_id"]},
            {
                "$set": {
                    "session_status": "waiting",
                    "assigned_staff_id": None,
                    "assigned_staff_name": None,
                    "assigned_at": None,
                    "updated_at": now_iso,
                }
            },
            return_document=ReturnDocument.AFTER,
        )
    else:
        with _MEM_LOCK:
            existing["session_status"] = "waiting"
            existing["assigned_staff_id"] = None
            existing["assigned_staff_name"] = None
            existing["assigned_at"] = None
            existing["updated_at"] = now_iso
            updated = existing

    _unbind_ticket_from_kiosks(norm)
    _record_event(existing["_id"], norm, "released", actor_staff=staff)
    msg_map = _get_messages_map([updated["_id"]])
    return _serialize_session(updated, msg_map.get(str(updated["_id"]), []))


def reassign_session(
    ticket_number: str,
    actor_staff: Dict[str, Any],
    target_staff_id: str,
    room_name: Optional[str] = None,
    reason: Optional[str] = None,
) -> Dict[str, Any]:
    norm = ticket_number.strip().upper()
    existing = _find_session_by_ticket(norm, include_served=False)
    if not existing:
        raise HTTPException(status_code=404, detail=f"Không tìm thấy phiếu đang chờ {norm}")

    if (
        existing.get("assigned_staff_id") is not None
        and str(existing.get("assigned_staff_id")) != actor_staff["id"]
        and actor_staff.get("role") != "admin"
    ):
        raise HTTPException(
            status_code=403,
            detail=f"Ca {norm} đang thuộc {existing.get('assigned_staff_name')}, bạn không có quyền chuyển ca.",
        )

    target_doc = find_staff_by_id(target_staff_id)
    if not target_doc or not target_doc.get("is_active", True):
        raise HTTPException(status_code=404, detail="Không tìm thấy nhân viên được bàn giao.")
    target_staff = serialize_staff(target_doc)

    now_iso = _now_iso()
    next_room = (room_name or "").strip() or target_staff["default_room"]
    db = get_db()
    if db is not None:
        updated = db.patient_sessions.find_one_and_update(
            {"_id": existing["_id"]},
            {
                "$set": {
                    "session_status": "in_progress",
                    "assigned_staff_id": target_staff["id"],
                    "assigned_staff_name": target_staff["full_name"],
                    "assigned_room": next_room,
                    "assigned_at": now_iso,
                    "updated_at": now_iso,
                }
            },
            return_document=ReturnDocument.AFTER,
        )
    else:
        with _MEM_LOCK:
            existing["session_status"] = "in_progress"
            existing["assigned_staff_id"] = target_staff["id"]
            existing["assigned_staff_name"] = target_staff["full_name"]
            existing["assigned_room"] = next_room
            existing["assigned_at"] = now_iso
            existing["updated_at"] = now_iso
            updated = existing

    _unbind_ticket_from_kiosks(norm)
    _record_event(
        existing["_id"],
        norm,
        "reassigned",
        actor_staff=actor_staff,
        target_staff=target_staff,
        detail={"room": next_room, "reason": reason},
    )
    msg_map = _get_messages_map([updated["_id"]])
    return _serialize_session(updated, msg_map.get(str(updated["_id"]), []))


def add_clinician_reply(
    ticket_number: str,
    staff: Dict[str, Any],
    reply_payload: Dict[str, Any],
    msg_fields: Dict[str, Any],
) -> Dict[str, Any]:
    norm = ticket_number.strip().upper()
    existing = _find_session_by_ticket(norm, include_served=False)
    if not existing:
        raise HTTPException(status_code=404, detail=f"Không tìm thấy phiếu {norm}")

    session_doc = _ensure_staff_can_operate(existing, staff)
    now_iso = _now_iso()
    db = get_db()
    if db is not None:
        db.patient_sessions.update_one(
            {"_id": session_doc["_id"]},
            {"$set": {"doctor_reply": reply_payload, "updated_at": now_iso}},
        )
    else:
        with _MEM_LOCK:
            session_doc["doctor_reply"] = reply_payload
            session_doc["updated_at"] = now_iso

    _append_message(
        session_doc["_id"],
        norm,
        {
            "sender": "clinician",
            "staff_id": staff["id"],
            "sender_name": staff["full_name"],
            **msg_fields,
        },
    )
    _record_event(
        session_doc["_id"],
        norm,
        "replied",
        actor_staff=staff,
        detail={"category": reply_payload.get("category")},
    )
    return reply_payload


def add_patient_ack(
    ticket_number: str,
    ack_data: Dict[str, Any],
    label: str,
    ack_vsl_text: Optional[str],
    acked_at: str,
) -> Dict[str, Any]:
    norm = ticket_number.strip().upper()
    existing = _find_session_by_ticket(norm, include_served=False)
    if not existing:
        raise HTTPException(status_code=404, detail=f"Không tìm thấy phiếu {norm}")

    doctor_reply = dict(existing.get("doctor_reply") or {"ticket_number": norm, "message": ""})
    doctor_reply["patient_ack"] = ack_data
    now_iso = _now_iso()

    db = get_db()
    if db is not None:
        db.patient_sessions.update_one(
            {"_id": existing["_id"]},
            {"$set": {"doctor_reply": doctor_reply, "updated_at": now_iso}},
        )
    else:
        with _MEM_LOCK:
            existing["doctor_reply"] = doctor_reply
            existing["updated_at"] = now_iso

    _append_message(
        existing["_id"],
        norm,
        {
            "sender": "patient",
            "staff_id": None,
            "text": label,
            "vsl_text": ack_vsl_text,
            "source": "ack",
            "gloss_sequence": [],
            "timestamp": acked_at,
        },
    )
    return ack_data


def add_patient_message(
    ticket_number: str,
    text: str,
    resolved_vsl: Optional[str],
    source: str,
    gloss_sequence: List[str],
    sent_at: str,
    semantic_frame_builder,
) -> Dict[str, Any]:
    norm = ticket_number.strip().upper()
    existing = _find_session_by_ticket(norm, include_served=False)
    if not existing:
        raise HTTPException(status_code=404, detail=f"Không tìm thấy phiếu {norm}")

    msg_item = _append_message(
        existing["_id"],
        norm,
        {
            "sender": "patient",
            "staff_id": None,
            "text": text,
            "vsl_text": resolved_vsl,
            "source": source,
            "gloss_sequence": gloss_sequence or [],
            "timestamp": sent_at,
        },
    )

    msg_map = _get_messages_map([existing["_id"]])
    all_msgs = msg_map.get(str(existing["_id"]), [])
    updated_frame = semantic_frame_builder(all_msgs)

    ack_data = {"action": "understood", "note": text, "acked_at": sent_at}
    doctor_reply = existing.get("doctor_reply")
    if doctor_reply:
        doctor_reply = dict(doctor_reply)
        doctor_reply["patient_ack"] = ack_data

    now_iso = _now_iso()
    db = get_db()
    if db is not None:
        update_fields: Dict[str, Any] = {
            "semantic_frame": updated_frame,
            "updated_at": now_iso,
        }
        if doctor_reply is not None:
            update_fields["doctor_reply"] = doctor_reply
        db.patient_sessions.update_one({"_id": existing["_id"]}, {"$set": update_fields})
    else:
        with _MEM_LOCK:
            existing["semantic_frame"] = updated_frame
            existing["updated_at"] = now_iso
            if doctor_reply is not None:
                existing["doctor_reply"] = doctor_reply

    return {"success": True, "message": msg_item, "semantic_frame": updated_frame}


def toggle_qr_pass(ticket_number: str, enabled: bool, staff: Dict[str, Any]) -> Dict[str, Any]:
    norm = ticket_number.strip().upper()
    existing = _find_session_by_ticket(norm, include_served=False)
    if not existing:
        raise HTTPException(status_code=404, detail=f"Không tìm thấy số phiếu {norm}")

    session_doc = _ensure_staff_can_operate(existing, staff)
    now_iso = _now_iso()
    db = get_db()
    if db is not None:
        db.patient_sessions.update_one(
            {"_id": session_doc["_id"]},
            {"$set": {"qr_pass_enabled": bool(enabled), "updated_at": now_iso}},
        )
    else:
        with _MEM_LOCK:
            session_doc["qr_pass_enabled"] = bool(enabled)
            session_doc["updated_at"] = now_iso

    return {
        "success": True,
        "ticket_number": norm,
        "qr_pass_enabled": bool(enabled),
    }


def call_patient(
    ticket_number: str,
    room_name: str,
    mode: str,
    staff: Dict[str, Any],
) -> Dict[str, Any]:
    norm = ticket_number.strip().upper()
    existing = _find_session_by_ticket(norm, include_served=False)
    if not existing:
        raise HTTPException(status_code=404, detail=f"Không tìm thấy số phiếu {norm}")

    session_doc = _ensure_staff_can_operate(existing, staff)
    called_at = _now_hms()
    called_at_ts = time.time()
    next_call_count = int(session_doc.get("call_count") or 0) + 1

    call_sentence = (
        f"Sắp tới lượt bạn, vui lòng chuẩn bị vào {room_name}."
        if mode == "pre_alert"
        else f"Mời bạn vào {room_name}."
    )
    call_vsl_text = (
        f"Sắp tới lượt · chuẩn bị · {room_name}"
        if mode == "pre_alert"
        else f"Đến lượt bạn · mời vào · {room_name}"
    )

    now_iso = _now_iso()
    fields = {
        "call_status": mode,
        "assigned_room": room_name,
        "called_at": called_at,
        "called_at_ts": called_at_ts,
        "on_the_way_at": None,
        "call_count": next_call_count,
        "call_vsl_text": call_vsl_text,
        "updated_at": now_iso,
    }
    db = get_db()
    if db is not None:
        db.patient_sessions.update_one({"_id": session_doc["_id"]}, {"$set": fields})
    else:
        with _MEM_LOCK:
            session_doc.update(fields)

    _append_message(
        session_doc["_id"],
        norm,
        {
            "sender": "clinician",
            "staff_id": staff["id"],
            "sender_name": staff["full_name"],
            "text": call_sentence,
            "vsl_text": call_vsl_text,
            "category": "direction",
            "send_vsl": False,
            "timestamp": called_at,
        },
    )
    _record_event(
        session_doc["_id"],
        norm,
        "called",
        actor_staff=staff,
        detail={"mode": mode, "room": room_name, "call_count": next_call_count},
    )
    return {
        "success": True,
        "ticket_number": norm,
        "call_status": mode,
        "assigned_room": room_name,
        "called_at": called_at,
        "called_at_ts": called_at_ts,
        "call_count": next_call_count,
        "call_vsl_text": call_vsl_text,
    }


def mark_patient_on_the_way(ticket_number: str) -> Dict[str, Any]:
    norm = ticket_number.strip().upper()
    existing = _find_session_by_ticket(norm, include_served=False)
    if not existing:
        raise HTTPException(status_code=404, detail=f"Không tìm thấy số phiếu {norm}")

    acked_at = _now_hms()
    room_name = existing.get("assigned_room") or "phòng khám"
    ack_data = {
        "action": "understood",
        "note": f"Đã thấy thông báo gọi lượt — Đang vào {room_name}",
        "acked_at": acked_at,
    }
    doctor_reply = existing.get("doctor_reply")
    if doctor_reply:
        doctor_reply = dict(doctor_reply)
        doctor_reply["patient_ack"] = ack_data

    now_iso = _now_iso()
    db = get_db()
    if db is not None:
        update_fields: Dict[str, Any] = {
            "call_status": "on_the_way",
            "on_the_way_at": acked_at,
            "updated_at": now_iso,
        }
        if doctor_reply is not None:
            update_fields["doctor_reply"] = doctor_reply
        db.patient_sessions.update_one({"_id": existing["_id"]}, {"$set": update_fields})
    else:
        with _MEM_LOCK:
            existing["call_status"] = "on_the_way"
            existing["on_the_way_at"] = acked_at
            existing["updated_at"] = now_iso
            if doctor_reply is not None:
                existing["doctor_reply"] = doctor_reply

    _append_message(
        existing["_id"],
        norm,
        {
            "sender": "patient",
            "staff_id": None,
            "text": f"Tôi đã nhận tín hiệu gọi lượt và đang vào {room_name}.",
            "vsl_text": f"Tôi · thấy rồi · đang đi vào · {room_name}",
            "source": "ack",
            "gloss_sequence": [],
            "timestamp": acked_at,
        },
    )
    return {
        "success": True,
        "ticket_number": norm,
        "call_status": "on_the_way",
        "assigned_room": existing.get("assigned_room"),
        "on_the_way_at": acked_at,
    }


def get_ticket_status(ticket_number: str) -> Dict[str, Any]:
    norm = ticket_number.strip().upper()
    doc = _find_session_by_ticket(norm, include_served=True)
    if not doc:
        raise HTTPException(status_code=404, detail=f"Không tìm thấy số phiếu {norm}")

    today = _today_str()
    db = get_db()
    if db is not None:
        waiting_docs = list(
            db.patient_sessions.find(
                {"session_status": {"$in": ["waiting", "in_progress"]}},
                {"ticket_number": 1, "_id": 1},
            ).sort([("is_emergency", DESCENDING), ("created_at_ts", ASCENDING)])
        )
    else:
        with _MEM_LOCK:
            waiting_docs = sorted(
                [s for s in _MEM_SESSIONS if s.get("session_status") in ("waiting", "in_progress")],
                key=lambda s: (0 if s.get("is_emergency") else 1, s.get("created_at_ts", 0)),
            )

    people_ahead = 0
    if doc.get("session_status") in ("waiting", "in_progress"):
        for idx, item in enumerate(waiting_docs):
            if str(item["_id"]) == str(doc["_id"]):
                people_ahead = idx
                break

    msg_map = _get_messages_map([doc["_id"]])
    messages = msg_map.get(str(doc["_id"]), [])
    is_served = doc.get("session_status") == "served"

    return {
        "ticket_number": doc["ticket_number"],
        "patient_name": doc.get("patient_name", "Bệnh nhân VSL"),
        "status": doc.get("status", "confirmed"),
        "confirmed_text": doc.get("confirmed_text", ""),
        "session_status": doc.get("session_status", "waiting"),
        "kiosk_id": doc.get("kiosk_id"),
        "assigned_staff_id": str(doc["assigned_staff_id"]) if doc.get("assigned_staff_id") else None,
        "assigned_staff_name": doc.get("assigned_staff_name"),
        "call_status": "served" if is_served else doc.get("call_status", "waiting"),
        "assigned_room": doc.get("assigned_room"),
        "called_at": doc.get("called_at"),
        "called_at_ts": doc.get("called_at_ts"),
        "on_the_way_at": doc.get("on_the_way_at"),
        "call_count": int(doc.get("call_count") or 0),
        "call_vsl_text": doc.get("call_vsl_text"),
        "qr_pass_enabled": bool(doc.get("qr_pass_enabled", False)),
        "people_ahead": 0 if is_served else people_ahead,
        "total_waiting": len(waiting_docs),
        "is_emergency": bool(doc.get("is_emergency", False)) and not is_served,
        "created_at": doc.get("created_at_hms") or doc.get("created_at"),
        "specialty": (doc.get("semantic_frame") or {}).get("specialty"),
        "doctor_reply": doc.get("doctor_reply"),
        "messages": messages,
    }


def serve_ticket(ticket_number: str, staff: Dict[str, Any]) -> Dict[str, Any]:
    norm = ticket_number.strip().upper()
    existing = _find_session_by_ticket(norm, include_served=False)
    if not existing:
        raise HTTPException(status_code=404, detail=f"Không tìm thấy số phiếu {norm}")

    session_doc = _ensure_staff_can_operate(existing, staff)
    now_iso = _now_iso()
    today = _today_str()
    fields = {
        "session_status": "served",
        "call_status": "served",
        "served_at": now_iso,
        "served_by_staff_id": staff["id"],
        "updated_at": now_iso,
    }

    db = get_db()
    if db is not None:
        db.patient_sessions.update_one({"_id": session_doc["_id"]}, {"$set": fields})
        served_count = db.patient_sessions.count_documents(
            {"session_date": today, "session_status": "served"}
        )
    else:
        with _MEM_LOCK:
            session_doc.update(fields)
            served_count = sum(
                1 for s in _MEM_SESSIONS
                if s.get("session_date") == today and s.get("session_status") == "served"
            )

    _unbind_ticket_from_kiosks(norm)
    _record_event(session_doc["_id"], norm, "served", actor_staff=staff)
    return {"success": True, "served_count": served_count}
