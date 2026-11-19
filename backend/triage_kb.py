"""
triage_kb.py
------------
Bộ nạp và truy xuất Kho tri thức phân luồng y tế (triage_kb.json).
Phục vụ 2 mục tiêu:
1. Chạy hoàn toàn offline cho tầng Rule + Retrieval hiện tại (tách khoa rạch ròi,
   bắt cờ đỏ cấp cứu theo triệu chứng và gợi ý câu hỏi theo slot còn thiếu).
2. Làm tầng Retriever chuẩn (Top-K Knowledge Nodes + Graph Edges) sẵn sàng cấp ngữ cảnh
   cho RAG + Prompting đa lượt ở bước nâng cấp tiếp theo.
"""

import json
import re
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

KB_PATH = Path(__file__).resolve().parent / "data" / "triage_kb.json"


def _normalize_text(text: str) -> str:
    cleaned = re.sub(r"[,.!:()\[\]\"]+", " ", (text or "").upper())
    cleaned = re.sub(r"\?", " ? ", cleaned)
    cleaned = re.sub(r"\s*;\s*", " ; ", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def _tokenize_upper(text_upper: str, gloss_sequence: Optional[List[str]] = None) -> List[str]:
    tokens: List[str] = []
    for g in gloss_sequence or []:
        tok = g.upper().strip()
        if tok and tok not in tokens:
            tokens.append(tok)
    for w in text_upper.split():
        if w and w not in {";", "?"} and w not in tokens:
            tokens.append(w)
    return tokens


def _match_trigger(trigger: str, text_upper: str, tokens: List[str]) -> bool:
    trg = trigger.upper().strip()
    if not trg:
        return False
    if trg in tokens:
        return True
    trg_space = trg.replace("-", " ")
    # Khớp ranh giới cụm từ để tránh bắt nhầm tiền tố (VD: "HO" không khớp "KHÓ" hay "CHO")
    pattern = rf"(?:^|[\s;]){re.escape(trg_space)}(?=$|[\s;?])"
    if re.search(pattern, text_upper):
        return True
    if "-" in trg:
        pattern_dash = rf"(?:^|[\s;]){re.escape(trg)}(?=$|[\s;?])"
        if re.search(pattern_dash, text_upper):
            return True
    return False


_NEGATION_PREFIX = r"(?:KHÔNG|CHƯA|HẾT|ĐỠ|KHÔNG\s+BỊ|KHÔNG\s+CÓ|CHƯA\s+TỪNG|KHÔNG\s+CÒN|HẾT\s+HẲN)"
_VSL_NEGATION_SUFFIX = r"(?:KHÔNG|KHÔNG\s+CÓ|KHÔNG-CÓ|CHƯA|HẾT(?:\s+RỒI)?|HẾT-RỒI|KHÔNG\s+CÒN|KHÔNG-CÒN|ĐỠ(?:\s+RỒI)?)"


def _strip_trigger_negations_in_clause(clause: str, trg_variant: str) -> str:
    """Loại bỏ cụm trigger bị phủ định theo cả trật tự tiếng Việt (tiền vị) và VSL (hậu vị) trong 1 mệnh đề."""
    prefix_pat = rf"(?:^|\s){_NEGATION_PREFIX}\s+(?:BỊ\s+|CÓ\s+|CẢM\s+THẤY\s+)?{re.escape(trg_variant)}(?=$|\s)"
    out = re.sub(prefix_pat, " ", clause)
    # Phủ định đặt cuối câu kiểu VSL (VD: "TÔI THỞ-KHÓ KHÔNG", "NGỰC ĐAU HẾT RỒI"),
    # bỏ qua nếu mệnh đề là câu hỏi "CÓ ... KHÔNG" (không nhầm "KHÔNG CÓ") hoặc có dấu hiệu hỏi.
    q_check = re.sub(r"(?:^|\s)KHÔNG\s+CÓ(?=$|\s)", " ", out)
    is_yes_no_question = bool(
        re.search(r"(?:^|\s)(?:CÓ|PHẢI|ĐƯỢC|BÁC\s+SĨ\s+HỎI|HỎI\s+TÔI)(?=$|\s)", q_check)
        or out.rstrip().endswith("?")
    )
    if not is_yes_no_question:
        suffix_pat = (
            rf"(?:^|\s){re.escape(trg_variant)}"
            rf"(?:\s+(?:RỒI|NHIỀU|LẮM))?\s+{_VSL_NEGATION_SUFFIX}(?=$|\s)"
        )
        out = re.sub(suffix_pat, " ", out)
    return re.sub(r"\s+", " ", out).strip()


def _match_non_negated_trigger(trigger: str, text_upper: str, tokens: List[str]) -> bool:
    """Khớp trigger nhưng bỏ qua nếu bị phủ định trước (tiếng Việt) hoặc sau (VSL) trong cùng mệnh đề."""
    if not _match_trigger(trigger, text_upper, tokens):
        return False

    trg_raw = trigger.upper().strip()
    trg_space = trg_raw.replace("-", " ")
    variants = [trg_space] if trg_space == trg_raw else [trg_space, trg_raw]

    clauses = [c.strip() for c in text_upper.split(";") if c.strip()] or [text_upper]
    stripped_clauses: List[str] = []
    changed = False
    for clause in clauses:
        new_clause = clause
        for v in variants:
            new_clause = _strip_trigger_negations_in_clause(new_clause, v)
        if new_clause != clause:
            changed = True
        if new_clause:
            stripped_clauses.append(new_clause)

    if changed:
        stripped = " ; ".join(stripped_clauses)
        filtered_tokens = [t for t in tokens if t != trg_raw]
        return _match_trigger(trigger, stripped, filtered_tokens)
    return True


class TriageKnowledgeBase:
    """Quản lý truy xuất node tri thức phân luồng và trích xuất slot hội thoại."""

    def __init__(self, kb_path: Path = KB_PATH):
        self.kb_path = kb_path
        self.data: Dict[str, Any] = {}
        self.nodes: List[Dict[str, Any]] = []
        self.emergency_triggers: List[str] = []
        self.slot_patterns: Dict[str, List[Dict[str, Any]]] = {}
        self._load()

    def _load(self) -> None:
        if not self.kb_path.exists():
            raise FileNotFoundError(f"Không tìm thấy kho tri thức phân luồng tại {self.kb_path}")
        with open(self.kb_path, "r", encoding="utf-8") as f:
            self.data = json.load(f)
        self.nodes = self.data.get("nodes", [])
        self.emergency_triggers = self.data.get("emergency_global_triggers", [])
        self.slot_patterns = self.data.get("slot_patterns", {})

    def collect_patient_context(
        self,
        gloss_sequence: Optional[List[str]] = None,
        translation: Optional[str] = None,
        dialogue_history: Optional[List[Dict[str, Any]]] = None,
    ) -> Tuple[str, str, List[str]]:
        """
        Gom lượt hiện tại và lịch sử tin nhắn phía bệnh nhân (nếu có) thành ngữ cảnh thống nhất.
        Trả về: (latest_raw_text, combined_text_upper, combined_tokens)
        """
        patient_texts: List[str] = []
        merged_glosses: List[str] = []

        for msg in dialogue_history or []:
            if msg.get("sender") == "patient":
                txt = (msg.get("text") or "").strip()
                if txt and txt not in patient_texts:
                    patient_texts.append(txt)
                msg_glosses = [g.upper().strip() for g in (msg.get("gloss_sequence") or []) if g and g.strip()]
                if msg_glosses:
                    gloss_clause = " ".join(msg_glosses)
                    if gloss_clause not in patient_texts:
                        patient_texts.append(gloss_clause)
                    for gu in msg_glosses:
                        if gu not in merged_glosses:
                            merged_glosses.append(gu)

        latest_raw = (translation or "").strip() or " ".join(gloss_sequence or []).strip()
        if latest_raw and latest_raw not in patient_texts:
            patient_texts.append(latest_raw)
        cur_glosses = [g.upper().strip() for g in (gloss_sequence or []) if g and g.strip()]
        if cur_glosses:
            gloss_clause = " ".join(cur_glosses)
            if gloss_clause not in patient_texts:
                patient_texts.append(gloss_clause)
            for gu in cur_glosses:
                if gu not in merged_glosses:
                    merged_glosses.append(gu)

        combined_raw = " ; ".join(patient_texts) if patient_texts else latest_raw
        combined_upper = _normalize_text(combined_raw)
        combined_tokens = _tokenize_upper(combined_upper, merged_glosses)
        return latest_raw, combined_upper, combined_tokens

    def extract_slots(self, text_upper: str, tokens: List[str]) -> Dict[str, Optional[str]]:
        """Trích xuất các slot lâm sàng (onset, severity, body_location, allergy_status, medication_status)."""
        slots: Dict[str, Optional[str]] = {
            "onset": None,
            "severity": None,
            "body_location": None,
            "allergy_status": "not_confirmed",
            "medication_status": "unknown",
        }

        # Ưu tiên bắt động mọi mốc thời gian dạng số bất kỳ trước (VD: "5 ngày", "2 tuần", "4 tháng")
        m_onset = re.search(
            r"\b(\d+(?:[.,]\d+)?)[-\s]*(NGÀY|TUẦN|THÁNG|GIỜ|NĂM)\b",
            text_upper,
        )
        if m_onset:
            slots["onset"] = f"khoảng {m_onset.group(1)} {m_onset.group(2).lower()} trước"

        for slot_key in ("onset", "severity", "body_location"):
            if slots[slot_key]:
                continue
            for rule in self.slot_patterns.get(slot_key, []):
                if any(_match_trigger(t, text_upper, tokens) for t in rule.get("triggers", [])):
                    slots[slot_key] = rule.get("value")
                    break

        for rule in self.slot_patterns.get("allergy", []):
            if any(_match_trigger(t, text_upper, tokens) for t in rule.get("triggers", [])):
                slots["allergy_status"] = rule.get("status", "confirmed")
                break

        # Bắt phủ định/khẳng định đặt cuối câu theo trật tự VSL (VD: "DỊ-ỨNG KHÔNG", "THUỐC UỐNG CHƯA")
        clauses = [c.strip() for c in text_upper.split(";") if c.strip()] or [text_upper]
        if slots["allergy_status"] == "not_confirmed":
            for clause in clauses:
                if clause.endswith("?") or re.search(r"\b(?:PHẢI|ĐƯỢC|BÁC\s+SĨ\s+HỎI)\b", clause):
                    continue
                if re.search(
                    r"\b(?:DỊ\s+ỨNG(?:\s+THUỐC)?|DỊ-ỨNG)(?:\s+THUỐC)?\s+(?:KHÔNG|CHƯA|KHÔNG\s+CÓ|KHÔNG-CÓ)\b",
                    clause,
                ) and not re.search(r"\bCÓ\s+(?:BỊ\s+)?(?:DỊ\s+ỨNG|DỊ-ỨNG)\b", clause):
                    slots["allergy_status"] = "confirmed_none"
                    break
                if re.search(
                    r"\b(?:DỊ\s+ỨNG(?:\s+THUỐC)?|DỊ-ỨNG)(?:\s+THUỐC)?\s+(?:CÓ|BỆNH|BỊ|NHIỀU|RỒI)\b",
                    clause,
                ):
                    slots["allergy_status"] = "confirmed_yes"
                    break

        for rule in self.slot_patterns.get("medication", []):
            if any(_match_trigger(t, text_upper, tokens) for t in rule.get("triggers", [])):
                slots["medication_status"] = rule.get("status", "confirmed")
                break

        if slots["medication_status"] == "unknown":
            for clause in clauses:
                if clause.endswith("?") or re.search(r"\b(?:PHẢI|ĐƯỢC|BÁC\s+SĨ\s+HỎI)\b", clause):
                    continue
                if re.search(
                    r"\b(?:THUỐC(?:\s+(?:UỐNG|BÔI|DÙNG))?|THUỐC-UỐNG)\s+(?:GÌ\s+)?(?:CHƯA|KHÔNG|KHÔNG\s+CÓ|KHÔNG-CÓ)\b",
                    clause,
                ):
                    slots["medication_status"] = "confirmed_none"
                    break
                if re.search(
                    r"\b(?:THUỐC(?:\s+(?:UỐNG|BÔI|DÙNG))?|THUỐC-UỐNG)\s+(?:RỒI|ĐANG|MỖI-NGÀY|HÀNG\s+NGÀY|CÓ)\b",
                    clause,
                ):
                    slots["medication_status"] = "confirmed_active"
                    break

        return slots

    def retrieve_nodes(
        self,
        text_upper: str,
        tokens: List[str],
        top_k: int = 3,
    ) -> List[Dict[str, Any]]:
        """
        Truy xuất Top-K node tri thức khớp nhất từ triage_kb.json.
        Dùng chung cho cả tầng Offline hiện tại và tầng RAG Context ở bước sau.
        """
        # Loại bỏ các cụm phủ định khi trả lời câu hỏi sàng lọc (cả tiền vị tiếng Việt lẫn hậu vị VSL)
        # để tránh kéo nhầm sang node Da liễu khi bệnh nhân đang trả lời về dị ứng thuốc.
        retrieval_text = re.sub(
            r"\b(?:KHÔNG|CHƯA|CHƯA TỪNG)\s+(?:BỊ\s+|CÓ\s+)?(?:DỊ\s+ỨNG(?:\s+THUỐC)?|DỊ-ỨNG)\b",
            " ",
            text_upper,
        )
        retrieval_clauses = []
        for clause in [c.strip() for c in retrieval_text.split(";") if c.strip()]:
            if not clause.endswith("?") and not re.search(r"\bCÓ\s+(?:BỊ\s+)?(?:DỊ\s+ỨNG|DỊ-ỨNG)\b", clause):
                clause = re.sub(
                    r"\b(?:DỊ\s+ỨNG(?:\s+THUỐC)?|DỊ-ỨNG)(?:\s+THUỐC)?\s+(?:KHÔNG|CHƯA|KHÔNG\s+CÓ|KHÔNG-CÓ)\b",
                    " ",
                    clause,
                )
            retrieval_clauses.append(re.sub(r"\s+", " ", clause).strip())
        retrieval_text = " ; ".join(c for c in retrieval_clauses if c)
        retrieval_tokens = [
            t for t in tokens
            if not (t == "DỊ-ỨNG" and retrieval_text != text_upper and "DỊ ỨNG" not in retrieval_text and "DỊ-ỨNG" not in retrieval_text)
        ]

        scored: List[Tuple[float, int, Dict[str, Any], List[str]]] = []

        for node in self.nodes:
            matched_triggers: List[str] = []
            gloss_hits = 0
            text_hits = 0
            matcher = (
                _match_non_negated_trigger
                if node.get("intent") == "emergency"
                else _match_trigger
            )

            for g in node.get("gloss_triggers", []):
                if matcher(g, retrieval_text, retrieval_tokens):
                    gloss_hits += 1
                    matched_triggers.append(g)

            for kw in node.get("text_keywords", []):
                if matcher(kw, retrieval_text, retrieval_tokens):
                    text_hits += 1
                    if kw not in matched_triggers:
                        matched_triggers.append(kw)

            total_hits = gloss_hits + text_hits
            if total_hits == 0:
                continue

            priority = int(node.get("priority", 0))
            # Cụm từ dài hơn (VD: "SIÊU ÂM TIM" vs "SIÊU ÂM") được thưởng điểm cụ thể
            specificity = max((len(t) for t in matched_triggers), default=0) * 0.1
            score = priority + total_hits * 2.5 + specificity
            scored.append((score, priority, node, matched_triggers))

        scored.sort(key=lambda item: (item[0], item[1]), reverse=True)

        results: List[Dict[str, Any]] = []
        for score, _, node, triggers in scored[:top_k]:
            item = dict(node)
            item["_score"] = round(score, 2)
            item["_matched_triggers"] = triggers
            results.append(item)
        return results

    def check_emergency(
        self,
        matched_nodes: List[Dict[str, Any]],
        text_upper: str,
        tokens: List[str],
    ) -> Optional[Dict[str, Any]]:
        """Kiểm tra cờ đỏ toàn cục và cạnh red_flags trên các node triệu chứng vừa khớp."""
        if any(_match_non_negated_trigger(t, text_upper, tokens) for t in self.emergency_triggers):
            emg_node = next((n for n in self.nodes if n.get("id") == "emergency_critical"), None)
            if emg_node:
                return {
                    "specialty": emg_node["specialty"],
                    "alert": "Phát hiện dấu hiệu nguy hiểm cần kiểm tra sinh hiệu và xử trí ngay!",
                    "suggested_action": emg_node["suggested_action"],
                    "responses": emg_node.get("default_responses", []),
                }

        for node in matched_nodes:
            rf = node.get("red_flags")
            if not rf:
                continue
            if any(_match_non_negated_trigger(t, text_upper, tokens) for t in rf.get("triggers", [])):
                emg_node = next((n for n in self.nodes if n.get("id") == "emergency_critical"), None)
                return {
                    "specialty": rf.get("escalate_to") or "Khoa Cấp cứu (Hồi sức cấp cứu)",
                    "alert": rf.get("alert") or "Phát hiện dấu hiệu cảnh báo đỏ đi kèm triệu chứng!",
                    "suggested_action": emg_node["suggested_action"] if emg_node else "Chuyển ngay khu vực Cấp cứu.",
                    "responses": emg_node.get("default_responses", []) if emg_node else [
                        "Y tá đang đến hỗ trợ bạn ngay",
                        "Hãy ngồi yên và thở đều",
                    ],
                }
        return None

    def build_follow_up_questions(
        self,
        matched_nodes: List[Dict[str, Any]],
        slots: Dict[str, Optional[str]],
        max_questions: int = 3,
    ) -> Tuple[List[str], List[str]]:
        """
        Sinh danh sách:
        - review_reasons: những ô thông tin lâm sàng còn thiếu.
        - quick_responses: câu hỏi tiếp theo được thiết kế riêng cho triệu chứng đó
          (tự động bỏ qua câu đã có câu trả lời ở các lượt trước).
        """
        review_reasons: List[str] = []
        quick_questions: List[str] = []
        seen_slots: Set[str] = set()

        slot_labels = {
            "body_location": "Chưa rõ vị trí cụ thể",
            "onset": "Chưa rõ thời điểm khởi phát triệu chứng",
            "severity": "Chưa rõ mức độ nặng/nhẹ",
            "allergy": "Tiền sử dị ứng thuốc: Chưa xác nhận",
        }

        for node in matched_nodes:
            if node.get("intent") not in {"symptom_report", "specialty_ent_dental", "specialty_other"}:
                continue
            fmap = node.get("follow_up_questions", {})
            for slot_name in node.get("required_slots", []):
                is_missing = (
                    slots.get("allergy_status") == "not_confirmed"
                    if slot_name == "allergy"
                    else not slots.get(slot_name)
                )
                if not is_missing or slot_name in seen_slots:
                    continue
                seen_slots.add(slot_name)
                label = slot_labels.get(slot_name)
                if label and label not in review_reasons:
                    review_reasons.append(label)
                q = fmap.get(slot_name)
                if q and q not in quick_questions:
                    quick_questions.append(q)

        # Nếu bệnh nhân đã trả lời đủ các slot lâm sàng, gợi ý câu xác nhận chuyển phòng khám
        if not quick_questions and matched_nodes:
            primary = matched_nodes[0]
            defaults = primary.get("default_responses", [])
            for resp in defaults:
                if resp not in quick_questions:
                    quick_questions.append(resp)
            if primary.get("intent") == "symptom_report":
                handoff = f"Đã ghi nhận đủ thông tin, mời bạn vào {primary.get('specialty', 'Phòng khám')}"
                quick_questions.insert(0, handoff)

        return review_reasons, quick_questions[:max_questions]

    def get_default_registration_node(self) -> Dict[str, Any]:
        node = next((n for n in self.nodes if n.get("id") == "registration_default"), None)
        if node:
            return node
        return {
            "id": "registration_default",
            "intent": "registration",
            "specialty": "Bàn Đăng ký khám / Quầy Tiếp đón",
            "default_responses": [
                "Đã nhận thông tin, mời bạn ngồi chờ gọi số",
                "Mời bạn xuất trình thẻ BHYT / CCCD",
            ],
            "suggested_action": "Xác nhận thông tin hành chính, cấp số thứ tự và hướng dẫn bàn tiếp nhận.",
        }

    def get_node_by_id(self, node_id: Optional[str]) -> Optional[Dict[str, Any]]:
        if not node_id:
            return None
        return next((n for n in self.nodes if n.get("id") == node_id), None)

    def format_rag_context(self, matched_nodes: List[Dict[str, Any]]) -> str:
        """
        Đóng gói ngữ cảnh tri thức từ `triage_kb.json` cho tầng RAG + Gemini (Bước 3):
        gồm chi tiết Top node khớp sơ bộ và danh mục rút gọn toàn bộ 18 node để LLM
        vẫn phân loại đúng khi bệnh nhân diễn đạt đồng nghĩa hoặc ngoài từ khóa.
        """
        matched_ids = {n.get("id") for n in matched_nodes}
        top_lines: List[str] = []
        for node in matched_nodes:
            rf = node.get("red_flags") or {}
            rf_note = f" | RedFlags: {', '.join(rf.get('triggers', [])[:6])}" if rf else ""
            req_slots = ", ".join(node.get("required_slots", [])) or "không"
            top_lines.append(
                f"- [{node.get('id')}] ({node.get('intent')}) Khoa: {node.get('specialty')} | "
                f"Triệu chứng/Chủ đề: {node.get('title')} | Cần hỏi: [{req_slots}]"
                f"{rf_note} | Hướng dẫn: {node.get('clinical_guideline', '')}"
            )

        catalog_lines: List[str] = []
        for node in self.nodes:
            nid = node.get("id")
            if nid in matched_ids:
                continue
            syms = ", ".join(node.get("symptoms", []))
            catalog_lines.append(
                f"- [{nid}] ({node.get('intent')}) Khoa: {node.get('specialty')} | "
                f"{node.get('title')}{f' ({syms})' if syms else ''}"
            )

        sections = []
        if top_lines:
            sections.append("TOP NODE TRI THỨC KHỚP SƠ BỘ:\n" + "\n".join(top_lines))
        sections.append("DANH MỤC NODE TRI THỨC KHÁC TRONG BỆNH VIỆN:\n" + "\n".join(catalog_lines))
        return "\n\n".join(sections)


triage_kb = TriageKnowledgeBase()
