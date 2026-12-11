<template>
  <section class="batch-panel" data-testid="wildlife-batch-panel" :data-selected-count="selectedIds.length">
    <header class="batch-head">
      <div>
        <h3>批量核对重复登记</h3>
        <p class="batch-desc">
          勾选动物观测后按观察日与实际事件归并；同一现场事件的重复上传只记一次，未勾选的另一天不会写进批次。
        </p>
      </div>
      <div class="batch-create">
        <label class="batch-mode">
          <span>签收方式</span>
          <select v-model="strategy" data-testid="batch-strategy">
            <option value="按日签收">按日签收（可凭回执分日采用）</option>
            <option value="整批签收">整批签收（核验后一次签）</option>
          </select>
        </label>
        <button class="btn primary" data-testid="create-batch" type="button" :disabled="!selectedIds.length" @click="createBatch">
          生成批量采用单（已选 {{ selectedIds.length }} 条）
        </button>
      </div>
    </header>

    <p v-if="message" class="batch-message" :class="{ 'error-text': !messageOk }" data-testid="batch-message">
      {{ message }}
    </p>

    <p class="batch-hint" data-testid="selected-summary">
      跨页已选原始编号：{{ selectedLabels.length ? selectedLabels.join('、') : '（尚未勾选）' }}
    </p>

    <form class="batch-lookup" data-testid="batch-lookup" @submit.prevent="reopen(lookupNo)">
      <input
        v-model="lookupNo"
        data-testid="lookup-no"
        placeholder="按采用单号或回执号回查"
        aria-label="采用单号或回执号"
      />
      <button class="btn" type="submit" data-testid="lookup-submit">回查</button>
    </form>

    <div v-if="batches.length" class="batch-list">
      <article v-for="batch in batches" :key="batch.batchNo" class="batch-card" :data-testid="`batch-${batch.batchNo}`">
        <header class="batch-card-head">
          <button class="link batch-no" type="button" :data-testid="`reopen-${batch.batchNo}`" @click="reopen(batch.batchNo)">
            {{ batch.batchNo }}
          </button>
          <span class="batch-meta" :data-testid="`batch-days-${batch.batchNo}`">
            观察日 {{ batch.days.map((day) => day.observationDay).join('、') }}
          </span>
          <span class="batch-status" :data-status="batch.status">{{ batch.status }}</span>
          <span class="batch-meta">
            {{ batch.createdAt.slice(0, 10) }} · {{ batch.createdBy }} · {{ batch.strategy }}
          </span>
          <span v-if="batch.receipts.length" class="batch-meta" :data-testid="`batch-receipts-${batch.batchNo}`">
            回执 {{ batch.receipts.map((receipt) => receipt.receiptNo).join('、') }}
          </span>
        </header>
        <p class="batch-meta" :data-testid="`batch-stats-${batch.batchNo}`">
          采用行 {{ batch.stats.lineCount }} 行，已签 {{ batch.stats.signedLineCount }} 行，待复核
          {{ batch.stats.conflictLineCount }} 行，实收材料 {{ batch.stats.receivedMaterialCount }} 份（重复补报
          {{ batch.stats.duplicateMaterialCount }} 份），已采用 {{ batch.stats.adoptedTotal }} 只
        </p>

        <div v-for="day in batch.days" :key="day.observationDay" class="batch-day" :data-testid="`day-${batch.batchNo}-${day.observationDay}`">
          <div class="batch-day-head">
            <strong>观察日 {{ day.observationDay }}</strong>
            <span class="batch-meta">已采用 {{ day.adoptedTotal }} 只</span>
            <span class="batch-meta">签收 {{ day.signedCount }} / {{ day.lineCount }} 行</span>
            <button
              class="btn"
              type="button"
              :data-testid="`sign-day-${batch.batchNo}-${day.observationDay}`"
              @click="signDay(batch.batchNo, day.observationDay)"
            >
              按日签收 {{ day.observationDay }}
            </button>
          </div>
          <table class="data-table batch-table">
            <thead>
              <tr>
                <th>观察日</th>
                <th>实际事件</th>
                <th>原登记号</th>
                <th>声明数字</th>
                <th>采用数字</th>
                <th>行状态</th>
                <th>数字复核</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="line in day.lines" :key="line.key" :data-testid="`line-${line.key}`" :data-line-status="line.status">
                <td>{{ line.observationDay }}</td>
                <td>{{ line.eventKey }}</td>
                <td>{{ line.registrationNos.join('、') }}</td>
                <td>{{ line.declaredCounts.map((item) => `${item.registrationNo}:${item.count}`).join(' / ') }}</td>
                <td data-testid="line-count">{{ line.displayCount }}</td>
                <td>{{ line.status }}</td>
                <td data-testid="line-review">{{ line.reviewSummary || '—' }}</td>
                <td class="row-actions">
                  <input
                    v-if="line.conflict && line.status !== '已签收'"
                    class="resolve-input"
                    type="number"
                    min="0"
                    :data-testid="`resolve-${line.key}`"
                    v-model="resolutions[line.key]"
                    placeholder="核定数"
                  />
                  <button
                    class="link"
                    type="button"
                    :data-testid="`dispatch-${line.key}`"
                    @click="dispatch(batch.batchNo, line)"
                  >
                    交办数字复核
                  </button>
                  <button
                    class="link"
                    type="button"
                    :data-testid="`return-${line.key}`"
                    @click="returnCount(batch.batchNo, line)"
                  >
                    回交数字
                  </button>
                  <button
                    class="link"
                    type="button"
                    :data-testid="`sign-whole-${batch.batchNo}`"
                    @click="signWhole(batch.batchNo)"
                  >
                    整批签收
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
          <ol v-if="batch.receipts.length" class="receipt-list">
            <li v-for="receipt in batch.receipts" :key="receipt.receiptNo" :data-testid="`receipt-${receipt.receiptNo}`">
              回执 {{ receipt.receiptNo }}：{{ receipt.items.map((item) => `${item.observationDay} ${item.eventKey} ${item.count} 只`).join('；') }}
              （{{ receipt.signedBy }}）
            </li>
          </ol>
          <p v-if="batch.materials.length" class="batch-meta" :data-testid="`materials-${batch.batchNo}`">
            实收材料：{{ batch.materials.map((material) => `${material.registrationNo} ${material.declaredCount} 只（${material.role}）`).join('、') }}
          </p>
        </div>
      </article>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import {
  createAdoptionBatch,
  dispatchReview,
  listBatches,
  returnReview,
  signBatch,
  viewBatch,
  viewReceipt,
} from '@/api/wildlife-batch-service'
import type { AdoptionLineView } from '@/domain/wildlife-batch'

const props = defineProps<{
  selectedIds: number[]
  selectedLabels: string[]
}>()

const emit = defineEmits<{
  (event: 'batched', payload: { batchNo: string; entryIds: number[] }): void
}>()

const batches = ref(listBatches())
const lookupNo = ref('')
const strategy = ref<'按日签收' | '整批签收'>('按日签收')
const resolutions = ref<Record<string, number | string>>({})
const message = ref('')
const messageOk = ref(true)

const selectedIds = computed(() => props.selectedIds)


function refresh() {
  batches.value = listBatches()
}

function report(ok: boolean, text: string) {
  messageOk.value = ok
  message.value = text
  refresh()
}

function createBatch() {
  const result = createAdoptionBatch({ entryIds: [...props.selectedIds], strategy: strategy.value })
  if (!result.ok || !result.batch) {
    report(false, result.message)
    return
  }
  emit('batched', { batchNo: result.batch.batchNo, entryIds: [...props.selectedIds] })
  report(true, result.message)
}

function reopen(batchNo: string) {
  const no = (batchNo || lookupNo.value).trim()
  if (!no) return
  const byBatch = viewBatch(no)
  if (byBatch.ok) {
    const found = byBatch.batch!
    const days = found.days.map((day) => day.observationDay).join('、')
    report(
      true,
      `${found.batchNo}：状态「${found.status}」，观察日 ${days}，实收材料 ${found.materials.length} 份，已采用 ${found.stats.adoptedTotal} 只`,
    )
    return
  }
  const byReceipt = viewReceipt(no)
  if (byReceipt.ok) {
    const receipt = byReceipt.receipt!
    const detail = receipt.items.map((item) => `${item.observationDay} ${item.eventKey} ${item.count} 只`).join('；')
    report(true, `${receipt.receiptNo}（原批 ${byReceipt.batchNo}）：${detail}，共 ${receipt.totalCount} 只`)
    return
  }
  report(false, `没有找到单号或回执号为「${no}」的记录`)
}

function dispatch(batchNo: string, line: AdoptionLineView) {
  const verifier = window.prompt('数字复核人', line.reviewTasks[0]?.assignedTo ?? '') ?? ''
  if (!verifier.trim()) return
  const result = dispatchReview(batchNo, { lineKey: line.key, verifier })
  report(result.ok, result.message)
}

function returnCount(batchNo: string, line: AdoptionLineView) {
  const pendingTask = line.reviewTasks.find((task) => task.state === '已交办')
  if (!pendingTask) {
    report(false, `观察日 ${line.observationDay} 没有已交办的原件，请先交办数字复核`)
    return
  }
  const raw = window.prompt(`登记 ${pendingTask.registrationNo} 核验后的个体数量`, String(pendingTask.count))
  if (raw === null) return
  const result = returnReview(batchNo, { lineKey: line.key, entryId: pendingTask.entryId, count: Number(raw) })
  report(result.ok, result.message)
}

function pickedResolutions(): Record<string, number> {
  const picked: Record<string, number> = {}
  for (const [key, value] of Object.entries(resolutions.value)) {
    const parsed = Number(value)
    if (value !== '' && Number.isFinite(parsed)) picked[key] = parsed
  }
  return picked
}

function signDay(batchNo: string, observationDay: string) {
  const result = signBatch(batchNo, { mode: 'day', observationDay, resolutions: pickedResolutions() })
  report(result.ok, result.message)
}

function signWhole(batchNo: string) {
  const result = signBatch(batchNo, { mode: 'whole', resolutions: pickedResolutions() })
  report(result.ok, result.message)
}
</script>

<style scoped>
.batch-panel { margin: 18px 0; }
.batch-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
.batch-desc { color: var(--muted); font-size: 13px; margin: 4px 0 0; }
.batch-message { font-size: 13px; }
.batch-create { display: flex; flex-direction: column; gap: 8px; align-items: flex-end; }
.batch-mode { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }
.batch-mode select { border: 1px solid var(--border); border-radius: 6px; padding: 6px 8px; font: inherit; }
.batch-lookup { display: flex; gap: 8px; align-items: center; margin: 8px 0; }
.batch-lookup input { flex: 0 1 320px; border: 1px solid #9eafa4; border-radius: 6px; padding: 8px; font: inherit; }
.batch-hint { font-size: 12px; color: var(--muted); word-break: break-all; }
.batch-card { background: #fff; border: 1px solid var(--border); border-radius: 10px; padding: 12px; margin-top: 12px; }
.batch-card-head { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.batch-no { font-weight: 700; }
.batch-status { background: #dce9cc; border-radius: 999px; padding: 2px 10px; font-size: 12px; }
.batch-meta { color: var(--muted); font-size: 12px; }
.batch-day { margin-top: 12px; }
.batch-day-head { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-bottom: 6px; }
.batch-table td, .batch-table th { font-size: 12px; }
.resolve-input { width: 72px; min-height: 32px; border: 1px solid var(--border); border-radius: 6px; padding: 2px 6px; }
.receipt-list { font-size: 12px; color: var(--muted); margin: 6px 0 0; padding-left: 18px; }
</style>
