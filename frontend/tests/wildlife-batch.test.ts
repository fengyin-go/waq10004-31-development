import { describe, it, expect, beforeEach } from 'vitest'

import { createEntry, listEntries, runAction } from '@/api/local-service'
import {
  adoptedTotals,
  createAdoptionBatch,
  dispatchReview,
  listSelectableEntries,
  returnReview,
  signBatch,
  viewBatch,
  viewReceipt,
  linkedAdoptions,
} from '@/api/wildlife-batch-service'
import { resetBatches } from '@/data/batch-store'
import { resetRows, saveRows } from '@/data/local-store'
import { MODULES } from '@/data/modules'

const DAY_A = '2026-10-03'
const DAY_B = '2026-10-04'

function seedWildlife(rows: { species: string; count: number; day: string; event: string; no: string }[]): number[] {
  resetRows('wildlife')
  saveRows('wildlife', [])
  for (const row of rows) {
    const result = createEntry('wildlife', {
      物种名称: row.species,
      个体数量: String(row.count),
      活动类型: '红外相机',
      观察日: row.day,
      实际事件: row.event,
      登记编号: row.no,
    })
    expect(result.ok).toBe(true)
  }
  return listEntries('wildlife').items.map((row) => Number(row.id))
}

function idsByNo(): Map<string, number> {
  return new Map(
    listEntries('wildlife').items.map((row) => [String(row['登记编号']), Number(row.id)]),
  )
}

function habitatRows() {
  return listEntries('habitat').items
}

describe('动物观测批量核对与栖息地批量采用单', () => {
  beforeEach(() => {
    MODULES.forEach((m) => resetRows(m.key))
    resetBatches()
  })

  it('同一现场事件重复上传只记一次，另一日独立记录照常采用', () => {
    seedWildlife([
      { species: '赤麂', count: 3, day: DAY_A, event: 'EVT-A1', no: 'W-A-1' },
      { species: '赤麂', count: 3, day: DAY_A, event: 'EVT-A1', no: 'W-A-1-RETRY' },
      { species: '赤麂', count: 3, day: DAY_B, event: 'EVT-B1', no: 'W-B-1' },
    ])
    const ids = idsByNo()
    const created = createAdoptionBatch({
      entryIds: [ids.get('W-A-1')!, ids.get('W-A-1-RETRY')!, ids.get('W-B-1')!],
    })
    expect(created.ok).toBe(true)
    const batch = created.batch!
    expect(batch.lines).toHaveLength(2)
    expect(batch.stats.duplicateMaterialCount).toBe(1)
    const dayA = batch.days.find((day) => day.observationDay === DAY_A)!
    const dayB = batch.days.find((day) => day.observationDay === DAY_B)!
    expect(dayA.lines[0].registrationNos).toEqual(['W-A-1', 'W-A-1-RETRY'])
    expect(dayB.lines[0].registrationNos).toEqual(['W-B-1'])

    const signA = signBatch(batch.batchNo, { mode: 'day', observationDay: DAY_A })
    const signB = signBatch(batch.batchNo, { mode: 'day', observationDay: DAY_B })
    expect(signA.ok).toBe(true)
    expect(signB.ok).toBe(true)
    expect(adoptedTotals()).toBe(6)
  })

  it('跨页勾选只把勾选行写进批次，未勾选的另一天保持原状态', () => {
    seedWildlife([
      { species: '白鹇', count: 2, day: DAY_A, event: 'EVT-A1', no: 'W-A-1' },
      { species: '白鹇', count: 4, day: DAY_B, event: 'EVT-B1', no: 'W-B-1' },
    ])
    const page = listSelectableEntries({}, 1, 1)
    expect(page.items).toHaveLength(1)
    expect(page.items[0].registrationNo).toBe('W-A-1')
    const batch = createAdoptionBatch({ entryIds: [page.items[0].id] }).batch!
    expect(batch.lines).toHaveLength(1)
    expect(batch.lines[0].observationDay).toBe(DAY_A)
    const untouched = listEntries('wildlife').items.find((row) => row['登记编号'] === 'W-B-1')!
    expect(untouched.status).toBe('草稿')
  })

  it('已确认的观察记录仍可单独逐条办理，批量确认后栖息地出现采用行', () => {
    seedWildlife([
      { species: '野猪', count: 5, day: DAY_A, event: 'EVT-A1', no: 'W-A-1' },
      { species: '野猪', count: 5, day: DAY_A, event: 'EVT-A2', no: 'W-A-2' },
      { species: '野猪', count: 5, day: DAY_B, event: 'EVT-B1', no: 'W-B-1' },
    ])
    const ids = idsByNo()
    const before = habitatRows().length
    expect(runAction('wildlife', ids.get('W-A-1')!, '确认记录').ok).toBe(true)
    expect(runAction('wildlife', ids.get('W-A-2')!, '确认记录').ok).toBe(true)
    expect(habitatRows()).toHaveLength(before)

    const created = createAdoptionBatch({ entryIds: [ids.get('W-A-1')!, ids.get('W-A-2')!] })
    expect(created.ok).toBe(true)
    expect(habitatRows()).toHaveLength(before + 2)
    expect(habitatRows().filter((row) => row['采用单号'] === created.batch!.batchNo)).toHaveLength(2)
    const third = listEntries('wildlife').items.find((row) => row['登记编号'] === 'W-B-1')!
    expect(third.status).toBe('草稿')
  })

  it('两份原件数字冲突时必须实际交办并回交，不能按收到顺序挑 6 或 9', () => {
    seedWildlife([
      { species: '鬣羚', count: 6, day: DAY_A, event: 'EVT-A1', no: 'W-A-1' },
      { species: '鬣羚', count: 9, day: DAY_A, event: 'EVT-A1', no: 'W-A-1-SUP' },
      { species: '鬣羚', count: 4, day: DAY_B, event: 'EVT-B1', no: 'W-B-1' },
    ])
    const ids = idsByNo()
    const batch = createAdoptionBatch({
      entryIds: [ids.get('W-A-1')!, ids.get('W-A-1-SUP')!, ids.get('W-B-1')!],
      strategy: '按日签收',
    }).batch!
    const lineA = batch.lines.find((line) => line.observationDay === DAY_A)!
    expect(lineA.conflict).toBe(true)
    expect(lineA.displayCount).toBe('未决：6 只 / 9 只')
    expect(lineA.reviewTasks.map((task) => task.count).sort((a, b) => a - b)).toEqual([6, 9])
    expect(lineA.reviewTasks.every((task) => task.state === '未决')).toBe(true)

    const early = signBatch(batch.batchNo, { mode: 'day', observationDay: DAY_A, resolutions: { [lineA.key]: 6 } })
    expect(early.ok).toBe(false)

    expect(dispatchReview(batch.batchNo, { lineKey: lineA.key, verifier: '李核验' }).ok).toBe(true)
    const afterDispatch = viewBatch(batch.batchNo).batch!.lines.find((line) => line.observationDay === DAY_A)!
    expect(afterDispatch.reviewTasks.every((task) => task.state === '已交办')).toBe(true)
    expect(signBatch(batch.batchNo, { mode: 'day', observationDay: DAY_A }).ok).toBe(false)

    // 只回交一份还不能签。
    const afterDispatchTasks = afterDispatch.reviewTasks
    const first = afterDispatchTasks[0]
    expect(returnReview(batch.batchNo, { lineKey: lineA.key, entryId: first.entryId, count: 6 }).ok).toBe(true)
    expect(signBatch(batch.batchNo, { mode: 'day', observationDay: DAY_A }).ok).toBe(false)
    const second = afterDispatchTasks[1]
    expect(returnReview(batch.batchNo, { lineKey: lineA.key, entryId: second.entryId, count: 9 }).ok).toBe(true)
    // 两份数字仍不一致，必须指定核定数。
    expect(signBatch(batch.batchNo, { mode: 'day', observationDay: DAY_A }).ok).toBe(false)
    const signed = signBatch(batch.batchNo, {
      mode: 'day',
      observationDay: DAY_A,
      resolutions: { [lineA.key]: 9 },
    })
    expect(signed.ok).toBe(true)
    const adopted = habitatRows().find((row) => row['采用单号'] === batch.batchNo && row['观察日'] === DAY_A)!
    expect(adopted['采用数量']).toBe(9)
    expect(adopted['关联登记编号']).toContain('W-A-1')
  })

  it('先接 B 日：接班人凭回执采用 4 只，A 日核验人只能领未决数字', () => {
    seedWildlife([
      { species: '毛冠鹿', count: 6, day: DAY_A, event: 'EVT-A1', no: 'W-A-1' },
      { species: '毛冠鹿', count: 9, day: DAY_A, event: 'EVT-A1', no: 'W-A-1-SUP' },
      { species: '毛冠鹿', count: 4, day: DAY_B, event: 'EVT-B1', no: 'W-B-1' },
    ])
    const ids = idsByNo()
    const batch = createAdoptionBatch({
      entryIds: [ids.get('W-A-1')!, ids.get('W-A-1-SUP')!, ids.get('W-B-1')!],
      strategy: '按日签收',
    }).batch!
    const lineA = batch.lines.find((line) => line.observationDay === DAY_A)!
    expect(dispatchReview(batch.batchNo, { lineKey: lineA.key, verifier: '李核验' }).ok).toBe(true)
    // 核验人此时只能领到未决数字，两份原件都还挂着。
    expect(viewBatch(batch.batchNo).batch!.lines.find((line) => line.observationDay === DAY_A)!.displayCount).toBe(
      '未决：6 只 / 9 只',
    )
    const signB = signBatch(batch.batchNo, { mode: 'day', observationDay: DAY_B })
    expect(signB.ok).toBe(true)
    expect(adoptedTotals(DAY_B)).toBe(4)
    // 签 B 日没有把 A 日的未决数字带进去。
    expect(habitatRows().filter((row) => row['采用单号'] === batch.batchNo && row['观察日'] === DAY_A)).toHaveLength(1)
    expect(habitatRows().find((row) => row['采用单号'] === batch.batchNo && row['观察日'] === DAY_A)!['status']).toBe(
      '待确认',
    )
  })

  it('保留整批待复核时不能把 B 日先计入，核验回交后可一次签', () => {
    seedWildlife([
      { species: '中华鬣羚', count: 6, day: DAY_A, event: 'EVT-A1', no: 'W-A-1' },
      { species: '中华鬣羚', count: 9, day: DAY_A, event: 'EVT-A1', no: 'W-A-1-SUP' },
      { species: '中华鬣羚', count: 4, day: DAY_B, event: 'EVT-B1', no: 'W-B-1' },
    ])
    const ids = idsByNo()
    const batch = createAdoptionBatch({
      entryIds: [ids.get('W-A-1')!, ids.get('W-A-1-SUP')!, ids.get('W-B-1')!],
      strategy: '整批签收',
    }).batch!
    const refreshed = () => viewBatch(batch.batchNo).batch!
    const lineA = refreshed().lines.find((line) => line.observationDay === DAY_A)!
    expect(signBatch(batch.batchNo, { mode: 'day', observationDay: DAY_B }).ok).toBe(false)
    expect(signBatch(batch.batchNo, { mode: 'whole' }).ok).toBe(false)
    expect(dispatchReview(batch.batchNo, { lineKey: lineA.key, verifier: '王核验' }).ok).toBe(true)
    for (const task of refreshed().lines.find((line) => line.observationDay === DAY_A)!.reviewTasks) {
      expect(returnReview(batch.batchNo, { registrationNo: task.registrationNo, count: 6 }).ok).toBe(true)
    }
    const signed = signBatch(batch.batchNo, { mode: 'whole' })
    expect(signed.ok).toBe(true)
    expect(adoptedTotals()).toBe(10)
  })

  it('重复补报未领取的相同材料不能拿去做新一期评估签收', () => {
    seedWildlife([
      { species: '小麂', count: 3, day: DAY_A, event: 'EVT-A1', no: 'W-A-1' },
      { species: '小麂', count: 3, day: DAY_A, event: 'EVT-A1', no: 'W-A-1-RETRY' },
    ])
    const ids = idsByNo()
    const first = createAdoptionBatch({ entryIds: [ids.get('W-A-1')!, ids.get('W-A-1-RETRY')!] })
    expect(first.ok).toBe(true)
    const again = createAdoptionBatch({ entryIds: [ids.get('W-A-1-RETRY')!] })
    expect(again.ok).toBe(false)
    expect(again.message).toContain('尚未领取')
    const selectable = listSelectableEntries().items
    for (const no of ['W-A-1', 'W-A-1-RETRY']) {
      const item = selectable.find((entry) => entry.registrationNo === no)!
      expect(item.canSelect).toBe(false)
    }
  })

  it('锚点：已签收批号仍可按单号查观察日、实收材料与回执', () => {
    seedWildlife([
      { species: '豹猫', count: 2, day: DAY_A, event: 'EVT-A1', no: 'W-A-1' },
      { species: '豹猫', count: 3, day: DAY_B, event: 'EVT-B1', no: 'W-B-1' },
    ])
    const ids = idsByNo()
    const batch = createAdoptionBatch({ entryIds: [ids.get('W-A-1')!, ids.get('W-B-1')!] }).batch!
    expect(signBatch(batch.batchNo, { mode: 'whole' }).ok).toBe(true)
    const reopened = viewBatch(batch.batchNo)
    expect(reopened.ok).toBe(true)
    expect(reopened.batch!.days.map((day) => day.observationDay).sort()).toEqual([DAY_A, DAY_B])
    expect(reopened.batch!.materials.map((material) => material.registrationNo).sort()).toEqual([
      'W-A-1',
      'W-B-1',
    ])
    expect(reopened.batch!.receipts).toHaveLength(1)
    expect(reopened.batch!.receipts[0].totalCount).toBe(5)
  })

  it('另一天与重复上报彼此独立，不能用相同物种覆盖已办数据', () => {
    seedWildlife([
      { species: '果子狸', count: 2, day: DAY_A, event: 'EVT-A1', no: 'W-A-1' },
      { species: '果子狸', count: 7, day: DAY_B, event: 'EVT-B1', no: 'W-B-1' },
    ])
    const ids = idsByNo()
    const batch = createAdoptionBatch({ entryIds: [ids.get('W-A-1')!, ids.get('W-B-1')!] }).batch!
    expect(signBatch(batch.batchNo, { mode: 'whole' }).ok).toBe(true)
    const rows = habitatRows().filter((row) => row['采用单号'] === batch.batchNo)
    expect(rows).toHaveLength(2)
    expect(rows.map((row) => row['采用数量']).sort()).toEqual([2, 7])
  })
})

describe('补充场景：按原号重开与回执', () => {
  beforeEach(() => {
    MODULES.forEach((m) => resetRows(m.key))
    resetBatches()
  })

  it('分日签收后另一页再提交补报，原批次不新增采用行，按原号重开仍只有一份', () => {
    seedWildlife([
      { species: '水鹿', count: 8, day: DAY_A, event: 'EVT-A1', no: 'W-A-1' },
      { species: '水鹿', count: 5, day: DAY_B, event: 'EVT-B1', no: 'W-B-1' },
    ])
    const ids = idsByNo()
    const batch = createAdoptionBatch({ entryIds: [ids.get('W-A-1')!] }).batch!
    expect(signBatch(batch.batchNo, { mode: 'whole' }).ok).toBe(true)
    // 分日签收完成后，另一页把同一次事件的补报再传一遍。
    const supplement = createEntry('wildlife', {
      物种名称: '水鹿',
      个体数量: '8',
      活动类型: '红外相机',
      观察日: DAY_A,
      实际事件: 'EVT-A1',
      登记编号: 'W-A-1-LATE',
    })
    expect(supplement.ok).toBe(true)
    const lateId = idsByNo().get('W-A-1-LATE')!
    const retry = createAdoptionBatch({ entryIds: [lateId] })
    expect(retry.ok).toBe(false)
    const reopened = viewBatch(batch.batchNo).batch!
    expect(reopened.lines).toHaveLength(1)
    expect(reopened.stats.receivedMaterialCount).toBe(2)
    expect(reopened.materials.find((m) => m.registrationNo === 'W-A-1-LATE')!.role).toBe('重复补报')
    expect(reopened.receipts).toHaveLength(1)
    // B 日独立记录没有跟着写进这张单。
    expect(reopened.lines.map((line) => line.observationDay)).toEqual([DAY_A])
    expect(listEntries('wildlife').items.find((row) => row['登记编号'] === 'W-B-1')!.status).toBe('草稿')
  })

  it('凭回执号能取到当次采用的明细', () => {
    seedWildlife([
      { species: '斑羚', count: 4, day: DAY_B, event: 'EVT-B1', no: 'W-B-1' },
    ])
    const ids = idsByNo()
    const batch = createAdoptionBatch({ entryIds: [ids.get('W-B-1')!] }).batch!
    expect(signBatch(batch.batchNo, { mode: 'whole' }).ok).toBe(true)
    const receiptNo = viewBatch(batch.batchNo).batch!.receipts[0].receiptNo
    const receipt = viewReceipt(receiptNo)
    expect(receipt.ok).toBe(true)
    expect(receipt.receipt!.totalCount).toBe(4)
    expect(linkedAdoptions('W-B-1')[0].batchNo).toBe(batch.batchNo)
  })
})
