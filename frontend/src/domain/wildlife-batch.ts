import type { EntryRow } from '@/data/types'

/**
 * 动物观测的批量核对与「批量采用单」。
 *
 * 现场组多选动物观测记录后，按「观察日 + 实际事件」归并成采用单：
 * - 同一现场事件的重复上传只保留一条采用行，重复材料单独登记、不重复计数；
 * - 不同观察日的独立观测各自成行，原登记号分别保留；
 * - 同一事件的两份原件数字不一致时，行进入「待复核」，必须把两份原件都交办
 *   数字复核，不能按收到顺序挑一个数字；
 * - 采用行可以分日签收，也可以等全部数字回来后整批一次签收。
 */

export type BatchStatus = '待复核' | '待签收' | '部分签收' | '已签收' | '已撤回'
export type LineStatus = '待复核' | '待签收' | '已签收'
export type MaterialRole = '原件' | '重复补报'
export type ReviewTaskState = '未决' | '已交办' | '已回交'

export type DeclaredCount = {
  entryId: number
  registrationNo: string
  count: number
}

export type ReviewTask = DeclaredCount & {
  state: ReviewTaskState
  returnedCount: number | null
  assignedTo?: string
  note?: string
}

export type LineVerification = {
  count: number
  verifier: string
  registrationNos: string[]
  note: string
  at: string
}

export type AdoptionMaterial = {
  entryId: number
  registrationNo: string
  observationDay: string
  eventKey: string
  species: string
  declaredCount: number
  role: MaterialRole
  claimed: boolean
  lineKey: string
  receivedAt: string
}

export type AdoptionLine = {
  key: string
  observationDay: string
  eventKey: string
  species: string
  registrationNos: string[]
  canonicalRegistrationNo: string
  duplicateRegistrationNos: string[]
  declaredCounts: DeclaredCount[]
  receivedCounts: number[]
  conflict: boolean
  status: LineStatus
  adoptedCount: number | null
  verification: LineVerification | null
  reviewTasks: ReviewTask[]
  habitatEntryId: number | null
  signedAt: string | null
  signedBy: string | null
  receiptNo: string | null
}

export type AdoptionReceipt = {
  receiptNo: string
  items: { lineKey: string; observationDay: string; eventKey: string; count: number }[]
  totalCount: number
  signedBy: string
  at: string
}

export type AdoptionBatch = {
  id: number
  batchNo: string
  createdAt: string
  createdBy: string
  status: BatchStatus
  /** 按日签收：各行可凭回执分别采用；整批签收：保留整批待复核，核验后一次签。 */
  strategy: '按日签收' | '整批签收'
  lines: AdoptionLine[]
  materials: AdoptionMaterial[]
  receipts: AdoptionReceipt[]
}

export type AdoptionPlanLine = {
  key: string
  observationDay: string
  eventKey: string
  species: string
  registrationNos: string[]
  canonicalRegistrationNo: string
  duplicateRegistrationNos: string[]
  declaredCounts: DeclaredCount[]
  receivedCounts: number[]
  conflict: boolean
  members: EntryRow[]
}

/** 列表侧可勾选的批次成员：带上原始编号与观察日，跨页勾选也不会串到另一天。 */
export type SelectableEntry = EntryRow & {
  registrationNo: string
  observationDay: string
  eventKey: string
  declaredCount: number
  inBatch: boolean
  canSelect: boolean
  reason: string
}

export type AdoptionLineView = AdoptionLine & {
  displayCount: string
  reviewSummary: string
}

export type AdoptionDayView = {
  observationDay: string
  lines: AdoptionLineView[]
  adoptedTotal: number
  signedCount: number
  lineCount: number
}

export type AdoptionBatchView = AdoptionBatch & {
  days: AdoptionDayView[]
  stats: {
    lineCount: number
    signedLineCount: number
    pendingLineCount: number
    conflictLineCount: number
    receivedMaterialCount: number
    duplicateMaterialCount: number
    adoptedTotal: number
  }
}

export function registrationNoOf(row: EntryRow): string {
  return String(row['登记编号'] ?? '').trim() || `#${row.id}`
}

export function declaredCountOf(row: EntryRow): number {
  const value = Number(row['个体数量'])
  return Number.isFinite(value) ? value : 0
}

export function dayEventOf(row: EntryRow): { observationDay: string; eventKey: string; groupKey: string } {
  const rawDay = String(row['观察日'] ?? '').trim()
  const rawEvent = String(row['实际事件'] ?? '').trim()
  const registrationNo = registrationNoOf(row)
  const observationDay = rawDay || '未注明观察日'
  // 没有实际事件时用原登记号兜底，避免把互不相关的记录误合并。
  const eventKey = rawEvent || `登记 ${registrationNo}`
  return {
    observationDay,
    eventKey,
    groupKey: `${observationDay}\u0000${eventKey}`,
  }
}

/** 按观察日与实际事件归并勾选记录；只处理传入的行，不额外抓取同事件的其他行。 */
export function planAdoption(rows: EntryRow[]): AdoptionPlanLine[] {
  const ordered = [...rows].sort((a, b) => Number(a.id) - Number(b.id))
  const groups = new Map<string, EntryRow[]>()
  for (const row of ordered) {
    const { groupKey } = dayEventOf(row)
    const members = groups.get(groupKey)
    if (members) members.push(row)
    else groups.set(groupKey, [row])
  }
  return [...groups.values()].map((members) => {
    const first = members[0]
    const { observationDay, eventKey } = dayEventOf(first)
    const declaredCounts = members.map((row) => ({
      entryId: Number(row.id),
      registrationNo: registrationNoOf(row),
      count: declaredCountOf(row),
    }))
    const receivedCounts = [...new Set(declaredCounts.map((item) => item.count))]
    return {
      key: `${observationDay}\u0000${eventKey}`,
      observationDay,
      eventKey,
      species: String(first['物种名称'] ?? ''),
      registrationNos: members.map(registrationNoOf),
      canonicalRegistrationNo: registrationNoOf(first),
      duplicateRegistrationNos: members.slice(1).map(registrationNoOf),
      declaredCounts,
      receivedCounts,
      conflict: receivedCounts.length > 1,
      members,
    }
  })
}

export function lineStatusOf(lines: AdoptionLine[]): BatchStatus {
  if (lines.length > 0 && lines.every((line) => line.status === '已签收')) return '已签收'
  if (lines.some((line) => line.status === '已签收')) return '部分签收'
  if (lines.some((line) => line.status === '待复核')) return '待复核'
  return '待签收'
}

export function conflictLabel(line: AdoptionLine): string {
  if (!line.conflict) return line.adoptedCount === null ? '未定' : `${line.adoptedCount} 只`
  if (line.verification) return `${line.verification.count} 只（已复核）`
  return `未决：${line.receivedCounts.map((count) => `${count} 只`).join(' / ')}`
}

export function lineView(line: AdoptionLine): AdoptionLineView {
  const review = line.conflict
    ? line.reviewTasks
        .map((task) => `${task.registrationNo}：${task.count} 只（${task.state}）`)
        .join('；')
    : '单份材料，无需复核'
  // 未决数字要直接摆给核验人看，不能只显示一个按收到顺序挑出来的数。
  return {
    ...line,
    displayCount: conflictLabel(line),
    reviewSummary: review,
  }
}

export function batchView(batch: AdoptionBatch): AdoptionBatchView {
  const dayMap = new Map<string, AdoptionLine[]>()
  for (const line of batch.lines) {
    const lines = dayMap.get(line.observationDay)
    if (lines) lines.push(line)
    else dayMap.set(line.observationDay, [line])
  }
  const days = [...dayMap.entries()].map(([observationDay, lines]) => ({
    observationDay,
    lines: lines.map(lineView),
    adoptedTotal: lines.reduce((sum, line) => sum + (line.status === '已签收' ? line.adoptedCount ?? 0 : 0), 0),
    signedCount: lines.filter((line) => line.status === '已签收').length,
    lineCount: lines.length,
  }))
  const signedLines = batch.lines.filter((line) => line.status === '已签收')
  return {
    ...batch,
    // 每一行都带展示用的采用数字与复核摘要，回查时无需另算。
    lines: batch.lines.map(lineView),
    days,
    stats: {
      lineCount: batch.lines.length,
      signedLineCount: signedLines.length,
      pendingLineCount: batch.lines.filter((line) => line.status !== '已签收').length,
      // 待复核行只统计还未签收的冲突行，签收后状态归零。
      conflictLineCount: batch.lines.filter((line) => line.conflict && line.status === '待复核').length,
      receivedMaterialCount: batch.materials.length,
      duplicateMaterialCount: batch.materials.filter((material) => material.role === '重复补报').length,
      adoptedTotal: signedLines.reduce((sum, line) => sum + (line.adoptedCount ?? 0), 0),
    },
  }
}

export function buildBatchLines(batchNo: string, rows: EntryRow[]): AdoptionLine[] {
  return planAdoption(rows).map((plan, index) => ({
    key: `${batchNo}-L${String(index + 1).padStart(2, '0')}`,
    observationDay: plan.observationDay,
    eventKey: plan.eventKey,
    species: plan.species,
    registrationNos: plan.registrationNos,
    canonicalRegistrationNo: plan.canonicalRegistrationNo,
    duplicateRegistrationNos: plan.duplicateRegistrationNos,
    declaredCounts: plan.declaredCounts,
    receivedCounts: plan.receivedCounts,
    conflict: plan.conflict,
    status: plan.conflict ? '待复核' : '待签收',
    adoptedCount: plan.conflict ? null : plan.receivedCounts[0] ?? 0,
    verification: null,
    reviewTasks: plan.declaredCounts.map((declared) => ({
      ...declared,
      state: '未决',
      returnedCount: null,
    })),
    habitatEntryId: null,
    signedAt: null,
    signedBy: null,
    receiptNo: null,
  }))
}

export function buildMaterials(rows: EntryRow[], lineKeys: Map<string, string>, receivedAt: string): AdoptionMaterial[] {
  const ordered = [...rows].sort((a, b) => Number(a.id) - Number(b.id))
  const seen = new Set<string>()
  return ordered.map((row) => {
    const { observationDay, eventKey, groupKey } = dayEventOf(row)
    const role: MaterialRole = seen.has(groupKey) ? '重复补报' : '原件'
    seen.add(groupKey)
    return {
      entryId: Number(row.id),
      registrationNo: registrationNoOf(row),
      observationDay,
      eventKey,
      species: String(row['物种名称'] ?? ''),
      declaredCount: declaredCountOf(row),
      role,
      claimed: false,
      lineKey: lineKeys.get(groupKey) ?? '',
      receivedAt,
    }
  })
}
