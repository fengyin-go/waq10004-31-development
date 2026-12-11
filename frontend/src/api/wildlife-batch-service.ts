import { listRows, saveRows } from '@/data/local-store'
import { loadBatches, saveBatches } from '@/data/batch-store'
import type { ActionResult, EntryRow } from '@/data/types'
import {
  batchView,
  buildBatchLines,
  buildMaterials,
  dayEventOf,
  declaredCountOf,
  lineStatusOf,
  planAdoption,
  registrationNoOf,
} from '@/domain/wildlife-batch'
import type {
  AdoptionBatch,
  AdoptionBatchView,
  AdoptionLine,
  AdoptionMaterial,
  AdoptionReceipt,
  SelectableEntry,
} from '@/domain/wildlife-batch'

const WILDLIFE = 'wildlife'
const HABITAT = 'habitat'

function nowStamp(): string {
  return new Date().toISOString()
}

function dayStamp(): string {
  return nowStamp().slice(0, 10).replace(/-/g, '')
}

function fail(message: string): ActionResult {
  return { ok: false, message }
}

function findBatch(batches: AdoptionBatch[], batchNo: string): AdoptionBatch | undefined {
  return batches.find((batch) => batch.batchNo === batchNo.trim())
}

export type LineRef = {
  lineKey?: string
  registrationNo?: string
  observationDay?: string
  entryId?: number
}

/** 行定位支持行键、原登记号、观察日或记录号，台账按原批号即可回交数字。 */
function resolveLine(batch: AdoptionBatch, ref: LineRef | string): AdoptionLine | undefined {
  if (typeof ref === 'string') return batch.lines.find((line) => line.key === ref)
  if (ref.lineKey) {
    const byKey = batch.lines.find((line) => line.key === ref.lineKey)
    if (byKey) return byKey
  }
  if (ref.entryId !== undefined) {
    const byEntry = batch.lines.find((line) =>
      line.declaredCounts.some((item) => item.entryId === Number(ref.entryId)),
    )
    if (byEntry) return byEntry
  }
  const no = ref.registrationNo?.trim()
  if (no) {
    const byNo = batch.lines.find(
      (line) => line.canonicalRegistrationNo === no || line.registrationNos.includes(no),
    )
    if (byNo) return byNo
  }
  const day = ref.observationDay?.trim()
  if (day) {
    const byDay = batch.lines.filter((line) => line.observationDay === day)
    if (byDay.length === 1) return byDay[0]
  }
  // 凭原批号回交时没有其他线索：先落到唯一一行有已交办原件的行，其次落到唯一未办结行。
  if (!ref.lineKey && !ref.entryId && !no && !day) {
    const dispatched = batch.lines.filter((line) =>
      line.reviewTasks.some((task) => task.state === '已交办'),
    )
    if (dispatched.length === 1) return dispatched[0]
    const open = batch.lines.filter((line) => line.status !== '已签收')
    if (open.length === 1) return open[0]
  }
  return undefined
}

function lineReady(line: AdoptionLine): boolean {
  if (line.status === '已签收') return false
  if (!line.conflict) return true
  return line.reviewTasks.every((task) => task.state === '已回交')
}

/** 冲突行的数字全部回交后，行状态从「待复核」推进到「待签收」。 */
function syncLineStatus(line: AdoptionLine): void {
  if (line.status === '已签收') return
  line.status = lineReady(line) ? '待签收' : '待复核'
}

function resolveCount(
  line: AdoptionLine,
  resolutions: Record<string, number> | undefined,
): number | null {
  if (!line.conflict) return line.receivedCounts[0] ?? 0
  if (!lineReady(line)) return null
  if (resolutions) {
    const keys = [line.key, line.canonicalRegistrationNo, ...line.registrationNos, line.observationDay]
    for (const key of keys) {
      const value = Number(resolutions[key])
      if (Number.isFinite(value) && resolutions[key] !== undefined) return value
    }
  }
  // 两份原件回交的数字一致时可直接采用；不一致必须由核定人明确指定。
  const returned = [...new Set(line.reviewTasks.map((task) => Number(task.returnedCount)))]
  if (returned.length === 1 && Number.isFinite(returned[0])) return returned[0]
  return null
}

function allBatchLines(batches: AdoptionBatch[]): { batch: AdoptionBatch; line: AdoptionLine }[] {
  return batches.flatMap((batch) => batch.lines.map((line) => ({ batch, line })))
}

/** 已办结批量采用（已签收行）的累计采用量，可按观察日过滤。 */
export function adoptedTotals(observationDay?: string): number {
  return allBatchLines(loadBatches())
    .filter(({ line }) => line.status === '已签收')
    .filter(({ line }) => !observationDay || line.observationDay === observationDay)
    .reduce((sum, { line }) => sum + (line.adoptedCount ?? 0), 0)
}

/** 动物观测的状态计数（全量，不受分页影响）。 */
export function wildlifeStatusCounts(): { total: number; byStatus: Record<string, number> } {
  const rows = listRows(WILDLIFE)
  const byStatus: Record<string, number> = {}
  for (const row of rows) {
    const status = String(row.status ?? '')
    byStatus[status] = (byStatus[status] ?? 0) + 1
  }
  return { total: rows.length, byStatus }
}

/** 动物观测按观察日的已采用统计，用于列表侧栏展示。 */
export function adoptionStatsByDay(): Record<string, number> {
  const stats: Record<string, number> = {}
  for (const { line } of allBatchLines(loadBatches())) {
    if (line.status !== '已签收') continue
    stats[line.observationDay] = (stats[line.observationDay] ?? 0) + (line.adoptedCount ?? 0)
  }
  return stats
}

export function listBatches(): AdoptionBatchView[] {
  return loadBatches()
    .slice()
    .sort((a, b) => b.id - a.id)
    .map((batch) => batchView(batch))
}

export function viewBatch(batchNo: string): ActionResult & { batch?: AdoptionBatchView } {
  const batch = findBatch(loadBatches(), batchNo)
  if (!batch) return fail(`没有找到单号为「${batchNo}」的批量采用单`)
  return {
    ok: true,
    message: `${batch.batchNo} 共 ${batch.lines.length} 行，实收材料 ${batch.materials.length} 份`,
    batch: batchView(batch),
  }
}

/** 凭回执号取当次正式采用的明细（接班人不必打开整张采用单）。 */
export function viewReceipt(receiptNo: string): ActionResult & { receipt?: AdoptionReceipt; batchNo?: string } {
  for (const batch of loadBatches()) {
    const receipt = batch.receipts.find((item) => item.receiptNo === receiptNo.trim())
    if (receipt) {
      return {
        ok: true,
        message: `${receipt.receiptNo}：${receipt.items.length} 行，共 ${receipt.totalCount} 只（${receipt.signedBy}）`,
        receipt,
        batchNo: batch.batchNo,
      }
    }
  }
  return fail(`没有找到回执号为「${receiptNo}」的采用回执`)
}

/** 观察事件与后续评估采用结果的关联：按原登记号回查落到哪张采用单、哪个评估行。 */
export function linkedAdoptions(registrationNo: string): { batchNo: string; lineKey: string; habitatEntryId: number | null }[] {
  const no = registrationNo.trim()
  if (!no) return []
  const links: { batchNo: string; lineKey: string; habitatEntryId: number | null }[] = []
  for (const batch of loadBatches()) {
    for (const line of batch.lines) {
      if (line.canonicalRegistrationNo === no || line.registrationNos.includes(no)) {
        links.push({ batchNo: batch.batchNo, lineKey: line.key, habitatEntryId: line.habitatEntryId })
      }
    }
  }
  return links
}

export type CreateBatchOptions = {
  entryIds?: number[]
  rows?: EntryRow[]
  strategy?: '按日签收' | '整批签收'
  createdBy?: string
}

/** 动物观测多选列表：每行带原始登记编号与观察日，已进批次的材料不能再次勾选。 */
export function listSelectableEntries(
  filters: Record<string, string> = {},
  page = 1,
  size = 100,
): { items: SelectableEntry[]; total: number; page: number; size: number } {
  const entries: SelectableEntry[] = listRows(WILDLIFE)
    .map((row) => {
      const { observationDay, eventKey } = dayEventOf(row)
      return {
        ...row,
        registrationNo: registrationNoOf(row),
        observationDay,
        eventKey,
        declaredCount: declaredCountOf(row),
        inBatch: false,
        canSelect: true,
        reason: '',
      }
    })
    .sort((a, b) => Number(a.id) - Number(b.id))
  const claimed = new Map<number, string>()
  for (const batch of loadBatches()) {
    for (const material of batch.materials) {
      const line = batch.lines.find((item) => item.key === material.lineKey)
      if (line?.status === '已签收') {
        claimed.set(material.entryId, `已在批次 ${batch.batchNo} 领取`)
      } else {
        claimed.set(material.entryId, `在批次 ${batch.batchNo} 尚未领取，不能用于新一期评估`)
      }
    }
  }
  for (const item of entries) {
    const reason = claimed.get(Number(item.id))
    if (reason) {
      item.inBatch = true
      item.canSelect = false
      item.reason = reason
    }
  }
  const pairs = Object.entries(filters).filter(([, value]) => value.trim() !== '')
  const matched = entries.filter((item) =>
    pairs.every(([field, value]) => String(item[field] ?? '').includes(value.trim())),
  )
  const start = Math.max(0, (page - 1) * size)
  return { items: matched.slice(start, start + size), total: matched.length, page, size }
}

/** 批量确认时给栖息地评估发出采用行（待确认），签收时在原地办结。 */
function createHabitatAdoptionRow(batch: AdoptionBatch, line: AdoptionLine): number {
  const rows = listRows(HABITAT)
  const id = Math.max(0, ...rows.map((row) => Number(row.id) || 0)) + 1
  const registrationNo = `HABI-ADOPT-${batch.batchNo}-${line.key.split('-').pop() ?? line.key}`
  const declared: Record<string, unknown> = {
    id,
    评估区域: `动物观测 ${line.observationDay} ${line.eventKey}`,
    栖息地类型: line.species || '未注明物种',
    质量等级: line.conflict ? '待复核' : '待签收',
    登记编号: registrationNo,
    负责人: batch.createdBy,
    生效版本: batch.batchNo,
    附注: `观察日 ${line.observationDay}；原登记号 ${line.registrationNos.join('、')}`,
    status: '待确认',
    pending: true,
    abnormal: false,
    采用单号: batch.batchNo,
    采用行: line.key,
    采用数量: line.conflict ? '' : line.receivedCounts[0] ?? 0,
    观察日: line.observationDay,
    实际事件: line.eventKey,
    关联登记编号: line.registrationNos.join('、'),
  }
  saveRows(HABITAT, [...rows, declared as EntryRow])
  return id
}

function fillHabitatAdoptionRow(
  batch: AdoptionBatch,
  line: AdoptionLine,
  count: number,
  signedBy: string,
): void {
  const rows = listRows(HABITAT)
  const index = rows.findIndex((row) => Number(row.id) === Number(line.habitatEntryId))
  if (index < 0) {
    // 采用行被清掉时补建一条，但不覆盖任何其他评估数据。
    const id = createHabitatAdoptionRow(batch, line)
    line.habitatEntryId = id
    fillHabitatAdoptionRow(batch, line, count, signedBy)
    return
  }
  const row = rows[index]
  const next = [...rows]
  next[index] = {
    ...row,
    status: '已确认',
    pending: false,
    质量等级: '批量采用',
    负责人: signedBy,
    采用单号: batch.batchNo,
    采用行: line.key,
    采用数量: count,
    观察日: line.observationDay,
    实际事件: line.eventKey,
    关联登记编号: line.registrationNos.join('、'),
    附注: `${row['附注'] ?? ''}；已签收 ${count} 只`.replace(/^；/, ''),
  }
  saveRows(HABITAT, next)
  // 保留同一观察事件与后续评估采用结果的关联，回查动物观测时能直接找到评估行。
  const wildlifeRows = listRows(WILDLIFE)
  saveRows(
    WILDLIFE,
    wildlifeRows.map((item) =>
      line.declaredCounts.some((declared) => declared.entryId === Number(item.id))
        ? {
            ...item,
            采用单号: batch.batchNo,
            采用数量: count,
            采用状态: '已采用',
            评估登记号: String(next[index]['登记编号'] ?? ''),
          }
        : item,
    ),
  )
}

/**
 * 从勾选的动物观测记录生成批量采用单。
 * 只使用传入的行：未勾选的其他观察日记录不会被卷进批次；
 * 同一现场事件的重复上传只算一行；未勾选的行也保持原状态。
 */
export function createAdoptionBatch(options: CreateBatchOptions): ActionResult & { batch?: AdoptionBatchView } {
  const createdBy = (options.createdBy ?? '').trim() || '现场组'
  const rows = options.rows ?? []
  let picked: EntryRow[]
  if (rows.length) {
    picked = rows
  } else {
    const ids = new Set((options.entryIds ?? []).map(Number))
    picked = listRows(WILDLIFE).filter((row) => ids.has(Number(row.id)))
  }
  const unique = new Map<number, EntryRow>()
  for (const row of picked) unique.set(Number(row.id), row)
  const selected = [...unique.values()]
  if (!selected.length) return fail('请先勾选要批量核对的动物观测记录')

  const existing = loadBatches()
  const pendingDuplicates: { batch: AdoptionBatch; duplicate: AdoptionMaterial }[] = []
  // 同一份材料已经进过批次就不能重复拿来签新一期评估。
  for (const row of selected) {
    const { observationDay, eventKey } = dayEventOf(row)
    const id = Number(row.id)
    const label = registrationNoOf(row)
    for (const batch of existing) {
      const material = batch.materials.find((item) => item.entryId === id)
      if (material) {
        const line = batch.lines.find((item) => item.key === material.lineKey)
        if (line?.status === '已签收') {
          // 已签收的原批次可以按单号回查，但材料不能再次拿去签新一期评估。
          return fail(`登记 ${label} 已随批次 ${batch.batchNo} 签收，不能重复用于新一期评估`)
        }
        // 同一现场事件已收进批次：未领取的原件/重复补报都不能另开新一期。
        return fail(`登记 ${label} 在批次 ${batch.batchNo} 尚未领取，不能用于新一期评估签收`)
      }
      // 另一页重复提交的同日同事件补报，即使换了登记号也按重复材料处理：
      // 记进原批次作为未领取的重复补报，但绝不能另开新一期评估采用单。
      const sameEvent = batch.materials.find(
        (item) => item.observationDay === observationDay && item.eventKey === eventKey,
      )
      if (sameEvent) {
        const duplicate: AdoptionMaterial = {
          entryId: id,
          registrationNo: label,
          observationDay,
          eventKey,
          species: String(row['物种名称'] ?? ''),
          declaredCount: declaredCountOf(row),
          role: '重复补报',
          claimed: false,
          lineKey: sameEvent.lineKey,
          receivedAt: nowStamp(),
        }
        pendingDuplicates.push({ batch, duplicate })
        continue
      }
    }
  }
  if (pendingDuplicates.length) {
    for (const { batch, duplicate } of pendingDuplicates) batch.materials.push(duplicate)
    saveBatches(existing)
    const sample = pendingDuplicates[0]
    return fail(
      `登记 ${sample.duplicate.registrationNo} 与批次 ${sample.batch.batchNo} 中的同一次现场事件重复，` +
        `已记为未领取的重复补报，不能另开采用单或用于新一期评估签收`,
    )
  }

  // 只拿还没用过的材料建单；新一批里同事件的补报由 buildMaterials 标成重复补报。
  const plan = planAdoption(selected)
  const conflicts = plan.filter((line) => line.conflict)
  const strategy = options.strategy ?? (conflicts.length ? '按日签收' : '整批签收')
  const seq = existing.filter((batch) => String(batch.batchNo).startsWith(`WLB-${dayStamp()}-`)).length + 1
  const batchNo = `WLB-${dayStamp()}-${String(seq).padStart(3, '0')}`
  const id = Math.max(0, ...existing.map((batch) => Number(batch.id) || 0)) + 1

  const lines = buildBatchLines(batchNo, selected)
  const lineKeys = new Map<string, string>()
  for (const line of lines) {
    lineKeys.set(`${line.observationDay}\u0000${line.eventKey}`, line.key)
  }
  const batch: AdoptionBatch = {
    id,
    batchNo,
    createdAt: nowStamp(),
    createdBy,
    status: lineStatusOf(lines),
    lines,
    materials: buildMaterials(selected, lineKeys, nowStamp()),
    receipts: [],
    strategy,
  }
  // 批量确认后立刻把采用行发给栖息地评估，仍未签收的状态是「待确认」。
  for (const line of lines) {
    line.habitatEntryId = createHabitatAdoptionRow(batch, line)
  }
  // 勾选的行才算批量确认，未勾选的记录保持原状态。
  const wildlifeRows = listRows(WILDLIFE)
  const selectedIds = new Set(selected.map((row) => Number(row.id)))
  saveRows(
    WILDLIFE,
    wildlifeRows.map((row) =>
      selectedIds.has(Number(row.id))
        ? { ...row, status: '已确认', pending: false, 采用单号: batchNo }
        : row,
    ),
  )
  saveBatches([...existing, batch])
  return {
    ok: true,
    message: `${batchNo} 已生成：${lines.length} 行${conflicts.length ? `，其中 ${conflicts.length} 行待数字复核` : ''}`,
    batch: batchView(batch),
  }
}

export type DispatchReviewOptions = LineRef & {
  verifier: string
}

/** 把一行里未决的原件数字全部交办复核，不能只挑其中一份。 */
export function dispatchReview(batchNo: string, options: DispatchReviewOptions): ActionResult {
  const batches = loadBatches()
  const batch = findBatch(batches, batchNo)
  if (!batch) return fail(`没有找到单号为「${batchNo}」的批量采用单`)
  const line = resolveLine(batch, options)
  if (!line) return fail(`批量采用单 ${batch.batchNo} 中没有对应的采用行`)
  if (!line.conflict) return fail(`观察日 ${line.observationDay} 的数字没有冲突，无需复核`)
  if (line.status === '已签收') return fail(`观察日 ${line.observationDay} 已签收，不能再交办复核`)
  const verifier = options.verifier.trim()
  if (!verifier) return fail('请填写数字复核人')
  const open = line.reviewTasks.filter((task) => task.state !== '已回交')
  if (!open.length) return fail(`观察日 ${line.observationDay} 的原件数字都已回交`)
  if (open.some((task) => task.state === '已交办')) {
    return fail(`观察日 ${line.observationDay} 已有原件数字交办，等待回交`)
  }
  for (const task of open) {
    task.state = '已交办'
    task.assignedTo = verifier
  }
  syncLineStatus(line)
  batch.status = lineStatusOf(batch.lines)
  saveBatches(batches)
  return {
    ok: true,
    message: `已把观察日 ${line.observationDay} 的 ${open.length} 份原件交办给 ${verifier}`,
  }
}

export type ReturnReviewOptions = LineRef & {
  count: number
  verifier?: string
  note?: string
}

/**
 * 核验人凭原批号回交数字。
 * 指定 entryId/registrationNo 时只回交那一份原件；未指定时把本次核定的数字
 * 回交到该行所有已交办原件上。两份原件都回交后这一行才具备签收条件。
 */
export function returnReview(batchNo: string, options: ReturnReviewOptions): ActionResult {
  const batches = loadBatches()
  const batch = findBatch(batches, batchNo)
  if (!batch) return fail(`没有找到单号为「${batchNo}」的批量采用单`)
  const line = resolveLine(batch, options)
  if (!line) return fail(`批量采用单 ${batch.batchNo} 中没有对应的采用行`)
  if (line.status === '已签收') return fail(`观察日 ${line.observationDay} 已签收，不能再回交数字`)
  const count = Number(options.count)
  if (!Number.isFinite(count) || count < 0) return fail('回交的个体数量必须是非负数字')
  const dispatched = line.reviewTasks.filter((task) => task.state === '已交办')
  if (!dispatched.length) {
    return fail(`观察日 ${line.observationDay} 没有已交办的原件数字，请先实际交办数字复核`)
  }
  let targets = dispatched
  if (options.entryId !== undefined) {
    targets = dispatched.filter((task) => task.entryId === Number(options.entryId))
  } else if (options.registrationNo) {
    targets = dispatched.filter((task) => task.registrationNo === options.registrationNo?.trim())
  }
  if (!targets.length) {
    return fail(`观察日 ${line.observationDay} 里没有这份原件的交办记录`)
  }
  for (const task of targets) {
    task.state = '已回交'
    task.returnedCount = count
    if (options.note?.trim()) task.note = options.note.trim()
    if (options.verifier?.trim()) task.assignedTo = options.verifier.trim()
  }
  syncLineStatus(line)
  batch.status = lineStatusOf(batch.lines)
  saveBatches(batches)
  return {
    ok: true,
    message: `观察日 ${line.observationDay} 回交 ${count} 只（${targets
      .map((task) => task.registrationNo)
      .join('、')}）${lineReady(line) ? '，可以签收' : '，仍有原件待回交'}`,
  }
}

export type SignBatchOptions = {
  mode: 'day' | 'whole'
  observationDay?: string
  signedBy?: string
  resolutions?: Record<string, number>
}

/**
 * 签收批量采用单：
 * - mode=day 只签选定观察日已经备妥的行，重复补报与另一天互不影响；
 * - mode=whole 必须整批都备妥，避免把还压着复核的行漏掉；
 * - 冲突行必须已经实际交办并回交两份原件数字，否则不予签收。
 */
export function signBatch(batchNo: string, options: SignBatchOptions): ActionResult {
  const batches = loadBatches()
  const batch = findBatch(batches, batchNo)
  if (!batch) return fail(`没有找到单号为「${batchNo}」的批量采用单`)
  const signedBy = (options.signedBy ?? '').trim() || '栖息地评估组'
  const targetDay = (options.observationDay ?? '').trim()

  let targets: AdoptionLine[]
  if (options.mode === 'day') {
    if (!targetDay) return fail('按日签收需要指定观察日')
    // 保留整批待复核的采用单不允许把另一天先计入当前评估。
    if (batch.strategy === '整批签收' && batch.lines.some((line) => line.conflict)) {
      return fail(`批次 ${batch.batchNo} 保留整批待复核，需全部行核验后整批一次签收`)
    }
    targets = batch.lines.filter((line) => line.observationDay === targetDay)
    if (!targets.length) return fail(`批量采用单 ${batch.batchNo} 中没有观察日 ${targetDay}`)
  } else {
    targets = batch.lines
  }
  const unsigned = targets.filter((line) => line.status !== '已签收')
  if (!unsigned.length) return fail('选定范围内没有待签收的行')
  if (options.mode === 'whole' && unsigned.some((line) => line.status === '待复核')) {
    return fail('整批签收要求所有行都已完成数字复核；也可以改为按日签收')
  }

  for (const line of unsigned) {
    if (line.conflict) {
      const dispatched = line.reviewTasks.every(
        (task) => task.state === '已交办' || task.state === '已回交',
      )
      if (!dispatched) {
        return fail(
          `观察日 ${line.observationDay} 的 ${line.reviewTasks.length} 份原件数字还没全部交办复核，不能按收到顺序直接采用`,
        )
      }
      if (line.reviewTasks.some((task) => task.state !== '已回交')) {
        return fail(`观察日 ${line.observationDay} 还有原件数字没有回交，暂不能签收`)
      }
    }
    if (resolveCount(line, options.resolutions) === null) {
      return fail(`观察日 ${line.observationDay} 的两份原件数字仍不一致，请指定核验后的采用数`)
    }
  }

  const items: AdoptionReceipt['items'] = []
  for (const line of unsigned) {
    const count = resolveCount(line, options.resolutions) as number
    fillHabitatAdoptionRow(batch, line, count, signedBy)
    line.status = '已签收'
    line.adoptedCount = count
    line.verification = {
      count,
      verifier: line.reviewTasks.find((task) => task.returnedCount !== null)?.assignedTo || signedBy,
      registrationNos: [...line.registrationNos],
      note: line.conflict ? '两份原件数字均已复核' : '单份材料核对采用',
      at: nowStamp(),
    }
    line.signedAt = nowStamp()
    line.signedBy = signedBy
    for (const material of batch.materials) {
      if (material.lineKey === line.key) material.claimed = true
    }
    items.push({
      lineKey: line.key,
      observationDay: line.observationDay,
      eventKey: line.eventKey,
      count,
    })
  }

  const receiptNo = `RCP-${batch.batchNo}-${String(batch.receipts.length + 1).padStart(2, '0')}`
  const receipt: AdoptionReceipt = {
    receiptNo,
    items,
    totalCount: items.reduce((sum, item) => sum + item.count, 0),
    signedBy,
    at: nowStamp(),
  }
  batch.receipts.push(receipt)
  for (const line of unsigned) line.receiptNo = receiptNo
  batch.status = lineStatusOf(batch.lines)
  saveBatches(batches)
  return {
    ok: true,
    message: `${receiptNo} 已签收：${items.length} 行，共 ${receipt.totalCount} 只（${signedBy}）`,
  }
}

/** 只核对、不签收：把同一事件的重复补报标记为已登记，保留原件角色。 */
export function reconcileDuplicates(batchNo: string): ActionResult & { duplicates?: AdoptionMaterial[] } {
  const batches = loadBatches()
  const batch = findBatch(batches, batchNo)
  if (!batch) return fail(`没有找到单号为「${batchNo}」的批量采用单`)
  const duplicates = batch.materials.filter((material) => material.role === '重复补报')
  saveBatches(batches)
  return {
    ok: true,
    message: duplicates.length
      ? `发现 ${duplicates.length} 份重复补报，采用单只计原件一次`
      : '没有发现重复补报',
    duplicates,
  }
}

/** 批次材料的可领取状态：未领取的重复补报不能拿去签新一期评估。 */
export function materialClaimState(material: AdoptionMaterial): string {
  if (material.claimed) return '已领取'
  if (material.role === '重复补报') return '重复未领取'
  return '待领取'
}

export function materialKind(row: EntryRow): { observationDay: string; eventKey: string; count: number; no: string } {
  const { observationDay, eventKey } = dayEventOf(row)
  return { observationDay, eventKey, count: declaredCountOf(row), no: registrationNoOf(row) }
}
