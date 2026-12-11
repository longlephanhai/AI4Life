import * as React from "react"
import {
  BellRing,
  CheckCircle2,
  DoorOpen,
  ExternalLink,
  MapPin,
  QrCode,
  RotateCcw,
  Smartphone,
  Ticket,
} from "lucide-react"
import { QRCodeSVG } from "qrcode.react"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Dialog } from "@/components/ui/dialog"
import { DialogueClinicianPanel } from "@/components/kiosk/dialogue-clinician-panel"
import {
  DialogueReplyPanel,
  type ReplyToolTab,
} from "@/components/kiosk/dialogue-reply-panel"
import type { BodyRegion } from "@/components/kiosk/interactive-body-map"
import { useNetworkInfo, useSynthesizeVsl } from "@/hooks/use-signbridge"
import type {
  CallStatus,
  DialogueMessage,
  DoctorReply,
  QuickReplyItem,
  RecognizeResponse,
  VslSynthesizeResponse,
} from "@/lib/types"
import {
  extractClausesFromRecognition,
  formatGlossTokenReadable,
  formatVslChunksReadable,
  mergeCapturedClauses,
  resolveVslDisplayText,
  type CapturedVslClause,
} from "@/lib/vsl-format"

interface DialogueSessionProps {
  ticketNumber: string
  messages: DialogueMessage[]
  doctorReply: DoctorReply | null
  qrPassEnabled?: boolean
  callStatus?: CallStatus
  assignedRoom?: string | null
  assignedStaffName?: string | null
  callVslText?: string | null
  showVslOrder?: boolean
  isAcking: boolean
  isConfirmingOnTheWay?: boolean
  isSendingMessage: boolean
  isAnalyzingVideo: boolean
  onAcknowledge: (
    action: "understood" | "yes" | "no" | "need_help",
    note?: string,
  ) => void
  onConfirmOnTheWay?: () => void
  onSendPatientMessage: (payload: {
    text: string
    source: "vsl" | "body_map" | "quick_reply" | "text"
    gloss_sequence?: string[]
    vsl_text?: string | null
  }) => void
  onRecognizeVideo: (file: File) => Promise<RecognizeResponse>
  onResetKiosk: () => void
}

export function DialogueSession({
  ticketNumber,
  messages,
  doctorReply,
  qrPassEnabled = false,
  callStatus = "waiting",
  assignedRoom = null,
  assignedStaffName = null,
  callVslText = null,
  showVslOrder = true,
  isAcking,
  isConfirmingOnTheWay = false,
  isSendingMessage,
  isAnalyzingVideo,
  onAcknowledge,
  onConfirmOnTheWay,
  onSendPatientMessage,
  onRecognizeVideo,
  onResetKiosk,
}: DialogueSessionProps) {
  const synthesizeVslMutation = useSynthesizeVsl()
  const networkInfoQuery = useNetworkInfo()
  const [customQrOrigin, setCustomQrOrigin] = React.useState<string>(() => {
    try {
      return localStorage.getItem("signbridge_qr_origin") || ""
    } catch {
      return ""
    }
  })
  const [prevQrPassEnabled, setPrevQrPassEnabled] = React.useState(false)
  const [isQrDialogOpen, setIsQrDialogOpen] = React.useState(false)
  if (qrPassEnabled !== prevQrPassEnabled) {
    setPrevQrPassEnabled(qrPassEnabled)
    setIsQrDialogOpen(qrPassEnabled)
  }

  const lanQrOrigin = React.useMemo(() => {
    if (typeof window === "undefined") return ""
    const { protocol, hostname, port, origin } = window.location
    const lanIp = networkInfoQuery.data?.lan_ip
    if ((hostname === "localhost" || hostname === "127.0.0.1") && lanIp) {
      return `${protocol}//${lanIp}${port ? `:${port}` : ""}`
    }
    return origin
  }, [networkInfoQuery.data?.lan_ip])

  const resolvedQrOrigin = (customQrOrigin.trim() || lanQrOrigin).replace(/\/+$/, "")
  const qrTicketUrl = `${resolvedQrOrigin}/?ticket=${encodeURIComponent(ticketNumber)}`

  const handleUpdateQrOrigin = (nextVal: string) => {
    setCustomQrOrigin(nextVal)
    try {
      if (nextVal.trim()) {
        localStorage.setItem("signbridge_qr_origin", nextVal.trim())
      } else {
        localStorage.removeItem("signbridge_qr_origin")
      }
    } catch {
      // ignore storage failure
    }
  }

  const [desktopTab, setDesktopTab] = React.useState<ReplyToolTab>("quick")
  const [mobileSheet, setMobileSheet] = React.useState<"none" | ReplyToolTab>("none")
  const [isCameraModalOpen, setIsCameraModalOpen] = React.useState(false)
  const [showVslVideo, setShowVslVideo] = React.useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth >= 768 : true,
  )
  const [selectedRegion, setSelectedRegion] = React.useState<BodyRegion | null>(
    null,
  )
  const [vslDraft, setVslDraft] = React.useState<RecognizeResponse | null>(null)
  const [vslClauses, setVslClauses] = React.useState<CapturedVslClause[]>([])
  const [isAppendingVslClause, setIsAppendingVslClause] = React.useState(false)
  const [vslAppendNotice, setVslAppendNotice] = React.useState<string | null>(null)
  const [synthesizedVsl, setSynthesizedVsl] =
    React.useState<VslSynthesizeResponse | null>(null)
  const [activePlayerGloss, setActivePlayerGloss] = React.useState<string | null>(null)
  const lastSynthesizedPromptRef = React.useRef<string>("")

  const latestClinicianMsg = React.useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].sender === "clinician") return messages[i]
    }
    return null
  }, [messages])

  const activePrompt = doctorReply?.message || latestClinicianMsg?.text || null
  const activeVslText =
    doctorReply?.vsl_text ?? latestClinicianMsg?.vsl_text ?? null
  const activeCategory =
    doctorReply?.category || latestClinicianMsg?.category || "general"
  const activeSendVsl =
    doctorReply?.send_vsl ?? latestClinicianMsg?.send_vsl ?? true
  const activeApprovedGlosses =
    doctorReply?.vsl_glosses ?? latestClinicianMsg?.vsl_glosses
  const activeMissingTerms = React.useMemo(
    () =>
      doctorReply?.missing_terms ?? latestClinicianMsg?.missing_terms ?? [],
    [doctorReply?.missing_terms, latestClinicianMsg?.missing_terms],
  )
  const activeVslMode = doctorReply?.vsl_mode ?? latestClinicianMsg?.vsl_mode

  const dynamicQuickReplyItems: QuickReplyItem[] = React.useMemo(() => {
    const rich =
      doctorReply?.patient_quick_reply_items ??
      latestClinicianMsg?.patient_quick_reply_items
    if (rich && rich.length > 0) return rich
    const plain =
      doctorReply?.patient_quick_replies ??
      latestClinicianMsg?.patient_quick_replies ??
      []
    return plain.map((text) => ({
      text,
      vsl_text:
        resolveVslDisplayText({ vietnameseText: text }) ?? text,
    }))
  }, [doctorReply, latestClinicianMsg])

  const activePromptKey = `${doctorReply?.replied_at ?? latestClinicianMsg?.timestamp ?? ""}:${activePrompt ?? ""}:${activeSendVsl}:${(activeApprovedGlosses ?? []).join(",")}:${activeMissingTerms.join(",")}`

  // Tự động tổng hợp & phát hoạt ảnh VSL đúng theo chuỗi Gloss đã được nhân viên xác nhận
  React.useEffect(() => {
    if (!activePrompt || lastSynthesizedPromptRef.current === activePromptKey) {
      return
    }
    lastSynthesizedPromptRef.current = activePromptKey
    setActivePlayerGloss(null)
    if (!activeSendVsl) {
      setSynthesizedVsl(null)
      return
    }
    const inheritedMissing = activeMissingTerms
    synthesizeVslMutation.mutate(
      {
        text: activePrompt,
        overrideGlosses:
          activeVslMode === "stitched" ? activeApprovedGlosses : undefined,
      },
      {
        onSuccess: (res) => {
          setSynthesizedVsl({
            ...res,
            missing_terms:
              res.missing_terms.length > 0 ? res.missing_terms : inheritedMissing,
          })
        },
      },
    )
  }, [activePrompt, activePromptKey, activeSendVsl, activeVslMode, activeApprovedGlosses, activeMissingTerms, synthesizeVslMutation])

  const activeReadableVslTokens = React.useMemo(() => {
    const rawGlosses =
      synthesizedVsl?.gloss_sequence?.length
        ? synthesizedVsl.gloss_sequence
        : activeApprovedGlosses ?? []
    const chunks = formatVslChunksReadable(rawGlosses, activeMissingTerms)
    if (chunks.length > 0) {
      return { chunks, rawGlosses }
    }
    const fallbackText = resolveVslDisplayText({
      vslText: activeVslText,
      glosses: rawGlosses,
      missingTerms: activeMissingTerms,
      vietnameseText: activePrompt,
    })
    return {
      chunks: fallbackText ? fallbackText.split(" · ").filter(Boolean) : [],
      rawGlosses: [] as string[],
    }
  }, [synthesizedVsl?.gloss_sequence, activeApprovedGlosses, activeMissingTerms, activeVslText, activePrompt])

  const activeReadableHighlight = React.useMemo(
    () => (activePlayerGloss ? formatGlossTokenReadable(activePlayerGloss).toLowerCase() : ""),
    [activePlayerGloss],
  )

  const syncMergedVslClauses = React.useCallback(
    (nextClauses: CapturedVslClause[], baseRes?: RecognizeResponse) => {
      setVslClauses(nextClauses)
      if (nextClauses.length === 0) {
        setVslDraft(null)
        return
      }
      const { mergedText, mergedGlosses, mergedVslText, avgConfidence } =
        mergeCapturedClauses(nextClauses)

      setVslDraft((prev) => {
        const template = baseRes ?? prev
        if (!template) return null
        return {
          ...template,
          is_recognized: true,
          recognition_status: "recognized",
          fallback_message: null,
          translation: mergedText,
          gloss_sequence: mergedGlosses,
          vsl_text: mergedVslText,
          confidence: avgConfidence,
        }
      })
    },
    [],
  )

  const handleVideoCaptured = async (file: File) => {
    setVslAppendNotice(null)
    const res = await onRecognizeVideo(file)
    const recognized = res.is_recognized !== false && Boolean(res.translation)

    if (recognized) {
      const nextItems = extractClausesFromRecognition(res)
      if (isAppendingVslClause && vslClauses.length > 0) {
        setIsAppendingVslClause(false)
        syncMergedVslClauses([...vslClauses, ...nextItems], res)
      } else {
        setIsAppendingVslClause(false)
        setVslClauses(nextItems)
        setVslDraft(res)
      }
      return
    }

    if (vslClauses.length > 0) {
      setVslAppendNotice(
        `${res.fallback_message || "Chưa nhận diện rõ ý vừa quay thêm."} Các ký hiệu đúng trước đó vẫn được giữ nguyên.`,
      )
      return
    }

    setIsAppendingVslClause(false)
    setVslClauses([])
    setVslDraft(res)
  }

  const handleClearVslDraft = () => {
    setVslDraft(null)
    setVslClauses([])
    setIsAppendingVslClause(false)
    setVslAppendNotice(null)
  }

  const handleConfirmVslDraft = () => {
    if (!vslDraft?.translation) return
    onSendPatientMessage({
      text: vslDraft.translation,
      source: "vsl",
      gloss_sequence: vslDraft.gloss_sequence,
      vsl_text:
        vslDraft.vsl_text ??
        resolveVslDisplayText({
          glosses: vslDraft.gloss_sequence,
          vietnameseText: vslDraft.translation,
        }),
    })
    handleClearVslDraft()
    setDesktopTab("quick")
    setMobileSheet("none")
    setIsCameraModalOpen(false)
  }

  const handleSendRegion = () => {
    if (!selectedRegion) return
    const vslText = `Tôi · ${selectedRegion.label.toLowerCase()} · đau`
    onSendPatientMessage({
      text: selectedRegion.phrase,
      source: "body_map",
      vsl_text: vslText,
    })
    setSelectedRegion(null)
    setDesktopTab("quick")
    setMobileSheet("none")
  }

  return (
    <div className="mx-auto flex h-[calc(100dvh-11.75rem)] min-h-[440px] w-full max-w-[1440px] flex-col gap-2 md:h-[calc(100dvh-13.25rem)] lg:min-h-[460px] lg:max-h-[820px] lg:gap-3">
      {/* 1. Thanh tiêu đề gọn của phiên đối thoại */}
      <Card className="flex shrink-0 items-center justify-between gap-2 border-success/40 bg-success/10 px-3 py-2 shadow-xs sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-success text-success-foreground shadow-xs sm:size-9">
            <Ticket className="size-4 sm:size-5" aria-hidden />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <span className="font-display text-base font-extrabold tabular-nums sm:text-xl">
                Phiếu {ticketNumber}
              </span>
              <Badge variant="success" className="hidden text-[10px] font-bold sm:inline-flex">
                ĐANG ĐỐI THOẠI
              </Badge>
              {assignedStaffName && (
                <Badge variant="outline" className="hidden text-[10px] font-semibold md:inline-flex">
                  Phụ trách: {assignedStaffName}
                </Badge>
              )}
            </div>
            <p className="hidden truncate text-xs text-muted-foreground lg:block">
              Xem câu hỏi của nhân viên y tế ở bên trái và phản hồi ngay ở bên phải.
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {qrPassEnabled && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsQrDialogOpen(true)}
              className="h-8 gap-1.5 border-primary/40 bg-primary/10 px-2.5 text-xs font-semibold text-primary hover:bg-primary/20 sm:h-9"
            >
              <QrCode className="size-3.5 sm:size-4" aria-hidden />
              <span className="hidden sm:inline">Mã QR Thẻ Chờ</span>
              <span className="sm:hidden">QR</span>
            </Button>
          )}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onResetKiosk}
            className="h-8 gap-1.5 px-2.5 text-xs font-semibold sm:h-9"
          >
            <RotateCcw className="size-3.5" aria-hidden />
            <span className="hidden sm:inline">Hoàn tất lượt khám</span>
            <span className="sm:hidden">Xong</span>
          </Button>
        </div>
      </Card>

      {/* 1b. Cảnh báo gọi lượt ngay trên Kiosk */}
      {callStatus === "calling" && (
        <Card className="shrink-0 border-2 border-emerald-500 bg-emerald-500/15 px-4 py-3 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex size-10 shrink-0 animate-bounce items-center justify-center rounded-xl bg-emerald-600 text-white shadow-xs">
                <BellRing className="size-5" aria-hidden />
              </div>
              <div>
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                  ĐẾN LƯỢT CỦA BẠN — MỜI VÀO PHÒNG!
                </p>
                <p className="flex flex-wrap items-center gap-1.5 font-display text-lg font-extrabold text-foreground sm:text-xl">
                  <MapPin className="size-4 text-emerald-600" aria-hidden />
                  <span>{assignedRoom || "Phòng Tiếp Nhận"}</span>
                  {callVslText && (
                    <span className="text-xs font-semibold text-muted-foreground">
                      • VSL: {callVslText}
                    </span>
                  )}
                </p>
              </div>
            </div>

            {onConfirmOnTheWay && (
              <Button
                type="button"
                size="sm"
                variant="success"
                loading={isConfirmingOnTheWay}
                onClick={onConfirmOnTheWay}
                className="h-10 gap-1.5 font-extrabold shadow-xs"
              >
                <DoorOpen className="size-4" aria-hidden />
                Tôi đã thấy — Đang vào phòng
              </Button>
            )}
          </div>
        </Card>
      )}

      {callStatus === "on_the_way" && (
        <Card className="flex shrink-0 items-center gap-2.5 border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 sm:text-sm">
          <CheckCircle2 className="size-4 shrink-0" aria-hidden />
          <span>
            Đã báo bác sĩ bạn đang di chuyển vào{" "}
            <strong>{assignedRoom || "phòng khám"}</strong>.
          </span>
        </Card>
      )}

      {/* 2. Không gian đối thoại chính:
          - Mobile/Portrait (< lg): Tin nhắn ghim trên + Luồng chat cuộn giữa + Thanh trả lời ghim dưới đáy
          - Desktop/Landscape (lg+): Chia 2 cột song song (Trái: Tin nhắn & VSL | Phải: Phản hồi) */}
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 lg:grid lg:grid-cols-12 lg:grid-rows-[minmax(0,1fr)] lg:gap-4">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:col-span-6 lg:h-full">
          <DialogueClinicianPanel
            activePrompt={activePrompt}
            activeCategory={activeCategory}
            clinicianName={doctorReply?.clinician_name ?? "NV. Bàn Tiếp Nhận"}
            repliedAt={doctorReply?.replied_at ?? latestClinicianMsg?.timestamp}
            showVslOrder={showVslOrder}
            readableVslChunks={activeReadableVslTokens.chunks}
            activeReadableHighlight={activeReadableHighlight}
            synthesizedVsl={synthesizedVsl}
            isSynthesizingVsl={synthesizeVslMutation.isPending}
            showVslVideo={showVslVideo}
            onToggleVslVideo={() => setShowVslVideo((prev) => !prev)}
            onActiveGlossChange={setActivePlayerGloss}
            messages={messages}
          />
        </div>

        <div className="shrink-0 lg:col-span-6 lg:h-full lg:min-h-0 lg:overflow-hidden">
          <DialogueReplyPanel
            activePrompt={activePrompt}
            activeCategory={activeCategory}
            showVslOrder={showVslOrder}
            dynamicQuickReplyItems={dynamicQuickReplyItems}
            isAcking={isAcking}
            isSendingMessage={isSendingMessage}
            isAnalyzingVideo={isAnalyzingVideo}
            desktopTab={desktopTab}
            onDesktopTabChange={setDesktopTab}
            mobileSheet={mobileSheet}
            onMobileSheetChange={setMobileSheet}
            isCameraModalOpen={isCameraModalOpen}
            onCameraModalOpenChange={(open) => {
              if (open) {
                handleClearVslDraft()
              }
              setIsCameraModalOpen(open)
            }}
            vslDraft={vslDraft}
            vslClauses={vslClauses}
            isAppendingVslClause={isAppendingVslClause}
            vslAppendNotice={vslAppendNotice}
            selectedRegion={selectedRegion}
            onSelectRegion={setSelectedRegion}
            onAcknowledge={onAcknowledge}
            onSendPatientMessage={onSendPatientMessage}
            onVideoCaptured={handleVideoCaptured}
            onRemoveVslClause={(idx) =>
              syncMergedVslClauses(vslClauses.filter((_, i) => i !== idx))
            }
            onClearVslDraft={handleClearVslDraft}
            onToggleAppendVslClause={() => {
              setVslAppendNotice(null)
              setIsAppendingVslClause((prev) => !prev)
            }}
            onConfirmVslDraft={handleConfirmVslDraft}
            onSendRegion={handleSendRegion}
          />
        </div>
      </div>

      {/* Hộp thoại Thẻ Chờ Di Động QR — Tự động bật ra giữa màn hình khi nhân viên ấn Hiện QR */}
      <Dialog
        open={isQrDialogOpen && qrPassEnabled}
        onOpenChange={setIsQrDialogOpen}
        title="Thẻ Chờ Di Động QR"
        description="Quét mã QR bằng điện thoại cùng Wi-Fi để mang theo số thứ tự ra ghế chờ."
        className="max-h-[90dvh] w-[94vw] max-w-xl overflow-y-auto p-5 sm:p-6"
      >
        <div className="space-y-4">
          <div className="flex flex-col items-center gap-4 rounded-xl border bg-muted/30 p-4 sm:flex-row">
            <div className="shrink-0 rounded-xl border bg-white p-3 shadow-sm">
              <QRCodeSVG value={qrTicketUrl} size={196} level="M" />
            </div>
            <div className="min-w-0 flex-1 space-y-2 text-center sm:text-left">
              <Badge variant="success" className="text-[11px] font-bold">
                Phiếu {ticketNumber} • Nhân viên đã bật cho bạn
              </Badge>
              <p className="text-xs leading-relaxed text-muted-foreground sm:text-sm">
                Khi được gọi vào phòng, điện thoại sẽ{" "}
                <strong className="text-foreground">tự rung + nháy màn hình + chỉ tên phòng</strong>.
              </p>
              <p className="break-all font-mono text-[11px] text-primary">
                {qrTicketUrl}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1 sm:justify-start">
                <a
                  href={qrTicketUrl}
                  target="_blank"
                  rel="noreferrer"
                  className={buttonVariants({
                    variant: "outline",
                    size: "sm",
                    className: "gap-1.5",
                  })}
                >
                  <Smartphone className="size-4 text-primary" aria-hidden />
                  Mở Thẻ Chờ trên tab mới
                  <ExternalLink className="size-3.5" aria-hidden />
                </a>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setIsQrDialogOpen(false)}
                >
                  Đã quét xong — Đóng
                </Button>
              </div>
            </div>
          </div>

          <div className="space-y-2 border-t pt-3 text-xs">
            <p className="font-medium text-muted-foreground">Cấu hình địa chỉ QR:</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => handleUpdateQrOrigin("")}
                className={`cursor-pointer rounded border px-2.5 py-1 font-medium ${
                  !customQrOrigin.trim()
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-border bg-background text-muted-foreground"
                }`}
              >
                Tự động Wi-Fi LAN ({networkInfoQuery.data?.lan_ip || "local"})
              </button>
              <button
                type="button"
                onClick={() =>
                  handleUpdateQrOrigin(
                    typeof window !== "undefined"
                      ? window.location.origin
                      : "http://localhost:5173",
                  )
                }
                className={`cursor-pointer rounded border px-2.5 py-1 font-medium ${
                  customQrOrigin.trim() ===
                  (typeof window !== "undefined" ? window.location.origin : "")
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-border bg-background text-muted-foreground"
                }`}
              >
                Localhost (USB adb reverse)
              </button>
            </div>
            <input
              id="kiosk-qr-origin-input"
              name="kioskQrOrigin"
              type="url"
              value={customQrOrigin}
              onChange={(e) => handleUpdateQrOrigin(e.target.value)}
              placeholder="Hoặc dán link HTTPS tunnel (vd: https://xxx.trycloudflare.com)"
              className="h-9 w-full rounded-lg border bg-background px-3 font-mono text-xs focus:ring-1 focus:ring-ring focus:outline-none"
            />
          </div>
        </div>
      </Dialog>
    </div>
  )
}
