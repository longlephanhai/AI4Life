import * as React from "react"
import {
  AlertTriangle,
  ArrowRightCircle,
  ChevronDown,
  ChevronUp,
  Clock,
  CreditCard,
  Hand,
  HeartPulse,
  HelpCircle,
  MessageSquare,
  Stethoscope,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Dialog } from "@/components/ui/dialog"
import { VslSkeletonPlayer } from "@/components/kiosk/vsl-skeleton-player"
import type { DialogueMessage, VslSynthesizeResponse } from "@/lib/types"
import { resolveVslDisplayText } from "@/lib/vsl-format"

interface DialogueClinicianPanelProps {
  activePrompt: string | null
  activeCategory: string
  clinicianName: string
  repliedAt?: string
  showVslOrder: boolean
  readableVslChunks: string[]
  activeReadableHighlight: string
  synthesizedVsl: VslSynthesizeResponse | null
  isSynthesizingVsl: boolean
  showVslVideo: boolean
  onToggleVslVideo: () => void
  onActiveGlossChange: (gloss: string | null) => void
  messages: DialogueMessage[]
}

function CategoryIcon({ category }: { category: string }) {
  switch (category) {
    case "insurance":
      return <CreditCard className="size-4 sm:size-5" aria-hidden />
    case "direction":
      return <ArrowRightCircle className="size-4 sm:size-5" aria-hidden />
    case "vital_signs":
      return <HeartPulse className="size-4 sm:size-5" aria-hidden />
    case "question_yes_no":
      return <HelpCircle className="size-4 sm:size-5" aria-hidden />
    case "emergency":
      return <AlertTriangle className="size-4 sm:size-5" aria-hidden />
    default:
      return <Stethoscope className="size-4 sm:size-5" aria-hidden />
  }
}

export function DialogueClinicianPanel({
  activePrompt,
  activeCategory,
  clinicianName,
  repliedAt,
  showVslOrder,
  readableVslChunks,
  activeReadableHighlight,
  synthesizedVsl,
  isSynthesizingVsl,
  showVslVideo,
  onToggleVslVideo,
  onActiveGlossChange,
  messages,
}: DialogueClinicianPanelProps) {
  const threadEndRef = React.useRef<HTMLDivElement | null>(null)
  const [isMobileVslOpen, setIsMobileVslOpen] = React.useState(false)

  React.useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [messages.length])

  const hasVslMedia =
    isSynthesizingVsl || Boolean(synthesizedVsl && synthesizedVsl.frames.length > 0)

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden lg:h-full lg:gap-2.5">
      {/* 1. Tin nhắn / Chỉ dẫn mới nhất từ nhân viên y tế (Luôn ghim ở đầu cột trái) */}
      <Card
        aria-live="polite"
        className={`shrink-0 border-2 p-2.5 shadow-sm sm:p-3.5 ${
          activePrompt
            ? activeCategory === "emergency"
              ? "border-destructive bg-destructive/10"
              : "border-primary bg-primary/5"
            : "border-border bg-card"
        }`}
      >
        {activePrompt ? (
          <div className="space-y-1.5 sm:space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <div className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-xs sm:size-9">
                  <CategoryIcon category={activeCategory} />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-[10px] font-bold uppercase tracking-wider text-primary sm:text-[11px]">
                    Nhân viên y tế đang hỏi / hướng dẫn
                  </p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {clinicianName}
                    {repliedAt ? ` • ${repliedAt}` : ""}
                  </p>
                </div>
              </div>

              {hasVslMedia && (
                <>
                  {/* Trên màn nhỏ (< lg): Mở Avatar VSL trong hộp thoại để giữ luồng tin nhắn luôn rộng */}
                  <Button
                    type="button"
                    size="sm"
                    variant="default"
                    onClick={() => setIsMobileVslOpen(true)}
                    className="h-8 gap-1.5 px-2.5 text-xs font-semibold lg:hidden"
                  >
                    <Hand className="size-3.5" aria-hidden />
                    <span>Xem Avatar VSL</span>
                  </Button>

                  {/* Trên Desktop (lg+): Bật/tắt Avatar VSL ngay trong cột trái */}
                  <Button
                    type="button"
                    size="sm"
                    variant={showVslVideo ? "secondary" : "default"}
                    onClick={onToggleVslVideo}
                    className="hidden h-8 gap-1.5 px-2.5 text-xs font-semibold lg:inline-flex"
                  >
                    <Hand className="size-3.5" aria-hidden />
                    <span>{showVslVideo ? "Thu gọn VSL" : "Xem Avatar VSL"}</span>
                    {showVslVideo ? (
                      <ChevronUp className="size-3.5" aria-hidden />
                    ) : (
                      <ChevronDown className="size-3.5" aria-hidden />
                    )}
                  </Button>
                </>
              )}
            </div>

            <p className="font-display text-[15px] font-bold leading-snug text-foreground sm:text-xl">
              “{activePrompt}”
            </p>

            {showVslOrder && readableVslChunks.length > 0 && (
              <div
                className={`flex flex-wrap items-center gap-1.5 rounded-lg border border-primary/25 bg-background/85 px-2.5 py-1 ${
                  showVslVideo && hasVslMedia ? "lg:hidden" : ""
                }`}
              >
                <span className="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-primary">
                  Ngữ pháp VSL
                </span>
                <div className="flex flex-wrap items-center gap-1">
                  {readableVslChunks.map((chunk, idx) => {
                    const isHighlighted =
                      Boolean(activeReadableHighlight) &&
                      chunk.toLowerCase() === activeReadableHighlight
                    return (
                      <React.Fragment key={`${chunk}-${idx}`}>
                        {idx > 0 && (
                          <span className="font-bold text-muted-foreground/60" aria-hidden>
                            ·
                          </span>
                        )}
                        <span
                          className={`rounded px-1.5 py-0.5 text-xs font-semibold transition-colors ${
                            isHighlighted
                              ? "bg-primary text-primary-foreground shadow-xs"
                              : "bg-muted/70 text-foreground"
                          }`}
                        >
                          {chunk}
                        </span>
                      </React.Fragment>
                    )
                  })}
                </div>
              </div>
            )}

            {showVslVideo && hasVslMedia && (
              <div className="hidden lg:block">
                <VslSkeletonPlayer
                  compact
                  data={synthesizedVsl}
                  isLoading={isSynthesizingVsl}
                  onActiveGlossChange={onActiveGlossChange}
                />
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-2.5 text-xs text-muted-foreground sm:text-sm">
            <Clock className="size-4 shrink-0 animate-pulse text-primary sm:size-5" aria-hidden />
            <span>
              Đã gửi thông tin tới Bàn Tiếp Nhận. Đang chờ nhân viên y tế phản hồi hoặc hỏi thêm...
            </span>
          </div>
        )}
      </Card>

      {/* Hộp thoại Avatar VSL cho Mobile / Tablet (< lg) */}
      <Dialog
        open={isMobileVslOpen && hasVslMedia}
        onOpenChange={setIsMobileVslOpen}
        title="Ký hiệu Ngôn ngữ VSL"
        description={activePrompt ? `“${activePrompt}”` : undefined}
        className="max-h-[90dvh] max-w-xl overflow-y-auto p-4 sm:p-6"
      >
        <VslSkeletonPlayer
          data={synthesizedVsl}
          isLoading={isSynthesizingVsl}
          onActiveGlossChange={onActiveGlossChange}
        />
      </Dialog>

      {/* 2. Luồng đối thoại 2 chiều (Cuộn nội bộ ngay trong khung, không đẩy phần trả lời) */}
      <Card className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden p-2.5 sm:p-3.5">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b pb-1.5">
          <div className="flex min-w-0 items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground sm:text-xs">
            <MessageSquare className="size-3.5 shrink-0 text-primary" aria-hidden />
            <span className="truncate">Luồng đối thoại ({messages.length} lượt)</span>
          </div>
          <Badge variant="secondary" className="shrink-0 whitespace-nowrap text-[10px] font-medium">
            Trực tiếp
          </Badge>
        </div>

        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
          {messages.length === 0 ? (
            <div className="flex h-full min-h-[100px] items-center justify-center text-center text-xs text-muted-foreground">
              Chưa có lượt tin nhắn nào trong phiên đối thoại này.
            </div>
          ) : (
            messages.map((m) => {
              const isPatient = m.sender === "patient"
              const msgVsl = showVslOrder
                ? resolveVslDisplayText({
                    vslText: m.vsl_text,
                    glosses: m.vsl_glosses ?? m.gloss_sequence,
                    missingTerms: m.missing_terms,
                    vietnameseText: m.text,
                  })
                : null
              return (
                <div
                  key={m.id}
                  className={`flex flex-col gap-1 rounded-xl px-3.5 py-2.5 text-sm ${
                    isPatient
                      ? "ml-6 border border-success/35 bg-success/10 sm:ml-10"
                      : "mr-6 border border-primary/30 bg-primary/10 sm:mr-10"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                    <span className="font-semibold">
                      {isPatient ? "Bạn (Người thăm khám)" : m.sender_name || "Nhân viên y tế"}
                      {isPatient && m.source && (
                        <span className="ml-1.5 rounded bg-background/80 px-1.5 py-0.5 text-[10px] uppercase">
                          {m.source === "vsl"
                            ? "Camera VSL"
                            : m.source === "body_map"
                              ? "Sơ đồ cơ thể"
                              : m.source === "ack"
                                ? "1 chạm"
                                : m.source === "text"
                                  ? "Nhắn tin"
                                  : m.source === "quick_reply"
                                    ? "Gợi ý nhanh"
                                    : m.source}
                        </span>
                      )}
                    </span>
                    <span className="tabular-nums">{m.timestamp}</span>
                  </div>
                  <p className="font-medium leading-snug text-foreground">{m.text}</p>
                  {msgVsl && (
                    <p className="text-xs font-medium text-primary/90">
                      <span className="mr-1 rounded bg-background/80 px-1 py-0.5 text-[10px] font-bold uppercase text-primary">
                        VSL
                      </span>
                      {msgVsl}
                    </p>
                  )}
                </div>
              )
            })
          )}
          <div ref={threadEndRef} />
        </div>
      </Card>
    </div>
  )
}
