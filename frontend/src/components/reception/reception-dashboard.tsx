import * as React from "react"
import { Check, Copy, Database, ExternalLink, LogOut, Monitor, Plus, QrCode, UserCheck, X } from "lucide-react"
import { QRCodeSVG } from "qrcode.react"
import { ClinicalDetailPanel } from "@/components/reception/clinical-detail-panel"
import { QueuePanel } from "@/components/reception/queue-panel"
import { ReceptionLoginCard } from "@/components/reception/reception-login-card"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Dialog } from "@/components/ui/dialog"
import { StatCard } from "@/components/ui/stat-card"
import { useToast } from "@/components/ui/toast"
import {
  useBindSessionToKiosk,
  useCallPatient,
  useClaimCase,
  useCreateStaffSession,
  useDoctorReply,
  useHealth,
  useKiosks,
  useNetworkInfo,
  useQueue,
  useReassignCase,
  useReleaseCase,
  useServeTicket,
  useSetQrPassVisible,
  useStaffAuth,
  useStaffList,
} from "@/hooks/use-signbridge"
import { formatKioskLabel, getDefaultKioskIdForRoom } from "@/lib/kiosk-identity"
import type { QueueScope } from "@/lib/types"

interface ReceptionDashboardProps {
  onSwitchToKiosk: () => void
}

export function ReceptionDashboard({ onSwitchToKiosk }: ReceptionDashboardProps) {
  const { pushToast } = useToast()
  const { staff, isAuthenticated, logout } = useStaffAuth()
  const healthQuery = useHealth()
  const networkInfoQuery = useNetworkInfo()
  const queueQuery = useQueue(isAuthenticated, "all")
  const staffListQuery = useStaffList(isAuthenticated)
  const kiosksQuery = useKiosks(isAuthenticated)

  const createSessionMutation = useCreateStaffSession()
  const bindKioskMutation = useBindSessionToKiosk()
  const claimMutation = useClaimCase()
  const releaseMutation = useReleaseCase()
  const reassignMutation = useReassignCase()
  const replyMutation = useDoctorReply()
  const qrPassMutation = useSetQrPassVisible()
  const callMutation = useCallPatient()
  const serveMutation = useServeTicket()

  const defaultKioskId = getDefaultKioskIdForRoom(staff?.default_room)
  const [selectedKioskId, setSelectedKioskId] = React.useState<string>("")
  const [isNewSessionOpen, setIsNewSessionOpen] = React.useState(false)
  const [isPairDialogOpen, setIsPairDialogOpen] = React.useState(false)
  const [copiedPairUrl, setCopiedPairUrl] = React.useState(false)
  const [newPatientName, setNewPatientName] = React.useState("")
  const [newPatientNote, setNewPatientNote] = React.useState("")

  const [scope, setScope] = React.useState<QueueScope>("all")
  const [selectedTicket, setSelectedTicket] = React.useState<string | null>(null)
  const lastRoleScopeStaffRef = React.useRef<string | null>(null)

  React.useEffect(() => {
    if (!staff) {
      lastRoleScopeStaffRef.current = null
      return
    }
    if (lastRoleScopeStaffRef.current !== staff.id) {
      lastRoleScopeStaffRef.current = staff.id
      const pairedKiosk = getDefaultKioskIdForRoom(staff.default_room)
      setSelectedKioskId(pairedKiosk)
      setScope(staff.role === "clinician" ? "mine" : "all")
    }
  }, [staff])

  const allCases = queueQuery.data?.cases ?? []
  const servedCount = queueQuery.data?.served_count ?? 0
  const kiosks = kiosksQuery.data?.kiosks ?? []
  const activePairedKioskId = selectedKioskId || defaultKioskId
  const pairedKioskInfo = kiosks.find((k) => k.kiosk_id === activePairedKioskId)

  const filteredCases = React.useMemo(() => {
    if (!staff) return allCases
    if (scope === "unassigned") {
      return allCases.filter((c) => !c.assigned_staff_id)
    }
    if (scope === "mine") {
      return allCases.filter((c) => c.assigned_staff_id === staff.id)
    }
    return allCases
  }, [allCases, scope, staff])

  React.useEffect(() => {
    if (filteredCases.length === 0) {
      setSelectedTicket(null)
      return
    }
    if (!selectedTicket || !filteredCases.some((c) => c.ticket_number === selectedTicket)) {
      setSelectedTicket(filteredCases[0].ticket_number)
    }
  }, [filteredCases, selectedTicket])

  const pairKioskUrl = React.useMemo(() => {
    if (typeof window === "undefined") {
      return `/kiosk?kiosk=${encodeURIComponent(activePairedKioskId)}`
    }
    const { protocol, hostname, port, origin } = window.location
    const lanIp = networkInfoQuery.data?.lan_ip
    const resolvedOrigin =
      (hostname === "localhost" || hostname === "127.0.0.1") && lanIp
        ? `${protocol}//${lanIp}${port ? `:${port}` : ""}`
        : origin
    return `${resolvedOrigin}/kiosk?kiosk=${encodeURIComponent(activePairedKioskId)}`
  }, [activePairedKioskId, networkInfoQuery.data?.lan_ip])

  if (!isAuthenticated || !staff) {
    return <ReceptionLoginCard />
  }

  const selectedCase =
    filteredCases.find((c) => c.ticket_number === selectedTicket) ??
    filteredCases[0] ??
    null

  const emergencyCount = allCases.filter(
    (c) => c.semantic_frame.intent === "emergency",
  ).length
  const unassignedCount = allCases.filter((c) => !c.assigned_staff_id).length
  const mineCases = allCases.filter((c) => c.assigned_staff_id === staff.id)
  const mineCount = mineCases.length
  const myActiveCase = mineCases[0] ?? null
  const kioskBusyTicket = pairedKioskInfo?.active_ticket ?? null
  const canCreateNewSession =
    (staff.role === "admin" || !myActiveCase) && !kioskBusyTicket
  const createSessionDisabledReason = myActiveCase && staff.role !== "admin"
    ? `Bạn đang tiếp nhận #${myActiveCase.ticket_number} — hãy hoàn thành hoặc chuyển ca trước`
    : kioskBusyTicket
      ? `${formatKioskLabel(activePairedKioskId)} đang phục vụ #${kioskBusyTicket}`
      : undefined
  const repliedCount = allCases.filter((c) => Boolean(c.doctor_reply)).length
  const dbStatus = healthQuery.data?.database

  const showErrorToast = (err: unknown, fallback: string) => {
    pushToast({
      title: "Không thể thực hiện thao tác",
      description: err instanceof Error ? err.message : fallback,
      tone: "destructive",
    })
  }

  const handleOpenPatientScreen = () => {
    if (window.signbridgeDesktop?.openOrFocusPatientScreen) {
      void window.signbridgeDesktop.openOrFocusPatientScreen(activePairedKioskId)
      return
    }
    const url = `/kiosk?kiosk=${encodeURIComponent(activePairedKioskId)}`
    window.open(url, `signbridge_kiosk_${activePairedKioskId}`, "noopener,noreferrer")
  }

  const handleCopyPairUrl = async () => {
    try {
      await navigator.clipboard.writeText(pairKioskUrl)
      setCopiedPairUrl(true)
      window.setTimeout(() => setCopiedPairUrl(false), 2000)
      pushToast({
        title: `Đã copy link màn hình ${activePairedKioskId}`,
        description: "Mở link này trên máy tính bảng hoặc màn hình bệnh nhân của quầy.",
        tone: "success",
      })
    } catch {
      pushToast({
        title: "Không thể tự copy",
        description: "Vui lòng bôi đen và copy đường dẫn thủ công.",
        tone: "destructive",
      })
    }
  }

  const handleCreateSession = (e: React.FormEvent) => {
    e.preventDefault()
    createSessionMutation.mutate(
      {
        patient_name: newPatientName.trim() || undefined,
        kiosk_id: activePairedKioskId,
        room_name: staff.default_room,
        initial_note: newPatientNote.trim() || undefined,
      },
      {
        onSuccess: (res) => {
          setNewPatientName("")
          setNewPatientNote("")
          setIsNewSessionOpen(false)
          if (scope === "unassigned") {
            setScope("mine")
          }
          setSelectedTicket(res.case.ticket_number)
          if (window.signbridgeDesktop?.openOrFocusPatientScreen) {
            void window.signbridgeDesktop.openOrFocusPatientScreen(activePairedKioskId)
          }
          pushToast({
            title: `Đã tạo phiên #${res.case.ticket_number}`,
            description: `Màn hình bệnh nhân (${activePairedKioskId}) đã sẵn sàng cho bệnh nhân khai báo.`,
            tone: "success",
          })
        },
        onError: (err) => showErrorToast(err, "Không thể tạo phiên mới."),
      },
    )
  }

  const handleBindToKiosk = (ticketNumber: string, kioskId: string) => {
    bindKioskMutation.mutate(
      { ticketNumber, kioskId },
      {
        onSuccess: () => {
          if (window.signbridgeDesktop?.openOrFocusPatientScreen) {
            void window.signbridgeDesktop.openOrFocusPatientScreen(kioskId)
          }
          pushToast({
            title: `Đã đưa phiếu #${ticketNumber} lên màn hình ${kioskId}`,
            description: "Màn hình bệnh nhân đã đồng bộ đúng hồ sơ và lịch sử hội thoại.",
            tone: "success",
          })
        },
        onError: (err) => showErrorToast(err, "Không thể đẩy phiên lên màn hình Kiosk."),
      },
    )
  }

  const handleClaimCase = (ticketNumber: string) => {
    claimMutation.mutate(
      { ticketNumber, roomName: staff.default_room },
      {
        onSuccess: () => {
          pushToast({
            title: `Đã nhận tiếp nhận phiếu ${ticketNumber}`,
            description: `Phụ trách: ${staff.full_name} (${staff.default_room})`,
            tone: "success",
          })
        },
        onError: (err) => showErrorToast(err, "Ca này đã có người khác nhận."),
      },
    )
  }

  const handleReleaseCase = (ticketNumber: string) => {
    releaseMutation.mutate(ticketNumber, {
      onSuccess: () => {
        pushToast({
          title: `Đã trả phiếu ${ticketNumber} về hàng đợi chung`,
          description: "Các quầy tiếp nhận khác có thể nhận xử lý ca này.",
          tone: "default",
        })
      },
      onError: (err) => showErrorToast(err, "Không thể trả lại ca."),
    })
  }

  const handleReassignCase = (ticketNumber: string, targetStaffId: string) => {
    reassignMutation.mutate(
      { ticketNumber, targetStaffId },
      {
        onSuccess: (res) => {
          pushToast({
            title: `Đã chuyển phiếu ${ticketNumber}`,
            description: `Người phụ trách mới: ${res.case.assigned_staff_name || "Nhân viên tiếp nhận"}`,
            tone: "success",
          })
        },
        onError: (err) => showErrorToast(err, "Không thể chuyển ca."),
      },
    )
  }

  const handleSendReply = (
    ticketNumber: string,
    message: string,
    options?: { overrideGlosses?: string[]; sendVsl?: boolean },
  ) => {
    replyMutation.mutate(
      {
        ticketNumber,
        message,
        overrideGlosses: options?.overrideGlosses,
        sendVsl: options?.sendVsl,
      },
      {
        onSuccess: () => {
          pushToast({
            title: `Đã gửi hướng dẫn tới phiếu ${ticketNumber}`,
            description: `Nội dung: "${message}"`,
            tone: "success",
          })
        },
        onError: (err) => showErrorToast(err, "Không thể gửi hướng dẫn."),
      },
    )
  }

  const handleToggleQrPass = (ticketNumber: string, enabled: boolean) => {
    qrPassMutation.mutate(
      { ticketNumber, enabled },
      {
        onSuccess: () => {
          pushToast({
            title: enabled
              ? `Đã hiện mã QR Thẻ Chờ cho phiếu ${ticketNumber}`
              : `Đã ẩn mã QR Thẻ Chờ của phiếu ${ticketNumber}`,
            description: enabled
              ? "Người bệnh có thể quét mã QR trên màn hình Kiosk ngay bây giờ."
              : "Màn hình Kiosk đã ẩn mã QR theo yêu cầu của nhân viên.",
            tone: enabled ? "success" : "default",
          })
        },
        onError: (err) => showErrorToast(err, "Không thể cập nhật trạng thái QR."),
      },
    )
  }

  const handleCallPatient = (
    ticketNumber: string,
    roomName: string,
    mode: "pre_alert" | "calling" = "calling",
  ) => {
    callMutation.mutate(
      { ticketNumber, roomName, mode },
      {
        onSuccess: () => {
          pushToast({
            title:
              mode === "pre_alert"
                ? `Đã báo chuẩn bị tới phiếu ${ticketNumber}`
                : `Đang rung & nháy gọi phiếu ${ticketNumber}`,
            description: `Điểm đến: ${roomName}`,
            tone: mode === "pre_alert" ? "default" : "success",
          })
        },
        onError: (err) => showErrorToast(err, "Không thể gọi bệnh nhân."),
      },
    )
  }

  const handleServeCase = (ticketNumber: string) => {
    serveMutation.mutate(ticketNumber, {
      onSuccess: () => {
        pushToast({
          title: `Đã hoàn thành tiếp nhận phiếu ${ticketNumber}`,
          description: "Ca khám đã được lưu hoàn tất và màn hình bệnh nhân đã trở về trạng thái chờ.",
          tone: "success",
        })
      },
      onError: (err) => showErrorToast(err, "Không thể hoàn thành ca."),
    })
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Thanh thông tin nhân viên, ghép cặp màn hình bệnh nhân & tạo phiên mới */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5 text-sm">
          <UserCheck className="size-4 text-primary" />
          <span className="font-semibold">{staff.full_name}</span>
          <Badge variant="accent">{staff.default_room}</Badge>

          <div className="flex items-center gap-1.5 rounded-lg border bg-muted/40 px-2.5 py-1 text-xs">
            <Monitor className="size-3.5 text-primary" />
            <span className="text-muted-foreground">Màn bệnh nhân:</span>
            <select
              aria-label="Chọn màn hình bệnh nhân ghép cặp"
              value={activePairedKioskId}
              onChange={(e) => setSelectedKioskId(e.target.value)}
              className="cursor-pointer bg-transparent font-semibold text-foreground focus:outline-none"
            >
              {kiosks.length > 0 ? (
                kiosks.map((k) => (
                  <option key={k.kiosk_id} value={k.kiosk_id}>
                    {k.label} ({k.online ? "Đã kết nối" : "Chưa kết nối"})
                  </option>
                ))
              ) : (
                <option value={activePairedKioskId}>{formatKioskLabel(activePairedKioskId)}</option>
              )}
            </select>
            <span
              className={`size-2 rounded-full ${
                pairedKioskInfo?.online ? "bg-emerald-500" : "bg-muted-foreground/40"
              }`}
              title={pairedKioskInfo?.online ? "Màn hình bệnh nhân đã kết nối" : "Màn hình bệnh nhân chưa kết nối"}
            />
          </div>

          {dbStatus && (
            <Badge
              variant={dbStatus.connected ? "success" : "warning"}
              className="gap-1 text-[11px]"
            >
              <Database className="size-3" />
              {dbStatus.connected
                ? `MongoDB Atlas (${dbStatus.db_name})`
                : "In-Memory"}
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="default"
            disabled={!canCreateNewSession && !isNewSessionOpen}
            title={createSessionDisabledReason}
            onClick={() => setIsNewSessionOpen((prev) => !prev)}
            className="gap-1.5 text-xs font-semibold"
          >
            {isNewSessionOpen ? <X className="size-3.5" /> : <Plus className="size-3.5" />}
            {isNewSessionOpen
              ? "Đóng form"
              : myActiveCase && staff.role !== "admin"
                ? `Đang xử lý #${myActiveCase.ticket_number}`
                : kioskBusyTicket
                  ? `${formatKioskLabel(activePairedKioskId)} đang bận`
                  : "Tạo phiên mới"}
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleOpenPatientScreen}
            className="gap-1.5 text-xs"
            title={`Mở cửa sổ màn hình bệnh nhân cho ${formatKioskLabel(activePairedKioskId)}`}
          >
            <ExternalLink className="size-3.5" />
            Kết nối màn hình bệnh nhân ({formatKioskLabel(activePairedKioskId)})
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setIsPairDialogOpen(true)}
            className="gap-1.5 text-xs"
            title={`Lấy link / mã QR để mở ${activePairedKioskId} trên thiết bị khác`}
          >
            <QrCode className="size-3.5" />
            QR / Link
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={logout}
            className="gap-1.5 text-xs"
          >
            <LogOut className="size-3.5" />
            Đăng xuất
          </Button>
        </div>
      </div>

      {isNewSessionOpen && (
        <Card className="border-primary/40 bg-primary/5 p-4">
          <form
            onSubmit={handleCreateSession}
            className="flex flex-wrap items-end gap-3"
          >
            <div className="min-w-48 flex-1 space-y-1">
              <label className="text-xs font-semibold text-muted-foreground">
                Tên / Mã bệnh nhân (tùy chọn)
              </label>
              <input
                type="text"
                value={newPatientName}
                onChange={(e) => setNewPatientName(e.target.value)}
                placeholder="VD: Nguyễn Văn A (hoặc để trống)"
                className="h-9 w-full rounded-md border bg-background px-3 text-sm focus:ring-2 focus:ring-ring focus:outline-none"
              />
            </div>

            <div className="min-w-56 flex-1 space-y-1">
              <label className="text-xs font-semibold text-muted-foreground">
                Ghi chú tiếp nhận ban đầu (tùy chọn)
              </label>
              <input
                type="text"
                value={newPatientNote}
                onChange={(e) => setNewPatientNote(e.target.value)}
                placeholder="VD: Đã kiểm tra BHYT, mời khai báo triệu chứng..."
                className="h-9 w-full rounded-md border bg-background px-3 text-sm focus:ring-2 focus:ring-ring focus:outline-none"
              />
            </div>

            <Button
              type="submit"
              size="sm"
              loading={createSessionMutation.isPending}
              className="h-9 gap-1.5 font-semibold"
            >
              <Plus className="size-4" />
              Mở phiên trên {formatKioskLabel(activePairedKioskId)}
            </Button>
          </form>
        </Card>
      )}

      <Dialog
        open={isPairDialogOpen}
        onOpenChange={setIsPairDialogOpen}
        title={`Ghép màn hình bệnh nhân (${formatKioskLabel(activePairedKioskId)})`}
        description="Dùng mã QR hoặc đường dẫn dưới đây để mở đúng màn hình của máy này trên máy tính bảng hoặc màn hình đối diện."
      >
        <div className="flex flex-col items-center gap-4">
          <div className="rounded-xl border bg-white p-4">
            <QRCodeSVG value={pairKioskUrl} size={180} />
          </div>

          <div className="flex w-full items-center gap-2">
            <input
              type="text"
              readOnly
              value={pairKioskUrl}
              onFocus={(e) => e.currentTarget.select()}
              className="h-9 flex-1 rounded-md border bg-muted/40 px-3 text-xs font-mono text-foreground focus:outline-none"
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void handleCopyPairUrl()}
              className="h-9 gap-1.5 shrink-0"
            >
              {copiedPairUrl ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
              {copiedPairUrl ? "Đã copy" : "Copy link"}
            </Button>
          </div>

          <p className="text-center text-xs text-muted-foreground">
            Mẹo cài đặt nhanh trên thiết bị mới: mở <code>/kiosk?setup=1</code> để chọn phòng và lưu cố định cho máy đó.
          </p>
        </div>
      </Dialog>

      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard>
          <StatCard.Label>Đang Chờ Tiếp Nhận</StatCard.Label>
          <StatCard.Value>{allCases.length}</StatCard.Value>
        </StatCard>

        <StatCard>
          <StatCard.Label>Ca Của Tôi / Chưa Nhận</StatCard.Label>
          <StatCard.Value>
            {mineCount} / {unassignedCount}
          </StatCard.Value>
        </StatCard>

        <StatCard>
          <StatCard.Label>Ca Đã Tiếp Nhận Xong</StatCard.Label>
          <StatCard.Value>{servedCount}</StatCard.Value>
        </StatCard>

        <StatCard>
          <StatCard.Label>
            Báo Động Cấp Cứu (SOS) · Đã HD: {repliedCount}
          </StatCard.Label>
          <StatCard.Value className={emergencyCount > 0 ? "text-destructive" : ""}>
            {emergencyCount}
          </StatCard.Value>
        </StatCard>
      </div>

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <QueuePanel
            cases={filteredCases}
            allCasesCount={allCases.length}
            mineCount={mineCount}
            unassignedCount={unassignedCount}
            scope={scope}
            onScopeChange={setScope}
            currentStaffId={staff.id}
            isLoading={queueQuery.isLoading}
            error={queueQuery.error}
            selectedTicket={selectedCase?.ticket_number ?? null}
            onSelectTicket={setSelectedTicket}
            onRefresh={() => void queueQuery.refetch()}
            onSwitchToKiosk={onSwitchToKiosk}
          />
        </div>

        <div className="lg:col-span-7">
          <ClinicalDetailPanel
            selectedCase={selectedCase}
            currentStaff={staff}
            staffList={staffListQuery.data?.staff ?? []}
            pairedKioskId={activePairedKioskId}
            hasOtherActiveCase={Boolean(myActiveCase) && staff.role !== "admin"}
            isClaiming={claimMutation.isPending}
            isReleasing={releaseMutation.isPending}
            isReassigning={reassignMutation.isPending}
            isBindingKiosk={bindKioskMutation.isPending}
            isReplying={replyMutation.isPending}
            isTogglingQrPass={qrPassMutation.isPending}
            isCalling={callMutation.isPending}
            isServing={serveMutation.isPending}
            onClaimCase={handleClaimCase}
            onReleaseCase={handleReleaseCase}
            onReassignCase={handleReassignCase}
            onBindToKiosk={handleBindToKiosk}
            onSendQuickReply={handleSendReply}
            onToggleQrPass={handleToggleQrPass}
            onCallPatient={handleCallPatient}
            onServeCase={handleServeCase}
          />
        </div>
      </div>
    </div>
  )
}
