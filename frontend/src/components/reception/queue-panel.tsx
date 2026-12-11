import { ListOrdered, Lock, RefreshCw, UserCheck, UserPlus } from "lucide-react"
import { AsyncList } from "@/components/ui/async-list"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import type { QueueCase, QueueScope } from "@/lib/types"
import { cn } from "@/lib/utils"

interface QueuePanelProps {
  cases: QueueCase[] | undefined
  allCasesCount?: number
  mineCount?: number
  unassignedCount?: number
  scope: QueueScope
  onScopeChange: (scope: QueueScope) => void
  currentStaffId: string
  isLoading: boolean
  error: unknown
  selectedTicket: string | null
  onSelectTicket: (ticketNumber: string) => void
  onRefresh: () => void
  onSwitchToKiosk: () => void
}

export function QueuePanel({
  cases,
  allCasesCount = 0,
  mineCount = 0,
  unassignedCount = 0,
  scope,
  onScopeChange,
  currentStaffId,
  isLoading,
  error,
  selectedTicket,
  onSelectTicket,
  onRefresh,
  onSwitchToKiosk,
}: QueuePanelProps) {
  const tabs: { key: QueueScope; label: string; count: number }[] = [
    { key: "all", label: "Tất cả", count: allCasesCount },
    { key: "unassigned", label: "Chờ nhận", count: unassignedCount },
    { key: "mine", label: "Ca của tôi", count: mineCount },
  ]

  return (
    <Card className="flex flex-col gap-4 p-6">
      <div className="flex items-center justify-between border-b pb-3">
        <div className="flex items-center gap-2">
          <ListOrdered className="size-5 text-primary" aria-hidden />
          <h2 className="text-lg font-semibold">Hàng Đợi Tiếp Nhận</h2>
          <Badge variant="secondary" className="tabular-nums">
            {cases?.length ?? 0}
          </Badge>
        </div>

        <Button variant="ghost" size="sm" onClick={onRefresh}>
          <RefreshCw />
          Làm mới
        </Button>
      </div>

      <div className="grid grid-cols-3 gap-1.5 rounded-lg border bg-muted/40 p-1">
        {tabs.map((tab) => {
          const active = scope === tab.key
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => onScopeChange(tab.key)}
              className={cn(
                "flex cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-semibold transition-colors",
                active
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span>{tab.label}</span>
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[10px] tabular-nums",
                  active ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground",
                )}
              >
                {tab.count}
              </span>
            </button>
          )
        })}
      </div>

      <AsyncList
        items={cases}
        isLoading={isLoading}
        error={error}
        onRetry={onRefresh}
        getKey={(c) => c.ticket_number}
        emptyTitle={
          scope === "mine"
            ? "Bạn chưa nhận ca nào"
            : scope === "unassigned"
              ? "Không có ca nào đang chờ nhận"
              : "Hàng đợi tiếp nhận hiện đang trống"
        }
        emptyDescription={
          scope === "all"
            ? "Ca khai báo từ Kiosk Người thăm khám sẽ tự động hiển thị tại đây theo thời gian thực."
            : "Chuyển sang tab 'Tất cả' hoặc 'Chờ nhận' để xem các ca khác."
        }
        emptyAction={
          scope === "all" ? (
            <Button variant="outline" size="sm" onClick={onSwitchToKiosk}>
              Mở Kiosk Người thăm khám để gửi ca mẫu
            </Button>
          ) : undefined
        }
        className="max-h-140 overflow-y-auto overscroll-contain pr-1"
        renderItem={(item) => {
          const isEmergency = item.semantic_frame.intent === "emergency"
          const isSelected = item.ticket_number === selectedTicket
          const isUnassigned = !item.assigned_staff_id
          const isMine = item.assigned_staff_id === currentStaffId
          return (
            <button
              type="button"
              onClick={() => onSelectTicket(item.ticket_number)}
              className={cn(
                "flex w-full cursor-pointer flex-col gap-2 rounded-xl border p-4 text-left transition-[background-color,border-color,transform] duration-150 ease-out active:scale-[0.98]",
                isSelected
                  ? "border-primary bg-accent/50 ring-2 ring-ring"
                  : isEmergency
                    ? "border-destructive/50 bg-destructive/10 hover:bg-destructive/15"
                    : "border-border bg-background hover:bg-muted/60",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge variant={isEmergency ? "destructive" : "default"}>
                    {item.ticket_number}
                  </Badge>
                  <span className="text-sm font-semibold">{item.patient_name}</span>
                </div>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {item.created_at}
                </span>
              </div>

              <p className="line-clamp-2 text-sm font-medium text-foreground">
                “{item.confirmed_text}”
              </p>

              <div className="flex flex-wrap items-center gap-1.5">
                {isEmergency && <Badge variant="destructive">Cấp cứu đỏ</Badge>}
                {isUnassigned ? (
                  <Badge variant="warning" className="gap-1">
                    <UserPlus className="size-3" />
                    Chưa có người nhận
                  </Badge>
                ) : isMine ? (
                  <Badge variant="accent" className="gap-1">
                    <UserCheck className="size-3" />
                    Tôi đang tiếp nhận
                  </Badge>
                ) : (
                  <Badge variant="secondary" className="gap-1">
                    <Lock className="size-3" />
                    {item.assigned_staff_name || "Nhân viên khác"}
                  </Badge>
                )}
                {item.qr_pass_enabled && (
                  <Badge variant="accent">Đã bật QR chờ</Badge>
                )}
                {item.call_status === "calling" && (
                  <Badge variant="warning" className="animate-pulse">
                    Đang gọi: {item.assigned_room || "Phòng khám"}
                  </Badge>
                )}
                {item.call_status === "on_the_way" && (
                  <Badge variant="success">
                    Đang vào: {item.assigned_room || "Phòng khám"}
                  </Badge>
                )}
                {item.call_status === "pre_alert" && (
                  <Badge variant="secondary">
                    Báo chuẩn bị: {item.assigned_room || "Phòng khám"}
                  </Badge>
                )}
                {item.status === "awaiting_intake" && (
                  <Badge variant="warning">
                    Chờ BN khai báo{item.kiosk_id ? ` (${item.kiosk_id})` : ""}
                  </Badge>
                )}
                {item.status === "need_help" && (
                  <Badge variant="warning">Cần hỗ trợ trực tiếp</Badge>
                )}
                {item.doctor_reply ? (
                  <Badge variant="success">Đã hướng dẫn</Badge>
                ) : (
                  <Badge variant="outline">Chờ hướng dẫn</Badge>
                )}
              </div>
            </button>
          )
        }}
      />
    </Card>
  )
}

