<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div v-if="isWildlife" class="batch-toolbar" data-testid="wildlife-batch-toolbar">
      <label class="batch-select-all">
        <input type="checkbox" data-testid="select-all" :checked="allSelected" @change="toggleAll" />
        勾选当前页
      </label>
      <span class="batch-meta">已勾选 {{ selectedIds.length }} 条</span>
      <button class="btn ghost" data-testid="clear-selection" type="button" :disabled="!selectedIds.length" @click="clearSelection">
        清空勾选
      </button>
    </div>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-if="isWildlife" class="select-col">勾选</th>
          <th v-for="column in meta.fields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-if="isWildlife" class="select-col">
            <input
              type="checkbox"
              :data-testid="`select-${row.id}`"
              :data-registration-no="String(row['登记编号'] ?? '')"
              :data-observation-day="String(row['观察日'] ?? '')"
              :checked="selectedIds.includes(Number(row.id))"
              :disabled="!canSelectRow(row)"
              :title="selectBlockedReason(row) || undefined"
              @change="toggleSelect(row, $event)"
            />
          </td>
          <td v-for="column in meta.fields" :key="column">{{ row[column] ?? '—' }}</td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="meta.fields.length + (isWildlife ? 3 : 2)" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="isWildlife" class="pager" data-testid="wildlife-pager">
      <button class="btn" type="button" data-testid="prev-page" :disabled="page <= 1" @click="changePage(-1)">上一页</button>
      <span class="batch-meta" data-testid="page-indicator">第 {{ page }} / {{ pageCount }} 页，共 {{ total }} 条</span>
      <button class="btn" type="button" data-testid="next-page" :disabled="page >= pageCount" @click="changePage(1)">下一页</button>
    </div>

    <p v-if="isWildlife && adoptionHint" class="adoption-hint" data-testid="adoption-hint">{{ adoptionHint }}</p>

    <WildlifeBatchPanel
      v-if="isWildlife"
      :selected-ids="selectedIds"
      :selected-labels="selectedLabels"
      @batched="handleBatched"
    />

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  createEntry,
  downloadEntries,
  listEntries,
  moduleMeta,
  runAction as applyAction,
} from '@/api/local-service'
import { listSelectableEntries, wildlifeStatusCounts } from '@/api/wildlife-batch-service'
import type { EntryRow } from '@/data/types'
import WildlifeBatchPanel from '@/views/WildlifeBatchPanel.vue'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const isWildlife = meta.key === 'wildlife'
const PAGE_SIZE = 100
const rows = ref<EntryRow[]>([])
const total = ref(0)
const page = ref(1)
const errorMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const selectedIds = ref<number[]>([])
const selectedLabels = ref<string[]>([])
// 勾选留底：翻页后原来的勾选仍按原始登记编号回显，只影响用户主动勾的行。
const selectedByRegistration = ref<Map<string, number>>(new Map())
const pageCount = computed(() => Math.max(1, Math.ceil(total.value / PAGE_SIZE)))
const wildlifeCounts = ref<{ total: number; byStatus: Record<string, number> }>({ total: 0, byStatus: {} })
// 批量确认后把采用结果留一行提示，便于回看这批观察去了哪张单。
const adoptionHint = ref('')
const confirmedStatus = meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1]
const stats = computed(() => [
  { label: meta.metrics[0], value: isWildlife ? wildlifeCounts.value.total : total.value },
  {
    label: meta.metrics[1],
    value: isWildlife
      ? wildlifeCounts.value.byStatus[meta.statuses[1]] ?? 0
      : rows.value.filter((row) => row.status === meta.statuses[1]).length,
  },
  {
    label: meta.metrics[2],
    value: isWildlife
      ? wildlifeCounts.value.byStatus[confirmedStatus] ?? 0
      : rows.value.filter((row) => row.status === confirmedStatus).length,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: isWildlife
      ? wildlifeCounts.value.byStatus[status] ?? 0
      : rows.value.filter((row) => String(row.status) === status).length,
  })),
)
const allSelected = computed(
  () => rows.value.length > 0 && rows.value.every((row) => selectedIds.value.includes(Number(row.id))),
)

function resetFilters() {
  filters.value = {}
  page.value = 1
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

function canSelectRow(row: EntryRow): boolean {
  const selectable = rows.value.find((item) => Number(item.id) === Number(row.id)) as EntryRow & {
    canSelect?: boolean
  }
  return selectable?.canSelect !== false
}

function selectBlockedReason(row: EntryRow): string {
  const selectable = row as EntryRow & { reason?: string }
  return canSelectRow(row) ? '' : selectable.reason ?? '已进入批量采用单，不能重复勾选'
}

// 勾选按原始登记编号留底：翻页之后仍保留，且不会把未勾选的另一天带进批次。
function toggleSelect(row: EntryRow, event: Event) {
  const checked = (event.target as HTMLInputElement).checked
  const id = Number(row.id)
  const label = String(row['登记编号'] ?? id)
  const map = new Map(selectedByRegistration.value)
  if (checked) {
    map.set(label, id)
  } else {
    map.delete(label)
  }
  selectedByRegistration.value = map
  selectedIds.value = [...map.values()]
  selectedLabels.value = [...map.keys()]
}

function toggleAll() {
  if (allSelected.value) {
    clearSelection()
    return
  }
  const map = new Map(selectedByRegistration.value)
  for (const row of rows.value) {
    if (!canSelectRow(row)) continue
    map.set(String(row['登记编号'] ?? row.id), Number(row.id))
  }
  selectedByRegistration.value = map
  selectedIds.value = [...map.values()]
  selectedLabels.value = [...map.keys()]
}

function clearSelection() {
  selectedByRegistration.value = new Map()
  selectedIds.value = []
  selectedLabels.value = []
}

function handleBatched() {
  clearSelection()
  void reload()
}

function changePage(step: number) {
  page.value = Math.min(pageCount.value, Math.max(1, page.value + step))
  void reload()
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    if (isWildlife) {
      const payload = await listSelectableEntries(filters.value, page.value, PAGE_SIZE)
      if (current !== requestNumber) return
      rows.value = payload.items
      total.value = payload.total
      wildlifeCounts.value = wildlifeStatusCounts()
      const inBatch = payload.items.filter((row) => row['采用单号'])
      adoptionHint.value = inBatch.length
        ? `当前页 ${inBatch.length} 条已进入批量采用单：${[...new Set(inBatch.map((row) => String(row['采用单号'])))].join('、')}`
        : ''
      if (page.value > pageCount.value) {
        page.value = pageCount.value
        return reload()
      }
      return
    }
    const payload = await listEntries(meta.key, filters.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

onMounted(reload)
</script>

<style scoped>
.select-col { width: 52px; text-align: center; }
.batch-toolbar { display: flex; gap: 12px; align-items: center; margin: 10px 0; font-size: 13px; }
.batch-meta { color: var(--muted); font-size: 12px; }
.adoption-hint { margin: 8px 0 0; font-size: 12px; color: var(--muted); }
.pager { display: flex; gap: 12px; align-items: center; justify-content: flex-end; margin: 10px 0; }
</style>
