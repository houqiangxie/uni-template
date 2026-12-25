import { defineStore } from 'pinia'

export interface TrackPoint {
  latitude: number
  longitude: number
  accuracy?: number
  speed?: number
  altitude?: number
  timestamp: number
  time: string
}

export const useTrackLocationStore = defineStore('trackLocation', () => {
  const opening = ref(false)
  /** 用户意图：是否正在记录（跨页 / 杀进程后用于恢复） */
  const tracking = ref(false)
  const pausedByBackground = ref(false)
  const sessionId = ref('')
  const startedAt = ref(0)
  const lastPoint = ref<TrackPoint | null>(null)
  const points = ref<TrackPoint[]>([])
  const pending = ref<TrackPoint[]>([])
  const extra = ref<Record<string, any>>({})
  /** 允许继续的页面 path；空 = 仅显式 stop */
  const trackScope = ref<string[]>([])
  const interval = ref(10_000)
  const coordType = ref<'wgs84' | 'gcj02'>('gcj02')
  const enableBackground = ref(true)
  const minDistance = ref(5)
  const batchSize = ref(1)
  const maxBuffer = ref(200)
  const engineRunning = ref(false)
  const lastError = ref('')

  function resetSession() {
    sessionId.value = ''
    startedAt.value = 0
    lastPoint.value = null
    points.value = []
    pending.value = []
    pausedByBackground.value = false
    lastError.value = ''
    extra.value = {}
    trackScope.value = []
  }

  function pushPoint(point: TrackPoint) {
    lastPoint.value = point
    points.value.push(point)
    pending.value.push(point)
    if (points.value.length > maxBuffer.value)
      points.value = points.value.slice(-maxBuffer.value)
    if (pending.value.length > maxBuffer.value)
      pending.value = pending.value.slice(-maxBuffer.value)
  }

  function peekBatch(size?: number): TrackPoint[] {
    const n = size ?? batchSize.value
    if (n <= 0 || !pending.value.length)
      return []
    return pending.value.slice(0, Math.min(n, pending.value.length))
  }

  function commitBatch(count: number) {
    if (count > 0)
      pending.value = pending.value.slice(count)
  }

  return {
    opening,
    tracking,
    pausedByBackground,
    sessionId,
    startedAt,
    lastPoint,
    points,
    pending,
    extra,
    trackScope,
    interval,
    coordType,
    enableBackground,
    minDistance,
    batchSize,
    maxBuffer,
    engineRunning,
    lastError,
    resetSession,
    pushPoint,
    peekBatch,
    commitBatch,
  }
}, {
  unistorage: {
    paths: [
      'opening',
      'tracking',
      'pausedByBackground',
      'sessionId',
      'startedAt',
      'lastPoint',
      'pending',
      'extra',
      'trackScope',
      'interval',
      'coordType',
      'enableBackground',
      'minDistance',
      'batchSize',
    ],
  },
})
