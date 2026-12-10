import * as React from "react"
import {
  AlertCircle,
  Eye,
  Hand,
  HelpCircle,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { VslSynthesizeResponse } from "@/lib/types"

type Point2D = [number, number]
type RenderMode = "avatar25d" | "skeleton"
type NmmCueKind = "yes_no" | "wh_question" | "negation" | "emergency" | "instruction"

interface NmmCueInfo {
  kind: NmmCueKind
  label: string
  detail: string
  badgeClass: string
  browColor: string
}

const HAND_EDGES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [0, 9], [9, 10], [10, 11], [11, 12],
  [0, 13], [13, 14], [14, 15], [15, 16],
  [0, 17], [17, 18], [18, 19], [19, 20],
  [5, 9], [9, 13], [13, 17],
]

const PALM_POLYGON_INDICES = [0, 1, 5, 9, 13, 17]

const POSE_EDGES_25: [number, number][] = [
  [9, 10],
  [9, 11], [11, 13],
  [10, 12], [12, 14],
  [9, 19], [10, 20], [19, 20],
  [0, 9], [0, 10],
]

const POSE_KEY_JOINTS_25 = [0, 9, 10, 11, 12, 13, 14, 19, 20]
const FINGERTIPS = new Set([4, 8, 12, 16, 20])

const YES_NO_GLOSSES = new Set([
  "CÓ-KHÔNG",
  "CÓ-CHƯA",
  "PHẢI-KHÔNG",
  "ĐÚNG-KHÔNG",
  "CẦN-KHÔNG",
  "ĐƯỢC-KHÔNG",
  "ĐAU-KHÔNG",
  "SAO-KHÔNG",
])

const WH_GLOSSES = new Set([
  "Ở-ĐÂU",
  "BAO-LÂU",
  "KHI-NÀO",
  "BAO-GIỜ",
  "BAO-NHIÊU",
  "BỆNH-GÌ",
  "TẠI-SAO",
  "GÌ",
  "ĐÂU",
  "SỐ-MẤY",
])

const NEGATION_GLOSSES = new Set([
  "KHÔNG",
  "KHÔNG-CÓ",
  "KHÔNG-CẦN",
  "KHÔNG-ĐƯỢC",
  "KHÔNG-NHẬN",
  "CHƯA",
  "HẾT",
])

const EMERGENCY_GLOSSES = new Set([
  "CẤP-CỨU",
  "KHẨN-CẤP",
  "NGUY-KỊCH",
  "KHÓ-THỞ",
  "THỞ-KHÓ",
  "ĐAU-NGỰC",
  "NGỰC-ĐAU",
  "CHẢY-MÁU",
])

/** Suy diễn ngữ khí phi thủ ngữ (Non-Manual Markers) từ câu văn bản & chuỗi gloss VSL. */
function inferNmmCue(text: string, glossSequence: string[]): NmmCueInfo {
  const upperGlosses = new Set(glossSequence.map((g) => g.toUpperCase()))
  const lower = text.toLowerCase().trim()

  if (
    [...EMERGENCY_GLOSSES].some((g) => upperGlosses.has(g)) ||
    /(cấp cứu|khẩn cấp|nguy kịch|ngay lập tức)/.test(lower)
  ) {
    return {
      kind: "emergency",
      label: "Khẩn cấp · Nét mặt nghiêm trọng",
      detail: "Ưu tiên chú ý và thực hiện ngay theo chỉ dẫn",
      badgeClass: "border-rose-400/50 bg-rose-500/20 text-rose-200",
      browColor: "#fb7185",
    }
  }

  if (
    [...WH_GLOSSES].some((g) => upperGlosses.has(g)) ||
    /(ở đâu|bao lâu|khi nào|bao giờ|bao nhiêu|bệnh gì|tại sao|số mấy|chỗ nào|làm sao)/.test(lower)
  ) {
    return {
      kind: "wh_question",
      label: "Hỏi thông tin · Nhíu mày (Wh)",
      detail: "Câu hỏi tìm vị trí, thời gian hoặc chi tiết triệu chứng",
      badgeClass: "border-amber-400/50 bg-amber-500/20 text-amber-200",
      browColor: "#fbbf24",
    }
  }

  if (
    [...YES_NO_GLOSSES].some((g) => upperGlosses.has(g)) ||
    lower.endsWith("?") ||
    /(có .* không|phải không|được không|chưa\??$)/.test(lower)
  ) {
    return {
      kind: "yes_no",
      label: "Hỏi Có / Không · Nhướng mày",
      detail: "Câu hỏi xác nhận — người bệnh có thể chọn Có hoặc Không",
      badgeClass: "border-sky-400/50 bg-sky-500/20 text-sky-200",
      browColor: "#38bdf8",
    }
  }

  if (
    [...NEGATION_GLOSSES].some((g) => upperGlosses.has(g)) ||
    /(không cần|không được|không có|chưa cần|đừng )/.test(lower)
  ) {
    return {
      kind: "negation",
      label: "Phủ định · Lắc đầu nhẹ",
      detail: "Thông báo không cần hoặc chưa thực hiện thao tác",
      badgeClass: "border-orange-400/50 bg-orange-500/20 text-orange-200",
      browColor: "#fb923c",
    }
  }

  return {
    kind: "instruction",
    label: "Hướng dẫn · Nét mặt tự nhiên",
    detail: "Chỉ dẫn tiếp nhận và phối hợp khám từ nhân viên y tế",
    badgeClass: "border-emerald-400/40 bg-emerald-500/15 text-emerald-200",
    browColor: "#334155",
  }
}

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1])
}

function avgPoint(pts: (Point2D | null)[]): Point2D | null {
  const valid = pts.filter((p): p is Point2D => p !== null)
  if (valid.length === 0) return null
  const sx = valid.reduce((acc, p) => acc + p[0], 0)
  const sy = valid.reduce((acc, p) => acc + p[1], 0)
  return [sx / valid.length, sy / valid.length]
}

/** Phản chiếu điểm P qua trục đối xứng mặt đi từ đỉnh trán (A) xuống cằm (B). */
function reflectAcrossAxis(p: Point2D, a: Point2D, b: Point2D): Point2D {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const lenSq = dx * dx + dy * dy
  if (lenSq < 1e-4) return p
  const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq
  const projX = a[0] + t * dx
  const projY = a[1] + t * dy
  return [2 * projX - p[0], 2 * projY - p[1]]
}

function strokePolyline(
  ctx: CanvasRenderingContext2D,
  pts: (Point2D | null)[],
  closed = false,
) {
  const valid = pts.filter((p): p is Point2D => p !== null)
  if (valid.length < 2) return
  ctx.beginPath()
  ctx.moveTo(valid[0][0], valid[0][1])
  for (let i = 1; i < valid.length; i++) {
    ctx.lineTo(valid[i][0], valid[i][1])
  }
  if (closed) ctx.closePath()
  ctx.stroke()
}

function drawCapsuleLimb(
  ctx: CanvasRenderingContext2D,
  a: Point2D | null,
  b: Point2D | null,
  width: number,
  fillColor: string,
  outlineColor: string,
) {
  if (!a || !b) return
  ctx.save()
  ctx.lineCap = "round"
  ctx.beginPath()
  ctx.moveTo(a[0], a[1])
  ctx.lineTo(b[0], b[1])
  ctx.strokeStyle = outlineColor
  ctx.lineWidth = width + 3
  ctx.stroke()

  ctx.beginPath()
  ctx.moveTo(a[0], a[1])
  ctx.lineTo(b[0], b[1])
  ctx.strokeStyle = fillColor
  ctx.lineWidth = width
  ctx.stroke()
  ctx.restore()
}

function drawStylizedHand(
  ctx: CanvasRenderingContext2D,
  getPt: (offset: number, idx: number) => Point2D | null,
  handOffset: number,
  wristPoseIdx: number,
  accentColor: string,
  palmFill: string,
) {
  const wristPose = getPt(0, wristPoseIdx)
  const handRoot = getPt(handOffset, 0)
  if (wristPose && handRoot) {
    drawCapsuleLimb(ctx, wristPose, handRoot, 9, "#f3c7a4", "rgba(15, 23, 42, 0.55)")
  }

  // Tô khối lòng bàn tay giúp người xem đọc rõ hướng mở/úp và hình bàn tay
  const palmPts = PALM_POLYGON_INDICES.map((i) => getPt(handOffset, i)).filter(
    (p): p is Point2D => p !== null,
  )
  if (palmPts.length >= 4) {
    ctx.save()
    ctx.beginPath()
    ctx.moveTo(palmPts[0][0], palmPts[0][1])
    for (let i = 1; i < palmPts.length; i++) {
      ctx.lineTo(palmPts[i][0], palmPts[i][1])
    }
    ctx.closePath()
    ctx.fillStyle = palmFill
    ctx.fill()
    ctx.strokeStyle = accentColor
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.restore()
  }

  // Các đốt ngón tay dày dặn, sắc nét
  ctx.save()
  ctx.lineCap = "round"
  ctx.lineJoin = "round"
  for (const [i1, i2] of HAND_EDGES) {
    const p1 = getPt(handOffset, i1)
    const p2 = getPt(handOffset, i2)
    if (!p1 || !p2) continue

    ctx.beginPath()
    ctx.moveTo(p1[0], p1[1])
    ctx.lineTo(p2[0], p2[1])
    ctx.strokeStyle = "rgba(15, 23, 42, 0.65)"
    ctx.lineWidth = 5.2
    ctx.stroke()

    ctx.beginPath()
    ctx.moveTo(p1[0], p1[1])
    ctx.lineTo(p2[0], p2[1])
    ctx.strokeStyle = accentColor
    ctx.lineWidth = 3.2
    ctx.stroke()
  }

  for (let i = 0; i < 21; i++) {
    const pt = getPt(handOffset, i)
    if (!pt) continue
    const isTip = FINGERTIPS.has(i)
    ctx.beginPath()
    ctx.arc(pt[0], pt[1], isTip ? 3.4 : 2.1, 0, Math.PI * 2)
    ctx.fillStyle = isTip ? "#fef08a" : "#ffffff"
    ctx.fill()
    if (isTip) {
      ctx.lineWidth = 1.2
      ctx.strokeStyle = accentColor
      ctx.stroke()
    }
  }
  ctx.restore()
}

function drawAvatar25D(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  getPt: (offset: number, idx: number) => Point2D | null,
  nmmCue: NmmCueInfo,
) {
  // Nền y tế tương phản cao có hào quang nhẹ phía sau nhân vật
  const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.38, 24, w * 0.5, h * 0.5, w * 0.72)
  bgGrad.addColorStop(0, "#1c2a42")
  bgGrad.addColorStop(1, "#0d1320")
  ctx.fillStyle = bgGrad
  ctx.fillRect(0, 0, w, h)

  const ls = getPt(0, 9) // Vai trái
  const rs = getPt(0, 10) // Vai phải
  const le = getPt(0, 11) // Khuỷu trái
  const re = getPt(0, 12) // Khuỷu phải
  const lw = getPt(0, 13) // Cổ tay trái
  const rw = getPt(0, 14) // Cổ tay phải
  const lh = getPt(0, 19) // Hông trái
  const rh = getPt(0, 20) // Hông phải

  // 1. Thân áo y tế 2.5D (cổ + vai + thân)
  if (ls && rs) {
    const shoulderMid: Point2D = [(ls[0] + rs[0]) / 2, (ls[1] + rs[1]) / 2]
    const shoulderSpan = Math.max(dist(ls, rs), 60)
    const hipL: Point2D = lh ?? [ls[0] + shoulderSpan * 0.08, ls[1] + shoulderSpan * 1.35]
    const hipR: Point2D = rh ?? [rs[0] - shoulderSpan * 0.08, rs[1] + shoulderSpan * 1.35]

    // Cổ nối lên đầu
    const chinPt = getPt(75, 69) ?? getPt(0, 0)
    if (chinPt) {
      drawCapsuleLimb(
        ctx,
        shoulderMid,
        [chinPt[0], chinPt[1] - 4],
        shoulderSpan * 0.24,
        "#e6b692",
        "rgba(15, 23, 42, 0.35)",
      )
    }

    // Áo blouse/đồng phục y tế bo vai mềm
    const coatGrad = ctx.createLinearGradient(0, shoulderMid[1] - 10, 0, Math.max(hipL[1], hipR[1]))
    coatGrad.addColorStop(0, "#0f766e")
    coatGrad.addColorStop(1, "#115e59")

    ctx.save()
    ctx.beginPath()
    ctx.moveTo(ls[0] - shoulderSpan * 0.06, ls[1] + 4)
    ctx.quadraticCurveTo(shoulderMid[0], shoulderMid[1] - 10, rs[0] + shoulderSpan * 0.06, rs[1] + 4)
    ctx.lineTo(hipR[0], hipR[1])
    ctx.lineTo(hipL[0], hipL[1])
    ctx.closePath()
    ctx.fillStyle = coatGrad
    ctx.fill()
    ctx.strokeStyle = "#2dd4bf"
    ctx.lineWidth = 2
    ctx.stroke()

    // Cổ chữ V áo y tế tạo điểm nhấn trực quan
    ctx.beginPath()
    ctx.moveTo(shoulderMid[0] - shoulderSpan * 0.14, shoulderMid[1] - 2)
    ctx.lineTo(shoulderMid[0], shoulderMid[1] + shoulderSpan * 0.22)
    ctx.lineTo(shoulderMid[0] + shoulderSpan * 0.14, shoulderMid[1] - 2)
    ctx.strokeStyle = "rgba(240, 253, 250, 0.75)"
    ctx.lineWidth = 2.5
    ctx.stroke()
    ctx.restore()
  }

  // 2. Cánh tay trên & cẳng tay (độ dày theo tỷ lệ thân)
  const armWidth = ls && rs ? Math.max(10, Math.min(18, dist(ls, rs) * 0.13)) : 13
  drawCapsuleLimb(ctx, ls, le, armWidth, "#0d9488", "rgba(15, 23, 42, 0.45)")
  drawCapsuleLimb(ctx, le, lw, armWidth * 0.85, "#14b8a6", "rgba(15, 23, 42, 0.45)")
  drawCapsuleLimb(ctx, rs, re, armWidth, "#0d9488", "rgba(15, 23, 42, 0.45)")
  drawCapsuleLimb(ctx, re, rw, armWidth * 0.85, "#14b8a6", "rgba(15, 23, 42, 0.45)")

  // 3. Đầu & Khuôn mặt biểu cảm kết nối 70 điểm thật
  const forehead = getPt(75, 51)
  const chin = getPt(75, 69)
  const rightContour = Array.from({ length: 19 }, (_, idx) => getPt(75, 51 + idx)).filter(
    (p): p is Point2D => p !== null,
  )

  if (forehead && chin && rightContour.length >= 10) {
    const mirroredLeft = rightContour
      .slice(1, -1)
      .reverse()
      .map((p) => reflectAcrossAxis(p, forehead, chin))
    const headPoly = [...rightContour, ...mirroredLeft]

    const faceGrad = ctx.createLinearGradient(forehead[0], forehead[1], chin[0], chin[1])
    faceGrad.addColorStop(0, "#fde0c8")
    faceGrad.addColorStop(1, "#f2c19c")

    ctx.save()
    ctx.beginPath()
    ctx.moveTo(headPoly[0][0], headPoly[0][1])
    for (let i = 1; i < headPoly.length; i++) {
      ctx.lineTo(headPoly[i][0], headPoly[i][1])
    }
    ctx.closePath()
    ctx.fillStyle = faceGrad
    ctx.fill()
    ctx.strokeStyle = "rgba(15, 23, 42, 0.45)"
    ctx.lineWidth = 2
    ctx.stroke()

    // Mái tóc đơn giản ôm phần đỉnh trán giúp khuôn mặt tự nhiên
    const topLeft = mirroredLeft[mirroredLeft.length - 2] ?? forehead
    const topRight = rightContour[2] ?? forehead
    ctx.beginPath()
    ctx.moveTo(topLeft[0], topLeft[1])
    ctx.quadraticCurveTo(
      forehead[0],
      forehead[1] - dist(forehead, chin) * 0.14,
      topRight[0],
      topRight[1],
    )
    ctx.quadraticCurveTo(forehead[0], forehead[1] + 4, topLeft[0], topLeft[1])
    ctx.fillStyle = "#1e293b"
    ctx.fill()

    // Sống mũi (42..50)
    const nosePts = Array.from({ length: 9 }, (_, i) => getPt(75, 42 + i))
    ctx.strokeStyle = "rgba(180, 118, 82, 0.72)"
    ctx.lineWidth = 1.8
    ctx.lineCap = "round"
    strokePolyline(ctx, nosePts.slice(0, 7))

    // Hai mắt (Left: 20..25, Right: 26..31) + đồng tử rõ nét
    const leftEyePts = Array.from({ length: 6 }, (_, i) => getPt(75, 20 + i))
    const rightEyePts = Array.from({ length: 6 }, (_, i) => getPt(75, 26 + i))
    const faceScale = Math.max(dist(forehead, chin), 36)

    for (const eyePts of [leftEyePts, rightEyePts]) {
      const center = avgPoint(eyePts)
      const validEye = eyePts.filter((p): p is Point2D => p !== null)
      if (!center || validEye.length < 3) continue
      const eyeW = Math.max(dist(validEye[0], validEye[validEye.length - 1]), faceScale * 0.11)
      const eyeH = Math.max(eyeW * 0.42, 2.5)

      ctx.beginPath()
      ctx.ellipse(center[0], center[1] - eyeH * 0.15, eyeW * 0.52, eyeH, 0, 0, Math.PI * 2)
      ctx.fillStyle = "#ffffff"
      ctx.fill()
      ctx.strokeStyle = "#334155"
      ctx.lineWidth = 1.2
      ctx.stroke()

      ctx.beginPath()
      ctx.arc(center[0], center[1] - eyeH * 0.1, Math.max(eyeH * 0.68, 1.8), 0, Math.PI * 2)
      ctx.fillStyle = "#0f172a"
      ctx.fill()
    }

    // Lông mày trái (32..36) & phải (37..41) — nhấn mạnh màu ngữ khí NMM
    const leftBrowPts = Array.from({ length: 5 }, (_, i) => getPt(75, 32 + i))
    const rightBrowPts = Array.from({ length: 5 }, (_, i) => getPt(75, 37 + i))
    const browOffsetY =
      nmmCue.kind === "yes_no" ? -1.8 : nmmCue.kind === "wh_question" ? 1.2 : 0
    const shiftPts = (pts: (Point2D | null)[]) =>
      pts.map((p): Point2D | null => (p ? [p[0], p[1] + browOffsetY] : null))

    ctx.strokeStyle = nmmCue.kind === "instruction" ? "#1e293b" : nmmCue.browColor
    ctx.lineWidth = 3.2
    ctx.lineCap = "round"
    ctx.lineJoin = "round"
    strokePolyline(ctx, shiftPts(leftBrowPts))
    strokePolyline(ctx, shiftPts(rightBrowPts))

    // Môi (0..10 viền ngoài dưới, 11..19 viền trong)
    const outerLip = Array.from({ length: 11 }, (_, i) => getPt(75, i))
    const innerLip = Array.from({ length: 9 }, (_, i) => getPt(75, 11 + i))
    const leftCorner = outerLip[0]
    const rightCorner = outerLip[10]
    const mouthCenterTop = innerLip[5] ?? outerLip[5]

    if (leftCorner && rightCorner && mouthCenterTop) {
      ctx.beginPath()
      ctx.moveTo(leftCorner[0], leftCorner[1])
      for (let i = 1; i < outerLip.length; i++) {
        const pt = outerLip[i]
        if (pt) ctx.lineTo(pt[0], pt[1])
      }
      ctx.quadraticCurveTo(
        mouthCenterTop[0],
        mouthCenterTop[1] - faceScale * 0.035,
        leftCorner[0],
        leftCorner[1],
      )
      ctx.fillStyle = "rgba(190, 82, 82, 0.72)"
      ctx.fill()
      ctx.strokeStyle = "#881337"
      ctx.lineWidth = 1.4
      ctx.stroke()
    }
    ctx.restore()
  } else {
    // Dự phòng nếu frame thiếu face landmarks
    const nose = getPt(0, 0)
    if (nose) {
      const r = ls && rs ? Math.max(20, dist(ls, rs) * 0.24) : 26
      ctx.save()
      ctx.beginPath()
      ctx.arc(nose[0], nose[1] - r * 0.1, r, 0, Math.PI * 2)
      ctx.fillStyle = "#f5cba7"
      ctx.fill()
      ctx.strokeStyle = "#2dd4bf"
      ctx.lineWidth = 2
      ctx.stroke()
      ctx.restore()
    }
  }

  // 4. Hai bàn tay 2.5D nằm ở lớp trên cùng để không bị thân/mặt che khuất
  drawStylizedHand(
    ctx,
    getPt,
    285,
    13,
    "#34d399",
    "rgba(16, 185, 129, 0.26)",
  )
  drawStylizedHand(
    ctx,
    getPt,
    348,
    14,
    "#fb923c",
    "rgba(251, 146, 60, 0.26)",
  )
}

function drawRawSkeleton(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  getPt: (offset: number, idx: number) => Point2D | null,
) {
  ctx.fillStyle = "rgb(18, 22, 32)"
  ctx.fillRect(0, 0, w, h)

  // Mặt (70 điểm nối nét cơ bản)
  ctx.fillStyle = "rgb(140, 160, 190)"
  for (let i = 0; i < 70; i++) {
    const pt = getPt(75, i)
    if (pt) {
      ctx.beginPath()
      ctx.arc(pt[0], pt[1], 1.7, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // Cơ thể (25 điểm)
  ctx.strokeStyle = "#00c8dc"
  ctx.lineWidth = 3.5
  ctx.lineCap = "round"
  for (const [i1, i2] of POSE_EDGES_25) {
    const p1 = getPt(0, i1)
    const p2 = getPt(0, i2)
    if (p1 && p2) {
      ctx.beginPath()
      ctx.moveTo(p1[0], p1[1])
      ctx.lineTo(p2[0], p2[1])
      ctx.stroke()
    }
  }
  for (const idx of POSE_KEY_JOINTS_25) {
    const pt = getPt(0, idx)
    if (pt) {
      ctx.beginPath()
      ctx.arc(pt[0], pt[1], 4, 0, Math.PI * 2)
      ctx.fillStyle = "#ffffff"
      ctx.fill()
      ctx.lineWidth = 2
      ctx.strokeStyle = "#00c8dc"
      ctx.stroke()
    }
  }

  const drawHand = (handOffset: number, wristPoseIdx: number, color: string) => {
    ctx.strokeStyle = color
    ctx.lineWidth = 3
    const wrist = getPt(0, wristPoseIdx)
    const root = getPt(handOffset, 0)
    if (wrist && root) {
      ctx.beginPath()
      ctx.moveTo(wrist[0], wrist[1])
      ctx.lineTo(root[0], root[1])
      ctx.stroke()
    }
    for (const [i1, i2] of HAND_EDGES) {
      const p1 = getPt(handOffset, i1)
      const p2 = getPt(handOffset, i2)
      if (p1 && p2) {
        ctx.beginPath()
        ctx.moveTo(p1[0], p1[1])
        ctx.lineTo(p2[0], p2[1])
        ctx.stroke()
      }
    }
    for (let i = 0; i < 21; i++) {
      const pt = getPt(handOffset, i)
      if (pt) {
        ctx.beginPath()
        ctx.arc(pt[0], pt[1], FINGERTIPS.has(i) ? 3.5 : 2.3, 0, Math.PI * 2)
        ctx.fillStyle = "#ffff64"
        ctx.fill()
      }
    }
  }

  drawHand(285, 13, "#00e68c")
  drawHand(348, 14, "#ff783c")
}

interface VslSkeletonPlayerProps {
  data: VslSynthesizeResponse | null
  isLoading?: boolean
  compact?: boolean
  onActiveGlossChange?: (gloss: string | null) => void
}

const PLAYBACK_RATES = [0.5, 0.7, 1] as const
type PlaybackRate = (typeof PLAYBACK_RATES)[number]

export function VslSkeletonPlayer({
  data,
  isLoading = false,
  compact = false,
  onActiveGlossChange,
}: VslSkeletonPlayerProps) {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null)
  const [frameIdx, setFrameIdx] = React.useState(0)
  const [isPlaying, setIsPlaying] = React.useState(true)
  const [renderMode, setRenderMode] = React.useState<RenderMode>("avatar25d")
  const [playbackRate, setPlaybackRate] = React.useState<PlaybackRate>(0.7)

  React.useEffect(() => {
    setFrameIdx(0)
    setIsPlaying(true)
  }, [data?.text, data?.num_frames])

  React.useEffect(() => {
    if (!data || data.frames.length === 0 || !isPlaying) return
    const total = data.frames.length
    const effectiveFps = (data.fps || 30) * playbackRate
    const timer = window.setInterval(() => {
      setFrameIdx((prev) => (prev + 1) % total)
    }, 1000 / effectiveFps)
    return () => window.clearInterval(timer)
  }, [data, isPlaying, playbackRate])

  const activeGloss = React.useMemo(() => {
    if (!data?.gloss_frame_boundaries?.length) return null
    const found = data.gloss_frame_boundaries.find(
      (b) => frameIdx >= b.start && frameIdx < b.end,
    )
    return found?.gloss ?? null
  }, [data, frameIdx])

  const nmmCue = React.useMemo(
    () => inferNmmCue(data?.text ?? "", data?.gloss_sequence ?? []),
    [data?.text, data?.gloss_sequence],
  )

  React.useEffect(() => {
    onActiveGlossChange?.(activeGloss)
  }, [activeGloss, onActiveGlossChange])

  // Tính khung bao chung cho toàn bộ clip để giữ nhân vật cân giữa và không bị cắt ngón tay ở rìa dưới
  const clipBounds = React.useMemo(() => {
    if (!data?.frames?.length) {
      return { cx: 0.5, cy: 0.5, span: 1.0 }
    }
    let minX = 1.0
    let maxX = 0.0
    let minY = 1.0
    let maxY = 0.0
    let hasPoint = false

    for (const fv of data.frames) {
      // Quét thân trên (pose 0..20) + mặt (75..285) + 2 bàn tay (285..411)
      for (let i = 0; i < 411; i += 3) {
        if (i >= 21 * 3 && i < 25 * 3) continue
        const x = fv[i]
        const y = fv[i + 1]
        if (!x && !y) continue
        hasPoint = true
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }

    if (!hasPoint) return { cx: 0.5, cy: 0.5, span: 1.0 }
    const span = Math.max(maxX - minX, maxY - minY, 0.35) * 1.18
    return {
      cx: (minX + maxX) / 2,
      cy: (minY + maxY) / 2,
      span,
    }
  }, [data])

  React.useEffect(() => {
    if (!data || data.frames.length === 0) return
    const canvas = canvasRef.current
    if (!canvas) return
    const frameVec = data.frames[frameIdx]
    if (!frameVec || frameVec.length < 411) return

    const w = 440
    const h = 440
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }

    const ctx = canvas.getContext("2d")
    if (!ctx) return

    const getPt = (offset: number, idx: number): Point2D | null => {
      const x = frameVec[offset + idx * 3]
      const y = frameVec[offset + idx * 3 + 1]
      if (!x && !y) return null
      const nx = (x - clipBounds.cx) / clipBounds.span + 0.5
      const ny = (y - clipBounds.cy) / clipBounds.span + 0.5
      return [nx * w, ny * h]
    }

    if (renderMode === "avatar25d") {
      drawAvatar25D(ctx, w, h, getPt, nmmCue)
    } else {
      drawRawSkeleton(ctx, w, h, getPt)
    }
  }, [data, frameIdx, clipBounds, renderMode, nmmCue])

  if (isLoading) {
    return (
      <div
        className={`flex items-center justify-center gap-2.5 rounded-xl border bg-[#121620] text-sm text-slate-300 ${
          compact ? "h-40" : "h-64"
        }`}
      >
        <Loader2 className="size-5 animate-spin text-primary" />
        <span>Đang tổng hợp ký hiệu VSL phản hồi...</span>
      </div>
    )
  }

  if (!data || data.frames.length === 0) {
    return null
  }

  return (
    <div
      className={`rounded-xl border bg-slate-950/95 text-white ${
        compact ? "space-y-2 p-2.5" : "space-y-3 p-3.5"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
          <Hand className="size-4 text-emerald-400" />
          <span>Phản hồi bằng Ngôn ngữ ký hiệu VSL</span>
          <Badge
            variant="secondary"
            className="bg-emerald-500/20 text-emerald-300 border-emerald-500/30 text-[10px]"
          >
            {data.mode === "full_sentence"
              ? "Mẫu nguyên câu VSL-GH"
              : `Ghép ${data.gloss_sequence.length} ký hiệu chuẩn S01`}
          </Badge>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div
            className="flex items-center rounded-md border border-slate-700 bg-slate-900 p-0.5"
            role="group"
            aria-label="Tốc độ phát ký hiệu"
          >
            {PLAYBACK_RATES.map((rate) => (
              <button
                key={rate}
                type="button"
                onClick={() => setPlaybackRate(rate)}
                className={`cursor-pointer rounded px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                  playbackRate === rate
                    ? "bg-emerald-500 text-slate-950"
                    : "text-slate-300 hover:text-white"
                }`}
                title={`Tốc độ phát ${rate}x`}
              >
                {rate}x
              </button>
            ))}
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-7 gap-1 px-2.5 text-xs"
            onClick={() =>
              setRenderMode((m) => (m === "avatar25d" ? "skeleton" : "avatar25d"))
            }
            title="Chuyển đổi giữa Avatar 2.5D biểu cảm và khung xương gốc"
          >
            {renderMode === "avatar25d" ? (
              <>
                <Eye className="size-3.5" />
                Khung xương
              </>
            ) : (
              <>
                <Sparkles className="size-3.5" />
                Avatar 2.5D
              </>
            )}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-7 px-2.5 text-xs"
            onClick={() => setIsPlaying((p) => !p)}
          >
            {isPlaying ? (
              <Pause className="size-3.5" />
            ) : (
              <Play className="size-3.5" />
            )}
            {isPlaying ? "Tạm dừng" : "Phát tiếp"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-7 px-2.5 text-xs"
            onClick={() => {
              setFrameIdx(0)
              setIsPlaying(true)
            }}
          >
            <RotateCcw className="size-3.5" />
            Xem lại
          </Button>
        </div>
      </div>

      <div
        className={`grid items-center ${
          compact ? "gap-2.5 md:grid-cols-[152px_1fr]" : "gap-4 md:grid-cols-[300px_1fr]"
        }`}
      >
        <div
          className={`relative mx-auto aspect-square w-full overflow-hidden rounded-lg border border-slate-800 bg-[#0d1320] ${
            compact ? "max-w-[152px]" : "max-w-[300px]"
          }`}
        >
          <canvas ref={canvasRef} className="size-full object-contain" />
          <span className="absolute bottom-2 left-2 rounded-full bg-slate-950/80 px-2 py-0.5 text-[11px] font-medium text-slate-300 tabular-nums">
            Frame {frameIdx + 1}/{data.frames.length}
          </span>
          {activeGloss && (
            <span className="absolute top-2 left-2 rounded-md bg-emerald-500/90 px-2.5 py-0.5 text-xs font-bold text-slate-950 shadow">
              {activeGloss}
            </span>
          )}
          <span className="absolute top-2 right-2 rounded-md bg-slate-950/75 px-2 py-0.5 text-[10px] font-medium text-slate-300">
            {renderMode === "avatar25d" ? "Avatar 2.5D" : "Raw Skeleton"}
          </span>
        </div>

        <div className="space-y-3">
          {/* Hiển thị ngữ khí phi thủ ngữ (NMM) giúp người bệnh nắm đúng câu hỏi / phủ định */}
          <div
            className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${nmmCue.badgeClass}`}
          >
            <HelpCircle className="mt-0.5 size-4 shrink-0" />
            <div>
              <p className="font-semibold">{nmmCue.label}</p>
              <p className="text-[11px] opacity-85">{nmmCue.detail}</p>
            </div>
          </div>

          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
              Chuỗi ký hiệu VSL đang phát (sáng theo nhịp tay):
            </p>
            <div className="flex flex-wrap gap-1.5">
              {data.gloss_sequence.map((g, i) => {
                const isActive = activeGloss === g
                return (
                  <span
                    key={`${g}-${i}`}
                    className={`rounded-md px-2.5 py-1 text-xs font-bold transition-colors ${
                      isActive
                        ? "bg-emerald-400 text-slate-950 shadow-sm"
                        : "bg-slate-800 text-slate-300"
                    }`}
                  >
                    {g}
                  </span>
                )
              })}
            </div>
          </div>

          {data.missing_terms.length > 0 && (
            <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-200">
              <AlertCircle className="size-4 shrink-0 text-amber-400 mt-0.5" />
              <div>
                <p className="font-semibold text-amber-300">
                  Thông tin chữ/số bổ sung (ngoài 368 ký hiệu mẫu):
                </p>
                <p className="mt-0.5 font-bold text-sm text-white">
                  {data.missing_terms.join(" • ")}
                </p>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
            <span className="flex items-center gap-1 text-[#34d399]">
              <span className="size-2 rounded-full bg-[#34d399]" />
              Tay trái
            </span>
            <span className="flex items-center gap-1 text-[#fb923c]">
              <span className="size-2 rounded-full bg-[#fb923c]" />
              Tay phải
            </span>
            <span className="flex items-center gap-1 text-[#2dd4bf]">
              <span className="size-2 rounded-full bg-[#2dd4bf]" />
              {renderMode === "avatar25d" ? "Nhân vật & Biểu cảm" : "Khung cơ thể"}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
