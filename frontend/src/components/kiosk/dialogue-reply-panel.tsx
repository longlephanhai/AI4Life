import * as React from "react"
import {
  Camera,
  Check,
  CheckCircle2,
  Hand,
  MessageSquarePlus,
  Plus,
  Send,
  Sparkles,
  ThumbsUp,
  Trash2,
  UserCheck,
  X,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Dialog } from "@/components/ui/dialog"
import { CameraStage } from "@/components/kiosk/camera-stage"
import {
  InteractiveBodyMap,
  type BodyRegion,
} from "@/components/kiosk/interactive-body-map"
import type { QuickReplyItem, RecognizeResponse } from "@/lib/types"
import { resolveVslDisplayText, type CapturedVslClause } from "@/lib/vsl-format"

const QUICK_DURATION_CHIPS: QuickReplyItem[] = [
  { text: "Mới bị hôm nay", vsl_text: "Hôm nay · mới bị" },
  { text: "Khoảng 2–3 ngày nay", vsl_text: "2–3 ngày · rồi" },
  { text: "Hơn 1 tuần rồi", vsl_text: "Hơn 1 tuần · rồi" },
  { text: "Không bị dị ứng thuốc", vsl_text: "Tôi · dị ứng thuốc · không" },
  { text: "Có dị ứng thuốc", vsl_text: "Tôi · dị ứng thuốc · có" },
]

export type ReplyToolTab = "quick" | "body_map"

interface DialogueReplyPanelProps {
  activePrompt: string | null
  activeCategory: string
  showVslOrder: boolean
  dynamicQuickReplyItems: QuickReplyItem[]
  isAcking: boolean
  isSendingMessage: boolean
  isAnalyzingVideo: boolean
  desktopTab: ReplyToolTab
  onDesktopTabChange: (tab: ReplyToolTab) => void
  mobileSheet: "none" | ReplyToolTab
  onMobileSheetChange: (sheet: "none" | ReplyToolTab) => void
  isCameraModalOpen: boolean
  onCameraModalOpenChange: (open: boolean) => void
  vslDraft: RecognizeResponse | null
  vslClauses: CapturedVslClause[]
  isAppendingVslClause: boolean
  vslAppendNotice: string | null
  selectedRegion: BodyRegion | null
  onSelectRegion: (region: BodyRegion | null) => void
  onAcknowledge: (
    action: "understood" | "yes" | "no" | "need_help",
    note?: string,
  ) => void
  onSendPatientMessage: (payload: {
    text: string
    source: "vsl" | "body_map" | "quick_reply" | "text"
    gloss_sequence?: string[]
    vsl_text?: string | null
  }) => void
  onVideoCaptured: (file: File) => Promise<void>
  onRemoveVslClause: (index: number) => void
  onClearVslDraft: () => void
  onToggleAppendVslClause: () => void
  onConfirmVslDraft: () => void
  onSendRegion: () => void
}

export function DialogueReplyPanel({
  activePrompt,
  activeCategory,
  showVslOrder,
  dynamicQuickReplyItems,
  isAcking,
  isSendingMessage,
  isAnalyzingVideo,
  desktopTab,
  onDesktopTabChange,
  mobileSheet,
  onMobileSheetChange,
  isCameraModalOpen,
  onCameraModalOpenChange,
  vslDraft,
  vslClauses,
  isAppendingVslClause,
  vslAppendNotice,
  selectedRegion,
  onSelectRegion,
  onAcknowledge,
  onSendPatientMessage,
  onVideoCaptured,
  onRemoveVslClause,
  onClearVslDraft,
  onToggleAppendVslClause,
  onConfirmVslDraft,
  onSendRegion,
}: DialogueReplyPanelProps) {
  const [textDraft, setTextDraft] = React.useState("")

  const handleSubmitText = (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = textDraft.trim()
    if (!trimmed || isSendingMessage) return
    onSendPatientMessage({
      text: trimmed,
      source: "text",
    })
    setTextDraft("")
  }

  const renderQuickAckButtons = (compact = false) => (
    <div
      className={
        compact
          ? "flex items-center gap-1 overflow-x-auto sm:gap-1.5"
          : "flex flex-wrap gap-2"
      }
    >
      {activeCategory === "question_yes_no" && (
        <>
          <Button
            type="button"
            size={compact ? "sm" : "lg"}
            variant="success"
            disabled={isAcking}
            onClick={() => onAcknowledge("yes", "CÓ / ĐÚNG")}
            className={
              compact
                ? "h-9 shrink-0 gap-1 px-2 text-[11px] font-bold sm:px-2.5 sm:text-xs"
                : "h-auto min-h-11 gap-2 py-2 font-bold"
            }
          >
            <Check className="size-3.5 shrink-0 sm:size-4" aria-hidden />
            <span className="flex flex-col items-start leading-tight">
              <span>{compact ? "Có" : "CÓ / ĐÚNG"}</span>
              {!compact && showVslOrder && (
                <span className="text-[11px] font-medium opacity-85">VSL: Có / Đúng</span>
              )}
            </span>
          </Button>
          <Button
            type="button"
            size={compact ? "sm" : "lg"}
            variant="destructive"
            disabled={isAcking}
            onClick={() => onAcknowledge("no", "KHÔNG")}
            className={
              compact
                ? "h-9 shrink-0 gap-1 px-2 text-[11px] font-bold sm:px-2.5 sm:text-xs"
                : "h-auto min-h-11 gap-2 py-2 font-bold"
            }
          >
            <X className="size-3.5 shrink-0 sm:size-4" aria-hidden />
            <span className="flex flex-col items-start leading-tight">
              <span>{compact ? "Không" : "KHÔNG"}</span>
              {!compact && showVslOrder && (
                <span className="text-[11px] font-medium opacity-85">VSL: Không</span>
              )}
            </span>
          </Button>
        </>
      )}

      <Button
        type="button"
        size={compact ? "sm" : "lg"}
        variant="default"
        disabled={isAcking}
        onClick={() => onAcknowledge("understood", "Đã hiểu & Đang thực hiện")}
        className={
          compact
            ? "h-9 shrink-0 gap-1 px-2 text-[11px] font-bold sm:px-2.5 sm:text-xs"
            : "h-auto min-h-11 gap-2 py-2 font-bold"
        }
      >
        <ThumbsUp className="size-3.5 shrink-0 sm:size-4" aria-hidden />
        <span className="flex flex-col items-start leading-tight">
          <span>Đã hiểu</span>
          {!compact && showVslOrder && (
            <span className="text-[11px] font-medium opacity-85">VSL: Tôi · hiểu rồi</span>
          )}
        </span>
      </Button>

      <Button
        type="button"
        size={compact ? "sm" : "lg"}
        variant="outline"
        disabled={isAcking}
        onClick={() =>
          onAcknowledge("need_help", "Chưa hiểu — Cần người hỗ trợ trực tiếp")
        }
        className={
          compact
            ? "h-9 shrink-0 gap-1 border-warning/60 px-2 text-[11px] font-semibold text-warning-foreground sm:px-2.5 sm:text-xs"
            : "h-auto min-h-11 gap-2 border-warning/60 py-2 font-semibold text-warning-foreground"
        }
      >
        <UserCheck className="size-3.5 shrink-0 sm:size-4" aria-hidden />
        <span className="flex flex-col items-start leading-tight">
          <span>{compact ? "Hỗ trợ" : "Cần hỗ trợ"}</span>
          {!compact && showVslOrder && (
            <span className="text-[11px] font-medium text-muted-foreground">
              VSL: Tôi · cần giúp
            </span>
          )}
        </span>
      </Button>
    </div>
  )

  const renderDynamicReplies = (horizontalScroll = false) => {
    if (dynamicQuickReplyItems.length === 0) return null
    return (
      <div
        className={
          horizontalScroll
            ? "flex shrink-0 items-center gap-1.5"
            : "space-y-1.5 rounded-xl border border-primary/25 bg-primary/5 p-3"
        }
      >
        {!horizontalScroll && (
          <p className="text-[11px] font-bold uppercase tracking-wider text-primary">
            Chạm để trả lời nhanh câu hỏi bên cạnh:
          </p>
        )}
        <div
          className={
            horizontalScroll ? "flex shrink-0 items-center gap-1.5" : "flex flex-wrap gap-2"
          }
        >
          {dynamicQuickReplyItems.map((item) => (
            <Button
              key={item.text}
              type="button"
              size={horizontalScroll ? "sm" : "lg"}
              variant="secondary"
              disabled={isSendingMessage}
              onClick={() =>
                onSendPatientMessage({
                  text: item.text,
                  vsl_text: item.vsl_text,
                  source: "quick_reply",
                })
              }
              className={
                horizontalScroll
                  ? "h-9 shrink-0 border border-primary/30 bg-primary/10 px-3 text-xs font-bold text-foreground hover:bg-primary hover:text-primary-foreground"
                  : "group h-auto min-h-11 flex-col items-start gap-0.5 border border-primary/20 bg-background px-3.5 py-2 text-left transition-colors hover:bg-primary hover:text-primary-foreground"
              }
            >
              <span className={horizontalScroll ? "whitespace-nowrap" : "text-sm font-bold leading-snug"}>
                {item.text}
              </span>
              {!horizontalScroll && showVslOrder && item.vsl_text && (
                <span className="text-xs font-medium text-primary group-hover:text-primary-foreground/90">
                  VSL: {item.vsl_text}
                </span>
              )}
            </Button>
          ))}
        </div>
      </div>
    )
  }

  const renderQuickDurationChips = (closeSheetOnSend = false) => (
    <div className="space-y-2">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        Chạm nhanh thông tin thời gian / dị ứng:
      </p>
      <div className="flex flex-wrap gap-2">
        {QUICK_DURATION_CHIPS.map((chip) => (
          <Button
            key={chip.text}
            type="button"
            size="sm"
            variant="outline"
            disabled={isSendingMessage}
            onClick={() => {
              onSendPatientMessage({
                text: chip.text,
                vsl_text: chip.vsl_text,
                source: "quick_reply",
              })
              if (closeSheetOnSend) onMobileSheetChange("none")
            }}
            className="h-auto min-h-11 flex-col items-start gap-0.5 px-3 py-1.5 text-left"
          >
            <span className="text-xs font-semibold leading-tight">{chip.text}</span>
            {showVslOrder && (
              <span className="text-[11px] font-medium leading-tight text-primary">
                VSL: {chip.vsl_text}
              </span>
            )}
          </Button>
        ))}
      </div>
    </div>
  )

  const renderCameraVslTool = () => (
    <div className="space-y-3">
      <CameraStage
        inModal
        isAnalyzing={isAnalyzingVideo}
        activeVideoName={null}
        samplePlaybackData={null}
        onUploadVideo={(file) => {
          void onVideoCaptured(file)
        }}
        onCameraActivated={() => {}}
      />

      {vslAppendNotice && (
        <div className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs font-medium text-warning-foreground">
          ⚠️ {vslAppendNotice}
        </div>
      )}

      {vslClauses.length > 0 && vslDraft?.is_recognized !== false && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-background/80 px-3 py-2">
          <span className="text-xs font-semibold text-muted-foreground">
            {vslClauses.length > 1
              ? `Các câu đã nhận diện (${vslClauses.length}) — bấm × để xóa:`
              : "Câu đã nhận diện — bấm × để xóa:"}
          </span>
          {vslClauses.map((clause, idx) => (
            <Badge
              key={`${clause.translation}-${idx}`}
              variant="secondary"
              className="gap-1.5 pr-1.5 text-xs"
            >
              <span>{clause.translation}</span>
              <button
                type="button"
                aria-label={`Xóa câu "${clause.translation}"`}
                onClick={() => onRemoveVslClause(idx)}
                className="cursor-pointer rounded-full p-0.5 hover:bg-destructive/20 hover:text-destructive"
              >
                <X className="size-3.5" />
              </button>
            </Badge>
          ))}
        </div>
      )}

      {vslDraft && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-background p-3">
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-xs font-semibold uppercase text-muted-foreground">
              {vslDraft.is_recognized !== false
                ? "Hệ thống nhận diện câu trả lời:"
                : "Chưa nhận diện rõ ký hiệu"}
            </p>
            <p className="text-base font-bold text-foreground">
              {vslDraft.translation || vslDraft.fallback_message}
            </p>
            {showVslOrder &&
              vslDraft.is_recognized !== false &&
              resolveVslDisplayText({
                vslText: vslDraft.vsl_text,
                glosses: vslDraft.gloss_sequence,
                vietnameseText: vslDraft.translation,
              }) && (
                <p className="text-xs font-semibold text-primary">
                  Ngữ pháp VSL:{" "}
                  {resolveVslDisplayText({
                    vslText: vslDraft.vsl_text,
                    glosses: vslDraft.gloss_sequence,
                    vietnameseText: vslDraft.translation,
                  })}
                </p>
              )}
          </div>

          {vslDraft.is_recognized !== false && vslDraft.translation && (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isSendingMessage || isAnalyzingVideo}
                onClick={onClearVslDraft}
                className="gap-1.5 text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="size-4" aria-hidden />
                Xóa hết
              </Button>
              <Button
                type="button"
                size="sm"
                variant={isAppendingVslClause ? "default" : "secondary"}
                disabled={isSendingMessage || isAnalyzingVideo}
                onClick={onToggleAppendVslClause}
                className="gap-1.5 font-semibold"
              >
                <Plus className="size-4" aria-hidden />
                {isAppendingVslClause
                  ? "Đang chờ quay thêm (Hủy)"
                  : "Quay thêm ý"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="success"
                disabled={isSendingMessage}
                onClick={onConfirmVslDraft}
                className="gap-1.5 font-bold"
              >
                <CheckCircle2 className="size-4" aria-hidden />
                Gửi câu trả lời này
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  )

  const renderBodyMapTool = () => (
    <div className="space-y-3">
      <InteractiveBodyMap
        selectedRegionId={selectedRegion?.id ?? ""}
        onSelectRegion={onSelectRegion}
      />
      {selectedRegion && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-background p-3">
          <div className="space-y-0.5">
            <p className="text-sm font-semibold">
              Đã chọn: <span className="text-primary">{selectedRegion.phrase}</span>
            </p>
            {showVslOrder && (
              <p className="text-xs font-medium text-primary">
                Ngữ pháp VSL: Tôi · {selectedRegion.label.toLowerCase()} · đau
              </p>
            )}
          </div>
          <Button
            type="button"
            variant="success"
            disabled={isSendingMessage}
            onClick={onSendRegion}
            className="gap-1.5 font-bold"
          >
            <Send className="size-4" aria-hidden />
            Gửi vị trí này
          </Button>
        </div>
      )}
    </div>
  )

  const mobileSheetTitle =
    mobileSheet === "body_map"
      ? "Chỉ vị trí trên Sơ đồ cơ thể"
      : "Gợi ý trả lời nhanh"

  return (
    <>
      {/* =====================================================================
          DESKTOP / LANDSCAPE KIOSK (lg+): Cột phải luôn hiển thị song song
          ===================================================================== */}
      <Card className="hidden min-h-0 flex-1 flex-col gap-3 p-4 lg:flex lg:h-full">
        <div className="shrink-0 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
              Phản hồi ngay cho Nhân viên Y tế
            </p>
            <span className="text-[11px] text-muted-foreground">
              1 chạm hoặc chọn phương thức bên dưới
            </span>
          </div>

          {renderDynamicReplies(false)}
          {renderQuickAckButtons(false)}
        </div>

        {/* Thanh chuyển tab / mở Camera VSL modal */}
        <div
          className="grid shrink-0 grid-cols-3 gap-1.5 rounded-xl border bg-muted/50 p-1"
          role="tablist"
          aria-label="Phương thức trả lời"
        >
          <button
            type="button"
            role="tab"
            aria-selected={desktopTab === "quick" && !isCameraModalOpen}
            onClick={() => onDesktopTabChange("quick")}
            className={`flex min-h-10 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
              desktopTab === "quick" && !isCameraModalOpen
                ? "bg-background text-primary shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <MessageSquarePlus className="size-4 shrink-0" aria-hidden />
            <span>Nhắn &amp; Gợi ý</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={isCameraModalOpen}
            onClick={() => onCameraModalOpenChange(true)}
            className={`flex min-h-10 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
              isCameraModalOpen
                ? "bg-primary text-primary-foreground shadow-xs"
                : "text-muted-foreground hover:bg-background/70 hover:text-foreground"
            }`}
          >
            <Camera className="size-4 shrink-0" aria-hidden />
            <span>Camera VSL</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={desktopTab === "body_map" && !isCameraModalOpen}
            onClick={() => onDesktopTabChange("body_map")}
            className={`flex min-h-10 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
              desktopTab === "body_map" && !isCameraModalOpen
                ? "bg-background text-primary shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Hand className="size-4 shrink-0" aria-hidden />
            <span>Sơ đồ cơ thể</span>
          </button>
        </div>

        {/* Nội dung công cụ trả lời (cuộn nội bộ nếu cần) */}
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          {desktopTab === "quick" && (
            <div className="space-y-4">
              <form onSubmit={handleSubmitText} className="space-y-1.5">
                <label
                  htmlFor="kiosk-reply-input-desktop"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
                >
                  Hoặc nhập tin nhắn trả lời trực tiếp:
                </label>
                <div className="flex gap-2">
                  <input
                    id="kiosk-reply-input-desktop"
                    name="kioskReplyDesktop"
                    type="text"
                    value={textDraft}
                    onChange={(e) => setTextDraft(e.target.value)}
                    placeholder="Ví dụ: Tôi đau từ tối qua, không dị ứng thuốc..."
                    className="h-11 min-w-0 flex-1 rounded-xl border bg-background px-3.5 text-sm focus:ring-2 focus:ring-ring focus:outline-none"
                  />
                  <Button
                    type="submit"
                    size="lg"
                    disabled={!textDraft.trim() || isSendingMessage}
                    className="h-11 shrink-0 gap-1.5 px-4 font-bold"
                  >
                    <Send className="size-4" aria-hidden />
                    Gửi
                  </Button>
                </div>
              </form>

              {renderQuickDurationChips(false)}
            </div>
          )}

          {desktopTab === "body_map" && renderBodyMapTool()}
        </div>
      </Card>

      {/* =====================================================================
          MOBILE / PORTRAIT (< lg): Thanh trả lời ghim cố định ở đáy màn hình
          ===================================================================== */}
      <div className="shrink-0 space-y-2 rounded-2xl border-2 border-border bg-card p-2.5 shadow-md lg:hidden">
        {/* Hàng 1a: Nút trả lời nhanh theo ngữ cảnh (cuộn ngang mượt, không lồng scroll) */}
        {dynamicQuickReplyItems.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {renderDynamicReplies(true)}
          </div>
        )}

        {/* Hàng 1b: Nút 1 chạm (vừa vặn 1 hàng trên 375px) */}
        {renderQuickAckButtons(true)}

        {/* Hàng 2: Nhập tin nhắn nhanh */}
        <form onSubmit={handleSubmitText} className="flex items-center gap-1.5">
          <input
            id="kiosk-reply-input-mobile"
            name="kioskReplyMobile"
            type="text"
            value={textDraft}
            onChange={(e) => setTextDraft(e.target.value)}
            placeholder="Nhắn trả lời nhân viên y tế..."
            aria-label="Nhắn trả lời nhân viên y tế"
            className="h-10 min-w-0 flex-1 rounded-xl border bg-background px-3 text-sm focus:ring-2 focus:ring-ring focus:outline-none"
          />
          <Button
            type="submit"
            size="icon"
            disabled={!textDraft.trim() || isSendingMessage}
            aria-label="Gửi tin nhắn"
            className="size-10 shrink-0 rounded-xl"
          >
            <Send className="size-4" aria-hidden />
          </Button>
        </form>

        {/* Hàng 3: Mở công cụ trực quan trong Hộp thoại (nhãn gọn, không bị cắt dấu ...) */}
        <div className="grid grid-cols-3 gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => onMobileSheetChange("quick")}
            className="h-9 gap-1 px-1.5 text-[11px] font-semibold sm:text-xs"
          >
            <Sparkles className="size-3.5 shrink-0 text-primary" aria-hidden />
            <span>Gợi ý</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => onCameraModalOpenChange(true)}
            className="h-9 gap-1 px-1.5 text-[11px] font-semibold sm:text-xs"
          >
            <Camera className="size-3.5 shrink-0 text-primary" aria-hidden />
            <span>Camera VSL</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => onMobileSheetChange("body_map")}
            className="h-9 gap-1 px-1.5 text-[11px] font-semibold sm:text-xs"
          >
            <Hand className="size-3.5 shrink-0 text-primary" aria-hidden />
            <span>Cơ thể</span>
          </Button>
        </div>
      </div>

      {/* Modal lớn ở giữa màn hình cho Camera VSL (cả Desktop lẫn Mobile) */}
      <Dialog
        open={isCameraModalOpen}
        onOpenChange={onCameraModalOpenChange}
        title="Trả lời bằng Camera Ngôn Ngữ Ký Hiệu (VSL)"
        className="max-h-[92dvh] w-[95vw] max-w-4xl overflow-y-auto p-4 sm:p-5"
      >
        <div className="space-y-3">
          {activePrompt && (
            <div className="rounded-xl border border-primary/30 bg-primary/5 px-3.5 py-2.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-primary">
                Nhân viên y tế đang hỏi:
              </p>
              <p className="font-display text-sm font-bold text-foreground sm:text-base">
                “{activePrompt}”
              </p>
            </div>
          )}

          {renderCameraVslTool()}
        </div>
      </Dialog>

      {/* Hộp thoại cho Mobile khi mở Sơ đồ cơ thể / Gợi ý nhanh */}
      <Dialog
        open={mobileSheet !== "none"}
        onOpenChange={(open) => {
          if (!open) onMobileSheetChange("none")
        }}
        title={mobileSheetTitle}
        className="max-h-[90dvh] max-w-2xl overflow-y-auto p-4 sm:p-6"
      >
        <div className="space-y-4">
          {activePrompt && (
            <div className="rounded-xl border border-primary/30 bg-primary/5 px-3.5 py-2.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-primary">
                Nhân viên y tế đang hỏi:
              </p>
              <p className="font-display text-sm font-bold text-foreground sm:text-base">
                “{activePrompt}”
              </p>
            </div>
          )}

          {mobileSheet === "quick" && renderQuickDurationChips(true)}
          {mobileSheet === "body_map" && renderBodyMapTool()}
        </div>
      </Dialog>
    </>
  )
}
