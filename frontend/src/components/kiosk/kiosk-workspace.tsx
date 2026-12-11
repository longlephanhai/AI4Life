import * as React from "react"
import { HandHeart, Languages, Monitor, UserCheck, Video, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Dialog } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { CameraStage } from "@/components/kiosk/camera-stage"
import { ConfirmationBanner } from "@/components/kiosk/confirmation-banner"
import { DialogueSession } from "@/components/kiosk/dialogue-session"
import { FallbackAssistantPanel } from "@/components/kiosk/fallback-assistant-panel"
import { RecognitionPanel } from "@/components/kiosk/recognition-panel"
import { useToast } from "@/components/ui/toast"
import { api } from "@/lib/api"
import {
  formatKioskLabel,
  isKioskSetupMode,
  resolveInitialKioskId,
  saveKioskId,
} from "@/lib/kiosk-identity"
import {
  extractClausesFromRecognition,
  formatOodSuggestions,
  mergeCapturedClauses,
  resolveVslDisplayText,
  type CapturedVslClause,
} from "@/lib/vsl-format"
import {
  useAcknowledgeDoctorReply,
  useConfirmCase,
  useConfirmOnTheWay,
  useKioskState,
  useParseSemantic,
  useRecognizeVideo,
  useSampleKeypoints,
  useSendPatientMessage,
  useTicketStatus,
} from "@/hooks/use-signbridge"
import type {
  RecognitionStatus,
  SampleKeypointsResponse,
  SemanticFrame,
} from "@/lib/types"

export function KioskWorkspace() {
  const { pushToast } = useToast()
  const parseMutation = useParseSemantic()
  const recognizeMutation = useRecognizeVideo()
  const sampleKeypointsMutation = useSampleKeypoints()
  const confirmMutation = useConfirmCase()
  const ackMutation = useAcknowledgeDoctorReply()
  const onTheWayMutation = useConfirmOnTheWay()
  const sendPatientMsgMutation = useSendPatientMessage()

  const [isManuallyEdited, setIsManuallyEdited] = React.useState(false)
  const [samplePlaybackData, setSamplePlaybackData] =
    React.useState<SampleKeypointsResponse | null>(null)
  const [glosses, setGlosses] = React.useState<string[]>([])
  const [translation, setTranslation] = React.useState<string>("")
  const [vslText, setVslText] = React.useState<string | null>(null)
  const [showVslOrder, setShowVslOrder] = React.useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem("vsl_dual_text_mode")
      return saved === null ? true : saved === "true"
    } catch {
      return true
    }
  })
  const [confidence, setConfidence] = React.useState<number>(0)
  const [isRecognized, setIsRecognized] = React.useState<boolean>(true)
  const [recognitionStatus, setRecognitionStatus] =
    React.useState<RecognitionStatus>("recognized")
  const [fallbackMessage, setFallbackMessage] = React.useState<string | null>(null)
  const [frame, setFrame] = React.useState<SemanticFrame | null>(null)
  const [activeVideoName, setActiveVideoName] = React.useState<string | null>(null)
  const [kioskId, setKioskId] = React.useState<string>(resolveInitialKioskId)
  const [isSetupOpen, setIsSetupOpen] = React.useState<boolean>(isKioskSetupMode)
  const [setupInput, setSetupInput] = React.useState<string>(kioskId)
  const [boundTicket, setBoundTicket] = React.useState<string | null>(null)
  const [boundStaffName, setBoundStaffName] = React.useState<string | null>(null)
  const [boundPatientName, setBoundPatientName] = React.useState<string | null>(null)
  const [activeTicket, setActiveTicket] = React.useState<string | null>(null)
  const [standaloneMode, setStandaloneMode] = React.useState(false)
  const kioskStateQuery = useKioskState(kioskId, true)
  const ticketStatusQuery = useTicketStatus(activeTicket)
  const [capturedClauses, setCapturedClauses] = React.useState<
    CapturedVslClause[]
  >([])
  const [isAppendingClause, setIsAppendingClause] = React.useState(false)
  const [appendNotice, setAppendNotice] = React.useState<string | null>(null)
  const [oodSuggestions, setOodSuggestions] = React.useState<string[]>([])
  const [oodSimilarity, setOodSimilarity] = React.useState<number | null>(null)

  // Người dùng chủ động mở bảng chạm trực quan Zero-Typing (khi không thuộc ký hiệu hoặc muốn chọn lại)
  const [forceShowFallback, setForceShowFallback] = React.useState(false)

  const syncMergedClauses = React.useCallback(
    (nextClauses: CapturedVslClause[]) => {
      setCapturedClauses(nextClauses)
      if (nextClauses.length === 0) {
        setGlosses([])
        setTranslation("")
        setVslText(null)
        setConfidence(0)
        setFrame(null)
        return
      }
      const { mergedText, mergedGlosses, mergedVslText, avgConfidence } =
        mergeCapturedClauses(nextClauses)

      setGlosses(mergedGlosses)
      setTranslation(mergedText)
      setVslText(mergedVslText)
      setConfidence(avgConfidence)
      parseMutation.mutate(
        { gloss_sequence: mergedGlosses, translation: mergedText },
        {
          onSuccess: (parsed) => {
            setFrame(parsed)
          },
        },
      )
    },
    [parseMutation],
  )

  React.useEffect(() => {
    try {
      window.localStorage.setItem("vsl_dual_text_mode", String(showVslOrder))
    } catch {
      // ignore storage errors
    }
  }, [showVslOrder])

  React.useEffect(() => {
    if (activeTicket) {
      sessionStorage.setItem("vsl_active_ticket", activeTicket)
    }
  }, [activeTicket])

  const loadSampleKeypointsAndInfer = React.useCallback(
    (sampleId: string, showToast = false) => {
      sampleKeypointsMutation.mutate(sampleId, {
        onSuccess: (data) => {
          setIsManuallyEdited(false)
          setSamplePlaybackData(data)
          const rec = data.recognition
          const recognized = rec.is_recognized !== false
          setIsRecognized(recognized)
          setRecognitionStatus(rec.recognition_status ?? "recognized")
          setFallbackMessage(rec.fallback_message ?? null)
          setOodSuggestions([])
          setOodSimilarity(null)
          setGlosses(rec.gloss_sequence)
          setTranslation(rec.translation)
          setVslText(
            rec.vsl_text ??
              resolveVslDisplayText({
                glosses: rec.gloss_sequence,
                vietnameseText: rec.translation,
              }),
          )
          setConfidence(rec.confidence)
          setFrame(rec.semantic_frame)
          setIsAppendingClause(false)
          setCapturedClauses(
            recognized && rec.translation
              ? [
                  {
                    translation: rec.translation,
                    glosses: rec.gloss_sequence,
                    confidence: rec.confidence,
                  },
                ]
              : [],
          )
          setForceShowFallback(false)
          if (showToast) {
            pushToast({
              title: `Đang phát mẫu ${data.video_id}`,
              description: `SLTModel suy luận: "${rec.translation}" (${(rec.confidence * 100).toFixed(1)}%)`,
              tone: "success",
            })
          }
        },
      })
    },
    [pushToast, sampleKeypointsMutation],
  )

  // Phương thức 1 không nhận diện được (Out-of-vocabulary hoặc dưới ngưỡng an toàn) ➔ Kích hoạt 5 Phương án dự phòng
  const handleSimulateUnknownSign = () => {
    setIsManuallyEdited(false)
    setActiveTicket(null)
    setIsRecognized(false)
    setRecognitionStatus("out_of_vocabulary")
    setForceShowFallback(true) // Kích hoạt 5 Phương án dự phòng
    const msg =
      "Phương thức 1 (Ký hiệu) chưa nhận diện chắc chắn cử chỉ vừa rồi. Hệ thống đã kích hoạt 5 Phương án dự phòng để đảm bảo an toàn."
    setFallbackMessage(msg)
    setOodSuggestions([])
    setOodSimilarity(null)
    setGlosses([])
    setTranslation("")
    setVslText(null)
    setConfidence(0.34)
    setCapturedClauses([])
    setIsAppendingClause(false)
    setFrame({
      intent: "general",
      specialty: "Bàn Tiếp Nhận & Hỗ Trợ",
      visit_reason: "Ký hiệu ngoài bộ từ điển — Sử dụng 5 phương án dự phòng",
      symptoms: [],
      body_location: null,
      onset: null,
      severity: null,
      allergy_status: "not_confirmed",
      medication_status: "unknown",
      needs_human_review: true,
      review_reasons: [msg],
      summary_for_clinician:
        "Phương thức 1 không nhận diện được ký hiệu. Bệnh nhân đang sử dụng Bảng chạm trực quan Zero-Typing (Sơ đồ cơ thể / Biểu tượng triệu chứng / Câu chạm sẵn).",
      patient_confirmation_text:
        "Hệ thống chưa nhận diện được ký hiệu vừa rồi. Vui lòng chạm chọn trên bảng trực quan bên dưới (không cần gõ chữ).",
      suggested_action: "Sử dụng Sơ đồ cơ thể, Câu giao tiếp có sẵn, Nhập chữ hoặc Gọi nhân viên hỗ trợ",
      doctor_quick_responses: [
        "Mời bạn chỉ vào vị trí đau trên sơ đồ cơ thể",
        "Nhân viên y tế đang ra hỗ trợ trực tiếp",
      ],
    })
    pushToast({
      title: "Kích hoạt 5 Phương Án Dự Phòng",
      description: "Phương thức 1 không nhận diện được. Mời chọn Sơ đồ cơ thể (PA 2) hoặc Câu có sẵn (PA 3).",
      tone: "destructive",
    })
  }

  const handleUploadVideo = (file: File) => {
    setActiveVideoName(file.name)
    setIsManuallyEdited(false)
    setActiveTicket(null)

    recognizeMutation.mutate(file, {
      onSuccess: (res) => {
        const recognized = res.is_recognized !== false && Boolean(res.translation)
        const diag = res.diagnostics
        const nextOodSuggestions = !recognized
          ? formatOodSuggestions(diag?.ood_top_matches)
          : []
        const nextOodSimilarity = !recognized ? (diag?.ood_similarity ?? null) : null
        setOodSuggestions(nextOodSuggestions)
        setOodSimilarity(nextOodSimilarity)

        // Nếu đã có ký hiệu đúng trước đó mà lần quay thêm bị OOD/lỗi -> giữ nguyên toàn bộ kết quả cũ
        if (!recognized && capturedClauses.length > 0) {
          setAppendNotice(
            `${res.fallback_message || "Chưa nhận diện rõ ký hiệu vừa quay thêm."} Các ký hiệu đúng trước đó vẫn được giữ nguyên.`,
          )
          pushToast({
            title: "Chưa nhận diện rõ ký hiệu vừa quay thêm",
            description: diag
              ? `Thu nhận ${diag.num_frames} frames (${diag.duration_seconds}s, tay: ${diag.hand_ratio}%). Các câu trước đó vẫn được giữ nguyên.`
              : "Các câu đúng trước đó vẫn được giữ nguyên để bạn quay lại hoặc bấm gửi.",
            tone: "destructive",
          })
          return
        }

        setAppendNotice(null)
        setIsRecognized(recognized)
        setRecognitionStatus(
          res.recognition_status ?? (recognized ? "recognized" : "low_confidence"),
        )
        setFallbackMessage(res.fallback_message ?? null)

        const nextItems = recognized ? extractClausesFromRecognition(res) : []

        if (recognized && isAppendingClause && capturedClauses.length > 0) {
          setIsAppendingClause(false)
          syncMergedClauses([...capturedClauses, ...nextItems])
        } else {
          setIsAppendingClause(false)
          setCapturedClauses(recognized && nextItems.length > 0 ? nextItems : [])
          setGlosses(res.gloss_sequence)
          setTranslation(res.translation)
          setVslText(
            recognized
              ? (res.vsl_text ??
                resolveVslDisplayText({
                  glosses: res.gloss_sequence,
                  vietnameseText: res.translation,
                }))
              : null,
          )
          setConfidence(res.confidence)
          setFrame(res.semantic_frame)
        }

        // Tự động phát lại khung xương chuyển động của chính video người dùng vừa gửi
        if (res.extracted_frames && res.extracted_frames.length > 0) {
          setSamplePlaybackData({
            video_id: file.name,
            sentence_id: "USER_INPUT",
            num_frames: res.extracted_frames.length,
            fps: 30,
            ground_truth_glosses: res.gloss_sequence,
            ground_truth_translation: res.translation,
            gloss_frame_boundaries: [],
            frames: res.extracted_frames,
            recognition: res,
          })
        }

        if (recognized) {
          setForceShowFallback(false)
          pushToast({
            title: "Phương thức 1: Nhận diện thành công",
            description: `Câu dịch: "${res.translation}" (${(res.confidence * 100).toFixed(0)}%)${diag ? ` • Bắt dính 2 tay: ${diag.hand_ratio}%` : ""}`,
            tone: "success",
          })
        } else {
          // Khi nhận diện thất bại (và chưa có câu đúng nào) ➔ Tự động mở 5 phương án dự phòng
          setForceShowFallback(true)
          pushToast({
            title: "Phương thức 1 chưa nhận diện được",
            description: diag
              ? `Thu nhận ${diag.num_frames} frames (${diag.duration_seconds}s). Bắt dính tay: ${diag.hand_ratio}%. Bạn có thể xem lại khung xương cử chỉ trên màn hình.`
              : "Hệ thống đã kích hoạt 5 phương án dự phòng an toàn bên cạnh.",
            tone: "destructive",
          })
        }
      },
      onError: () => {
        if (capturedClauses.length > 0) {
          setAppendNotice(
            "Không thể phân tích video vừa quay thêm — các ký hiệu đúng trước đó vẫn được giữ nguyên.",
          )
          pushToast({
            title: "Không thể phân tích video vừa quay thêm",
            description: "Các ký hiệu đúng trước đó vẫn được giữ nguyên.",
            tone: "destructive",
          })
          return
        }
        setForceShowFallback(true)
        pushToast({
          title: "Không thể phân tích video",
          description: "Đã mở 5 phương án dự phòng để bạn tiếp tục khai báo.",
          tone: "destructive",
        })
      },
    })
  }

  const handleConfirm = () => {
    if (!frame || !translation) return
    confirmMutation.mutate(
      {
        ticket_number: boundTicket ?? undefined,
        kiosk_id: kioskId,
        patient_name: boundPatientName || "Bệnh nhân VSL",
        status: isManuallyEdited ? "edited" : "confirmed",
        confirmed_text: translation,
        gloss_sequence: glosses,
        vsl_text:
          vslText ??
          resolveVslDisplayText({ glosses, vietnameseText: translation }),
        confidence,
        semantic_frame: frame,
      },
      {
        onSuccess: (res) => {
          setBoundTicket(null)
          setBoundStaffName(null)
          setBoundPatientName(null)
          setActiveTicket(res.ticket_number)
          pushToast({
            title: `Đã gửi thông tin phiếu ${res.ticket_number}`,
            description: "Hồ sơ của bạn đã được chuyển tới nhân viên tiếp nhận.",
            tone: "success",
          })
        },
      },
    )
  }

  // Khi bệnh nhân dùng PA 2 (Sơ đồ cơ thể), PA 3 (Câu có sẵn) hoặc PA 4 (Nhập chữ)
  const handleApplyFallbackText = (newText: string, glossLabel: string) => {
    parseMutation.mutate(
      { translation: newText },
      {
        onSuccess: (parsed) => {
          setIsManuallyEdited(true)
          setIsRecognized(true)
          setRecognitionStatus("recognized")
          setFallbackMessage(null)
          setOodSuggestions([])
          setOodSimilarity(null)
          setGlosses([glossLabel])
          setTranslation(newText)
          const initialVsl = resolveVslDisplayText({
            glosses: [glossLabel],
            vietnameseText: newText,
          })
          setVslText(initialVsl)
          void api
            .previewVsl(newText)
            .then((plan) => {
              if (plan.vsl_text) {
                setVslText(plan.vsl_text)
              }
            })
            .catch(() => {
              // keep client-side VSL fallback
            })
          setConfidence(1.0)
          setFrame(parsed)
          setForceShowFallback(false) // Trở về màn hình xác nhận sẵn sàng gửi
          pushToast({
            title: "Đã áp dụng nội dung dự phòng thành công",
            description: `Nội dung: "${newText}" — Bấm [ĐÚNG, GỬI BÀN TIẾP NHẬN] để lấy số khám.`,
            tone: "success",
          })
        },
      },
    )
  }

  // Phương án 5: Yêu cầu người hỗ trợ trực tiếp
  const handleRequestHumanHelp = () => {
    const helpFrame: SemanticFrame = frame ?? {
      intent: "general",
      specialty: "Quầy Hỗ Trợ & Phiên Dịch VSL",
      visit_reason: "Bệnh nhân khiếm thính yêu cầu nhân viên / phiên dịch viên hỗ trợ trực tiếp",
      symptoms: [],
      body_location: null,
      onset: null,
      severity: null,
      allergy_status: "not_confirmed",
      medication_status: "unknown",
      needs_human_review: true,
      review_reasons: ["Bệnh nhân bấm nút Gọi người hỗ trợ trực tiếp tại Kiosk (PA 5)"],
      summary_for_clinician:
        "Bệnh nhân cần nhân viên y tế hoặc phiên dịch viên ngôn ngữ ký hiệu hỗ trợ trực tiếp tại Kiosk.",
      patient_confirmation_text: "Đã gửi yêu cầu gọi người hỗ trợ.",
      suggested_action: "Điều dưỡng / Phiên dịch viên ra hỗ trợ trực tiếp tại Kiosk",
      doctor_quick_responses: [
        "Nhân viên hỗ trợ đang ra quầy Kiosk ngay",
        "Mời bạn ngồi chờ tại ghế ưu tiên số 1",
      ],
    }

    confirmMutation.mutate(
      {
        ticket_number: boundTicket ?? undefined,
        kiosk_id: kioskId,
        patient_name: boundPatientName || "Bệnh nhân VSL (Cần hỗ trợ)",
        status: "need_help",
        confirmed_text:
          translation || "Tôi cần nhân viên y tế hoặc phiên dịch viên hỗ trợ trực tiếp.",
        gloss_sequence: glosses.length > 0 ? glosses : ["YÊU-CẦU-HỖ-TRỢ"],
        confidence,
        semantic_frame: helpFrame,
      },
      {
        onSuccess: (res) => {
          setBoundTicket(null)
          setBoundStaffName(null)
          setBoundPatientName(null)
          setActiveTicket(res.ticket_number)
          pushToast({
            title: `Đã gọi hỗ trợ — Mã phiếu ${res.ticket_number}`,
            description:
              "Yêu cầu đã chuyển tới Bàn Tiếp Nhận. Nhân viên y tế / Phiên dịch viên sẽ tới hỗ trợ bạn ngay.",
            tone: "success",
          })
        },
      },
    )
  }

  const handleAcknowledge = (
    action: "understood" | "yes" | "no" | "need_help",
    note?: string,
  ) => {
    if (!activeTicket) return
    ackMutation.mutate(
      { ticketNumber: activeTicket, action, note },
      {
        onSuccess: () => {
          pushToast({
            title: "Đã phản hồi thành công",
            description: "Bàn Tiếp Nhận đã nhận được xác nhận của bạn.",
            tone: "success",
          })
        },
      },
    )
  }

  const resetKioskState = React.useCallback(
    (toastInfo?: { title: string; description: string; tone?: "default" | "success" }) => {
      setActiveTicket(null)
      setBoundTicket(null)
      setBoundStaffName(null)
      setBoundPatientName(null)
      setStandaloneMode(false)
      setIsManuallyEdited(false)
      setSamplePlaybackData(null)
      setGlosses([])
      setTranslation("")
      setVslText(null)
      setConfidence(0)
      setFrame(null)
      setCapturedClauses([])
      setIsAppendingClause(false)
      setAppendNotice(null)
      setIsRecognized(true)
      setRecognitionStatus("recognized")
      setFallbackMessage(null)
      setOodSuggestions([])
      setOodSimilarity(null)
      setForceShowFallback(false)
      sessionStorage.removeItem("vsl_active_ticket")
      pushToast(
        toastInfo ?? {
          title: "Sẵn sàng đón lượt khám mới",
          description: "Màn hình Kiosk đã trở về chế độ Khai báo ban đầu.",
        },
      )
    },
    [pushToast],
  )

  const handleResetKiosk = () => {
    resetKioskState()
  }

  const activeCase = ticketStatusQuery.data ?? null

  const seenActiveTicketInQueueRef = React.useRef<string | null>(null)
  const lastKioskServerTicketRef = React.useRef<string | null>(null)

  React.useEffect(() => {
    const state = kioskStateQuery.data
    if (!state) return
    const serverTicket = state.active_ticket ?? null
    const session = state.active_session ?? null

    if (serverTicket && session) {
      lastKioskServerTicketRef.current = serverTicket
      if (session.status === "awaiting_intake") {
        if (boundTicket !== serverTicket) {
          setActiveTicket(null)
          setBoundTicket(serverTicket)
          setBoundStaffName(session.assigned_staff_name ?? null)
          setBoundPatientName(session.patient_name ?? null)
          setTranslation("")
          setGlosses([])
          setVslText(null)
          setFrame(null)
          setCapturedClauses([])
          setForceShowFallback(false)
          pushToast({
            title: `Phiên #${serverTicket} đã sẵn sàng`,
            description: `${session.assigned_staff_name || "Nhân viên tiếp nhận"} vừa mở phiên cho bạn trên màn hình này.`,
            tone: "success",
          })
        }
      } else {
        setBoundTicket(null)
        setBoundStaffName(null)
        setBoundPatientName(null)
        if (activeTicket !== serverTicket) {
          setActiveTicket(serverTicket)
        }
      }
      return
    }

    if (!serverTicket && lastKioskServerTicketRef.current) {
      const prevTicket = lastKioskServerTicketRef.current
      lastKioskServerTicketRef.current = null
      if (boundTicket === prevTicket || activeTicket === prevTicket) {
        resetKioskState({
          title: `Đã kết thúc phiên #${prevTicket} trên ${kioskId}`,
          description: "Màn hình đã trở về trạng thái sẵn sàng cho lượt tiếp theo.",
          tone: "success",
        })
      }
    }
  }, [kioskStateQuery.data, boundTicket, activeTicket, kioskId, pushToast, resetKioskState])

  React.useEffect(() => {
    if (!activeTicket) {
      seenActiveTicketInQueueRef.current = null
      return
    }
    if (!activeCase) return

    const isServed =
      activeCase.call_status === "served" ||
      activeCase.session_status === "served"

    if (!isServed) {
      seenActiveTicketInQueueRef.current = activeTicket
      return
    }

    const finishedTicket = activeTicket
    seenActiveTicketInQueueRef.current = null
    resetKioskState({
      title: `Đã hoàn tất tiếp nhận phiếu ${finishedTicket}`,
      description:
        "Màn hình Kiosk đã tự động quay về trang bắt đầu để đón người tiếp theo.",
      tone: "success",
    })
  }, [activeTicket, activeCase, resetKioskState])

  const doctorReply = activeCase?.doctor_reply ?? null

  const handleSendDialogueMessage = (payload: {
    text: string
    source: "vsl" | "body_map" | "quick_reply" | "text"
    gloss_sequence?: string[]
    vsl_text?: string | null
  }) => {
    if (!activeTicket) return
    sendPatientMsgMutation.mutate(
      { ticketNumber: activeTicket, ...payload },
      {
        onSuccess: () => {
          pushToast({
            title: "Đã gửi phản hồi",
            description: "Bàn Tiếp Nhận đã nhận được câu trả lời của bạn.",
            tone: "success",
          })
        },
      },
    )
  }

  // Điều kiện kích hoạt 5 Phương án dự phòng: CHỈ KHI phương thức 1 không được HOẶC người bệnh bấm mở
  const showFallbackOptions = !isRecognized || forceShowFallback

  return (
    <div className={`flex w-full flex-col ${activeTicket ? "gap-2 lg:gap-3" : "gap-6"}`}>
      {/* Thanh chọn kiểu chữ Song ngữ (Tiếng Việt + Trật tự ngữ pháp VSL) */}
      <div
        className={`flex items-center justify-between gap-2 rounded-xl border bg-muted/35 px-3 ${
          activeTicket ? "flex-nowrap py-1.5" : "flex-wrap px-4 py-2.5"
        }`}
      >
        <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <Languages className="size-4 shrink-0 text-primary" aria-hidden />
          <span className={activeTicket ? "hidden lg:inline" : ""}>
            Chế độ hiển thị chữ cho người thăm khám:{" "}
            <strong className="text-foreground">
              {showVslOrder
                ? "Song ngữ (Tiếng Việt + Ngữ pháp VSL ở dưới)"
                : "Chỉ Tiếng Việt chuẩn"}
            </strong>
          </span>
          {activeTicket && (
            <span className="truncate font-semibold text-foreground lg:hidden">
              {showVslOrder ? "Song ngữ Việt + VSL" : "Chỉ Tiếng Việt"}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => setShowVslOrder((prev) => !prev)}
          aria-pressed={showVslOrder}
          className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
            showVslOrder
              ? "border-primary/40 bg-primary/15 text-primary hover:bg-primary/20"
              : "border-border bg-background text-muted-foreground hover:text-foreground"
          }`}
        >
          <span>{showVslOrder ? "Dòng VSL" : "Ẩn VSL"}</span>
          <span className="rounded bg-background/80 px-1.5 py-0.5 text-[10px] uppercase">
            {showVslOrder ? "Bật" : "Tắt"}
          </span>
        </button>
      </div>

      {!activeTicket && boundTicket && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/40 bg-primary/10 px-4 py-3 text-sm">
          <div className="flex items-center gap-2.5">
            <UserCheck className="size-4 shrink-0 text-primary" aria-hidden />
            <span>
              Phiên <strong>#{boundTicket}</strong>
              {boundPatientName && boundPatientName !== "Bệnh nhân VSL"
                ? ` (${boundPatientName})`
                : ""}{" "}
              đã được mở bởi <strong>{boundStaffName || "Nhân viên tiếp nhận"}</strong> — Mời bạn thực hiện ký hiệu VSL hoặc chạm chọn thông tin bên dưới.
            </span>
          </div>
          <Badge variant="accent">Đã ghép quầy {kioskId}</Badge>
        </div>
      )}
      {/* Chế độ cấu hình ẩn (/kiosk?setup=1) dành riêng cho kỹ thuật viên cài đặt máy mới */}
      <Dialog
        open={isSetupOpen}
        onOpenChange={setIsSetupOpen}
        title="Cấu hình mã màn hình bệnh nhân"
        description="Chọn hoặc nhập mã quầy/phòng cố định cho thiết bị này. Chỉ dùng một lần khi lắp đặt máy."
      >
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const saved = saveKioskId(setupInput)
            lastKioskServerTicketRef.current = null
            setBoundTicket(null)
            setKioskId(saved)
            setIsSetupOpen(false)
            window.history.replaceState({}, "", `/kiosk?kiosk=${encodeURIComponent(saved)}`)
            pushToast({
              title: `Đã gán thiết bị này cho ${saved}`,
              description: "Màn hình đã lưu cấu hình và sẵn sàng nhận phiên từ quầy tương ứng.",
              tone: "success",
            })
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {[
              { id: "MAY-1", label: "Máy 1 (Quầy 1)" },
              { id: "MAY-2", label: "Máy 2 (Quầy 2)" },
              { id: "MAY-3", label: "Máy 3 (Nội 1)" },
            ].map((preset) => (
              <Button
                key={preset.id}
                type="button"
                variant={setupInput.toUpperCase() === preset.id ? "default" : "outline"}
                size="sm"
                onClick={() => setSetupInput(preset.id)}
                className="justify-center"
              >
                {preset.label}
              </Button>
            ))}
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Mã thiết bị / phòng
            </label>
            <input
              type="text"
              value={setupInput}
              onChange={(e) => setSetupInput(e.target.value)}
              placeholder="VD: MAY-1 hoặc MAY-2"
              className="h-10 w-full rounded-md border bg-background px-3 text-sm uppercase focus:ring-2 focus:ring-ring focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => setIsSetupOpen(false)}>
              Đóng
            </Button>
            <Button type="submit" disabled={!setupInput.trim()}>
              Lưu cấu hình màn hình
            </Button>
          </div>
        </form>
      </Dialog>

      {/*
        =========================================================================
        TRẠNG THÁI 0: MÀN HÌNH CHỜ ĐÓN TIẾP (CHƯA CÓ PHIÊN TỪ NHÂN VIÊN)
        =========================================================================
      */}
      {!activeTicket && !boundTicket && !standaloneMode && (
        <Card className="mx-auto my-6 flex w-full max-w-2xl flex-col items-center gap-5 p-8 text-center sm:p-12">
          <div className="relative flex size-16 items-center justify-center rounded-2xl bg-primary/10 text-primary">
            <HandHeart className="size-8" aria-hidden />
            <span className="absolute -top-1 -right-1 flex size-3.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex size-3.5 rounded-full bg-emerald-500" />
            </span>
          </div>

          <div className="space-y-2">
            <Badge variant="accent" className="text-xs">
              Màn hình bệnh nhân · {formatKioskLabel(kioskId)}
            </Badge>
            <h2 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">
              Xin chào! Màn hình đang sẵn sàng
            </h2>
            <p className="text-sm text-muted-foreground sm:text-base">
              Vui lòng chờ nhân viên tiếp nhận mở phiên giao tiếp — Camera và bảng ngôn ngữ ký hiệu sẽ tự động hiển thị ngay khi bắt đầu.
            </p>
            {showVslOrder && (
              <p className="pt-1 text-xs font-semibold text-primary">
                Ngữ pháp VSL: Xin chào · Chờ nhân viên · Mở phiên giao tiếp
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2 rounded-xl border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
            <Monitor className="size-4 text-primary" aria-hidden />
            <span>
              Trạng thái:{" "}
              <strong className="text-foreground">
                {kioskStateQuery.isError
                  ? "Đang kết nối lại máy chủ..."
                  : `Đã kết nối (${formatKioskLabel(kioskId)}) — Chờ lệnh từ Bàn Tiếp Nhận`}
              </strong>
            </span>
          </div>

          <button
            type="button"
            onClick={() => setStandaloneMode(true)}
            className="cursor-pointer text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            Hoặc mở chế độ tự khai báo độc lập (không cần quầy tạo phiên trước)
          </button>
        </Card>
      )}

      {/* 
        =========================================================================
        TRẠNG THÁI 1: BÀN KHAI BÁO LIỀN MẠCH (KHI ĐÃ CÓ PHIÊN HOẶC CHẾ ĐỘ ĐỘC LẬP)
        Phương thức 1 (Ký hiệu) là trung tâm. Chỉ khi nào không được mới mở 5 PA dự phòng!
        ========================================================================= 
      */}
      {!activeTicket && (boundTicket || standaloneMode) && (
        <div className="flex flex-col gap-6">
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
            {/* Cột trái: Phương thức 1 — Camera & Ký hiệu VSL */}
            <div className="flex flex-col gap-4 lg:col-span-7">
              <CameraStage
                isAnalyzing={recognizeMutation.isPending}
                activeVideoName={activeVideoName}
                samplePlaybackData={samplePlaybackData}
                isLoadingSample={sampleKeypointsMutation.isPending}
                onUploadVideo={handleUploadVideo}
                onCameraActivated={() => {}}
                onSimulateUnknownSign={handleSimulateUnknownSign}
              />

              {/* Lối chuyển nhanh khi người dùng không muốn ký hiệu */}
              {!showFallbackOptions && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-muted/30 px-5 py-3.5 text-sm text-muted-foreground">
                  <span>
                    💡 <strong>Phương thức 1:</strong> Đứng chính diện camera và làm ký hiệu hoặc tải video lên.
                  </span>
                  <button
                    type="button"
                    onClick={() => setForceShowFallback(true)}
                    className="cursor-pointer font-semibold text-primary underline underline-offset-4 hover:text-primary/80"
                  >
                    Không thuộc ký hiệu? Mở Bảng Chạm Trực Quan ➔
                  </button>
                </div>
              )}
            </div>

            {/* Cột phải: Kết quả nhận diện HOẶC Bảng Chạm Trực Quan Zero-Typing */}
            <div className="flex flex-col gap-4 lg:col-span-5">
              {/* NẾU PHƯƠNG THỨC 1 KHÔNG ĐƯỢC ➔ HIỂN THỊ BẢNG CHẠM ZERO-TYPING TẠI ĐÂY */}
              {showFallbackOptions ? (
                <div className="flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wider text-warning">
                      Chế Độ Chạm Trực Quan (Không Cần Gõ Chữ)
                    </span>
                    <button
                      type="button"
                      onClick={() => setForceShowFallback(false)}
                      className="text-xs text-muted-foreground underline hover:text-foreground"
                    >
                      Quay lại Phương thức 1 (Ký hiệu)
                    </button>
                  </div>

                  <FallbackAssistantPanel
                    isRecognized={isRecognized}
                    recognitionStatus={recognitionStatus}
                    fallbackMessage={fallbackMessage}
                    oodSuggestions={oodSuggestions}
                    oodSimilarity={oodSimilarity}
                    onRetryCamera={() => {
                      setForceShowFallback(false)
                      pushToast({
                        title: "Phương án 1: Thực hiện lại",
                        description: "Hãy đưa 2 bàn tay vào giữa khung hình và làm lại chậm hơn.",
                      })
                    }}
                    onPlaySampleGuide={() =>
                      loadSampleKeypointsAndInfer("SENT001", true)
                    }
                    onApplyFallbackText={handleApplyFallbackText}
                    onRequestHumanInterpreter={handleRequestHumanHelp}
                  />
                </div>
              ) : (
                /* KHI PHƯƠNG THỨC 1 HOẠT ĐỘNG BÌNH THƯỜNG */
                <div className="flex flex-col gap-4">
                  <RecognitionPanel
                    glosses={glosses}
                    translation={translation}
                    vslText={vslText}
                    showVslOrder={showVslOrder}
                    confidence={confidence}
                    isPending={
                      parseMutation.isPending ||
                      recognizeMutation.isPending ||
                      sampleKeypointsMutation.isPending
                    }
                    isRecognized={isRecognized}
                    recognitionStatus={recognitionStatus}
                    fallbackMessage={fallbackMessage}
                  />

                  {appendNotice && (
                    <div className="flex flex-col gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-xs font-medium text-warning-foreground">
                      <div className="flex items-start justify-between gap-2">
                        <span>⚠️ {appendNotice}</span>
                        <button
                          type="button"
                          aria-label="Đóng thông báo"
                          onClick={() => {
                            setAppendNotice(null)
                            setOodSuggestions([])
                            setOodSimilarity(null)
                          }}
                          className="cursor-pointer rounded p-0.5 hover:bg-warning/20"
                        >
                          <X className="size-3.5" />
                        </button>
                      </div>
                      {oodSuggestions.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 border-t border-warning/30 pt-2">
                          <span className="text-[11px] font-semibold">
                            Gợi ý gần nhất (bấm để thêm):
                          </span>
                          {oodSuggestions.map((suggestion, idx) => (
                            <button
                              key={`${suggestion}-${idx}`}
                              type="button"
                              onClick={() => {
                                syncMergedClauses([
                                  ...capturedClauses,
                                  {
                                    translation: suggestion,
                                    glosses: ["GỢI-Ý-AI"],
                                    confidence: oodSimilarity ?? 0.75,
                                  },
                                ])
                                setAppendNotice(null)
                                setOodSuggestions([])
                                setOodSimilarity(null)
                              }}
                              className="cursor-pointer rounded-md border border-primary/40 bg-background px-2.5 py-1 text-[11px] font-semibold text-foreground transition-colors hover:bg-primary hover:text-primary-foreground"
                            >
                              + “{suggestion}”
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {capturedClauses.length > 0 && isRecognized && (
                    <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-muted/30 px-3.5 py-2.5">
                      <span className="text-xs font-semibold text-muted-foreground">
                        {capturedClauses.length > 1
                          ? `Các câu đã nhận diện (${capturedClauses.length}) — bấm × để xóa câu không đúng:`
                          : "Câu đã nhận diện — bấm × để xóa nếu chưa đúng ý:"}
                      </span>
                      {capturedClauses.map((clause, idx) => (
                        <Badge
                          key={`${clause.translation}-${idx}`}
                          variant="secondary"
                          className="gap-1.5 pr-1.5 text-xs"
                        >
                          <span>{clause.translation}</span>
                          <button
                            type="button"
                            aria-label={`Xóa câu "${clause.translation}"`}
                            title="Xóa câu này"
                            onClick={() =>
                              syncMergedClauses(
                                capturedClauses.filter((_, i) => i !== idx),
                              )
                            }
                            className="cursor-pointer rounded-full p-0.5 hover:bg-destructive/20 hover:text-destructive"
                          >
                            <X className="size-3.5" />
                          </button>
                        </Badge>
                      ))}
                    </div>
                  )}

                  {translation && (
                    <ConfirmationBanner
                      frame={frame}
                      translation={translation}
                      glosses={glosses}
                      vslText={vslText}
                      showVslOrder={showVslOrder}
                      isSending={confirmMutation.isPending}
                      activeTicket={activeTicket}
                      doctorReply={doctorReply}
                      onConfirm={handleConfirm}
                      onOpenEdit={() => setForceShowFallback(true)}
                      isAppendingClause={isAppendingClause}
                      onAppendCameraClause={() => {
                        setIsAppendingClause((prev) => {
                          const next = !prev
                          if (next) {
                            pushToast({
                              title: "Chế độ quay nối tiếp",
                              description:
                                "Hãy quay hoặc tải thêm video câu tiếp theo bên trái — hệ thống sẽ tự ghép vào cùng hồ sơ.",
                            })
                          }
                          return next
                        })
                      }}
                      onRequestHumanHelp={handleRequestHumanHelp}
                      onAcknowledge={handleAcknowledge}
                      isAcking={ackMutation.isPending}
                    />
                  )}

                  {!translation && (
                    <Card className="flex flex-col items-center justify-center p-10 text-center text-muted-foreground border-dashed">
                      <Video className="size-10 mb-3 opacity-50" />
                      <p className="text-base font-semibold text-foreground">Chờ kết quả ký hiệu</p>
                      <p className="text-sm mt-1.5 max-w-md leading-relaxed">
                        Bấm <strong>[Bật Camera Tập Ký Hiệu]</strong> hoặc tải lên video ký hiệu để bắt đầu khai báo triệu chứng.
                      </p>
                    </Card>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 
        =========================================================================
        TRẠNG THÁI 2: PHIÊN ĐỐI THOẠI 2 CHIỀU TRỰC TIẾP (activeTicket !== null)
        Hỗ trợ hỏi đáp nhiều lượt: 1 chạm, Camera VSL, Sơ đồ cơ thể & VSL mẫu.
        ========================================================================= 
      */}
      {activeTicket && (
        <DialogueSession
          ticketNumber={activeTicket}
          messages={activeCase?.messages ?? []}
          doctorReply={doctorReply}
          qrPassEnabled={activeCase?.qr_pass_enabled ?? false}
          callStatus={activeCase?.call_status}
          assignedRoom={activeCase?.assigned_room}
          assignedStaffName={activeCase?.assigned_staff_name}
          callVslText={activeCase?.call_vsl_text}
          showVslOrder={showVslOrder}
          isAcking={ackMutation.isPending}
          isConfirmingOnTheWay={onTheWayMutation.isPending}
          isSendingMessage={sendPatientMsgMutation.isPending}
          isAnalyzingVideo={recognizeMutation.isPending}
          onAcknowledge={handleAcknowledge}
          onConfirmOnTheWay={() =>
            onTheWayMutation.mutate(activeTicket, {
              onSuccess: () => {
                pushToast({
                  title: "Đã báo bác sĩ bạn đang vào phòng",
                  description: "Bác sĩ sẽ giữ lượt cho bạn.",
                  tone: "success",
                })
              },
            })
          }
          onSendPatientMessage={handleSendDialogueMessage}
          onRecognizeVideo={(file) => recognizeMutation.mutateAsync(file)}
          onResetKiosk={handleResetKiosk}
        />
      )}
    </div>
  )
}
