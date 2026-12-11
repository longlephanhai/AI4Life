import * as React from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { api } from "@/lib/api"
import {
  clearAuthSession,
  getAuthState,
  setAuthSession,
  subscribeAuthState,
} from "@/lib/auth-storage"
import type { ConfirmPayload, QueueScope } from "@/lib/types"

export function useStaffAuth() {
  const qc = useQueryClient()
  const authState = React.useSyncExternalStore(
    subscribeAuthState,
    getAuthState,
    getAuthState,
  )

  const loginMutation = useMutation({
    mutationFn: ({ username, password }: { username: string; password: string }) =>
      api.loginStaff(username, password),
    onSuccess: (res) => {
      setAuthSession(res.access_token, res.staff)
      void qc.invalidateQueries({ queryKey: ["queue"] })
      void qc.invalidateQueries({ queryKey: ["staff-list"] })
    },
  })

  const logout = React.useCallback(() => {
    clearAuthSession()
    qc.removeQueries({ queryKey: ["queue"] })
    qc.removeQueries({ queryKey: ["staff-list"] })
    if (window.signbridgeDesktop?.closePatientScreen) {
      void window.signbridgeDesktop.closePatientScreen()
    }
  }, [qc])

  return {
    token: authState.token,
    staff: authState.staff,
    isAuthenticated: Boolean(authState.token && authState.staff),
    loginMutation,
    logout,
  }
}

export function useHealth() {
  return useQuery({
    queryKey: ["health"],
    queryFn: () => api.getHealth(),
    refetchInterval: 10000,
  })
}

export function useNetworkInfo() {
  return useQuery({
    queryKey: ["network-info"],
    queryFn: () => api.getNetworkInfo(),
    staleTime: 60000,
  })
}

export function useScenarios() {
  return useQuery({
    queryKey: ["scenarios"],
    queryFn: () => api.getScenarios(),
    staleTime: 60000,
  })
}

export function useQueue(enabled = true, scope: QueueScope = "all") {
  return useQuery({
    queryKey: ["queue", scope],
    queryFn: () => api.getQueue(scope),
    enabled,
    refetchInterval: enabled ? 2000 : false,
  })
}

export function useStaffList(enabled = true) {
  return useQuery({
    queryKey: ["staff-list"],
    queryFn: () => api.getStaffList(),
    enabled,
    staleTime: 30000,
  })
}

export function useKiosks(enabled = true) {
  return useQuery({
    queryKey: ["kiosks"],
    queryFn: () => api.getKiosks(),
    enabled,
    refetchInterval: enabled ? 4000 : false,
  })
}

export function useKioskState(kioskId: string | null, enabled = true) {
  return useQuery({
    queryKey: ["kiosk-state", kioskId],
    queryFn: () => api.getKioskState(kioskId!),
    enabled: Boolean(kioskId) && enabled,
    refetchInterval: Boolean(kioskId) && enabled ? 1500 : false,
  })
}

export function useCreateStaffSession() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (payload: {
      patient_name?: string
      kiosk_id?: string
      room_name?: string
      initial_note?: string
    }) => api.createStaffSession(payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["queue"] })
      void qc.invalidateQueries({ queryKey: ["kiosks"] })
    },
  })
}

export function useBindSessionToKiosk() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      ticketNumber,
      kioskId,
    }: {
      ticketNumber: string
      kioskId: string
    }) => api.bindSessionToKiosk(ticketNumber, kioskId),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ["queue"] })
      void qc.invalidateQueries({ queryKey: ["kiosks"] })
      void qc.invalidateQueries({ queryKey: ["kiosk-state", vars.kioskId] })
      void qc.invalidateQueries({ queryKey: ["ticket-status", vars.ticketNumber] })
    },
  })
}

export function useClaimCase() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ ticketNumber, roomName }: { ticketNumber: string; roomName?: string }) =>
      api.claimCase(ticketNumber, roomName),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ["queue"] })
      void qc.invalidateQueries({ queryKey: ["ticket-status", vars.ticketNumber] })
    },
  })
}

export function useReleaseCase() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (ticketNumber: string) => api.releaseCase(ticketNumber),
    onSuccess: (_data, ticketNumber) => {
      void qc.invalidateQueries({ queryKey: ["queue"] })
      void qc.invalidateQueries({ queryKey: ["ticket-status", ticketNumber] })
    },
  })
}

export function useReassignCase() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      ticketNumber,
      targetStaffId,
      roomName,
      reason,
    }: {
      ticketNumber: string
      targetStaffId: string
      roomName?: string
      reason?: string
    }) => api.reassignCase(ticketNumber, targetStaffId, { roomName, reason }),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ["queue"] })
      void qc.invalidateQueries({ queryKey: ["ticket-status", vars.ticketNumber] })
    },
  })
}

export function useParseSemantic() {
  return useMutation({
    mutationFn: (payload: { gloss_sequence?: string[]; translation?: string }) =>
      api.parseSemantic(payload),
  })
}

export function useRecognizeVideo() {
  return useMutation({
    mutationFn: (file: File) => api.recognizeVideo(file),
  })
}

export function useSampleKeypoints() {
  return useMutation({
    mutationFn: (sampleId: string) => api.getSampleKeypoints(sampleId),
  })
}

export function useConfirmCase() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (payload: ConfirmPayload) => api.confirmCase(payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["queue"] })
    },
  })
}

export function useDoctorReply() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      ticketNumber,
      message,
      category,
      overrideGlosses,
      sendVsl,
    }: {
      ticketNumber: string
      message: string
      category?: string
      overrideGlosses?: string[]
      sendVsl?: boolean
    }) =>
      api.sendDoctorReply(ticketNumber, message, category, {
        overrideGlosses,
        sendVsl,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["queue"] })
    },
  })
}

export function useAcknowledgeDoctorReply() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      ticketNumber,
      action,
      note,
    }: {
      ticketNumber: string
      action: "understood" | "yes" | "no" | "need_help"
      note?: string
    }) => api.acknowledgeDoctorReply(ticketNumber, action, note),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ["queue"] })
      void qc.invalidateQueries({ queryKey: ["ticket-status", vars.ticketNumber] })
    },
  })
}

export function useSendPatientMessage() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      ticketNumber,
      text,
      source,
      gloss_sequence,
      vsl_text,
    }: {
      ticketNumber: string
      text: string
      source?: "vsl" | "body_map" | "quick_reply" | "text"
      gloss_sequence?: string[]
      vsl_text?: string | null
    }) =>
      api.sendPatientMessage(ticketNumber, {
        text,
        source,
        gloss_sequence,
        vsl_text,
      }),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ["queue"] })
      void qc.invalidateQueries({ queryKey: ["ticket-status", vars.ticketNumber] })
    },
  })
}

export function useServeTicket() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (ticketNumber: string) => api.serveTicket(ticketNumber),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["queue"] })
    },
  })
}

export function useSetQrPassVisible() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      ticketNumber,
      enabled,
    }: {
      ticketNumber: string
      enabled: boolean
    }) => api.setQrPassVisible(ticketNumber, enabled),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ["queue"] })
      void qc.invalidateQueries({ queryKey: ["ticket-status", vars.ticketNumber] })
    },
  })
}

export function useCallPatient() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      ticketNumber,
      roomName,
      mode = "calling",
    }: {
      ticketNumber: string
      roomName: string
      mode?: "pre_alert" | "calling"
    }) => api.callPatient(ticketNumber, roomName, mode),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: ["queue"] })
      void qc.invalidateQueries({ queryKey: ["ticket-status", vars.ticketNumber] })
    },
  })
}

export function useConfirmOnTheWay() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (ticketNumber: string) => api.confirmOnTheWay(ticketNumber),
    onSuccess: (_data, ticketNumber) => {
      void qc.invalidateQueries({ queryKey: ["queue"] })
      void qc.invalidateQueries({ queryKey: ["ticket-status", ticketNumber] })
    },
  })
}

export function useTicketStatus(ticketNumber: string | null) {
  return useQuery({
    queryKey: ["ticket-status", ticketNumber],
    queryFn: () => api.getTicketStatus(ticketNumber!),
    enabled: Boolean(ticketNumber),
    refetchInterval: 1500,
  })
}

export function useVslGlosses() {
  return useQuery({
    queryKey: ["vsl-glosses"],
    queryFn: () => api.getVslGlosses(),
    staleTime: 300000,
  })
}

export function usePreviewVsl() {
  return useMutation({
    mutationFn: (text: string) => api.previewVsl(text),
  })
}

export function useSynthesizeVsl() {
  return useMutation({
    mutationFn: ({
      text,
      overrideGlosses,
    }: {
      text: string
      overrideGlosses?: string[]
    }) => api.synthesizeVsl(text, overrideGlosses),
  })
}

