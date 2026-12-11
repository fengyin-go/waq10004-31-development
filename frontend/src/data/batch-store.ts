import type { AdoptionBatch } from '@/domain/wildlife-batch'

// 批量采用单与勾选回执单独持久化，观察记录本身仍走 local-store。
// 浏览器里写 localStorage；测试等无 window 环境用模块内缓存兜底。
const STORAGE_KEY = 'eco-monitor:wildlife-batches'

let cache: AdoptionBatch[] | null = null

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function hasStorage(): boolean {
  return typeof window !== 'undefined' && Boolean(window.localStorage)
}

export function loadBatches(): AdoptionBatch[] {
  if (cache !== null) return cache
  if (!hasStorage()) {
    cache = []
    return cache
  }
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) {
    cache = []
    return cache
  }
  try {
    const parsed = JSON.parse(raw)
    cache = Array.isArray(parsed) ? (parsed as AdoptionBatch[]) : []
  } catch {
    cache = []
    window.localStorage.setItem(STORAGE_KEY, '[]')
  }
  return cache
}

export function saveBatches(batches: AdoptionBatch[]): void {
  cache = clone(batches)
  if (hasStorage()) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cache))
  }
}

export function resetBatches(): AdoptionBatch[] {
  saveBatches([])
  return []
}

export function batchStorageKey(): string {
  return STORAGE_KEY
}

// 「按原号重开」取一份深拷贝，避免调用方改到持久化对象。
export function readBatch(batchNo: string): AdoptionBatch | undefined {
  const found = loadBatches().find((batch) => batch.batchNo === batchNo.trim())
  return found ? clone(found) : undefined
}
