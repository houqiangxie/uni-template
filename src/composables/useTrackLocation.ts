/**
 * 全局轨迹定位与上报（单例引擎，切页不自动停）
 * start(同 sessionId) → 继续；换 id → 新开；离开 trackScope → 兜底 stop
 */

import type { TrackPoint } from '@/stores/trackLocation'
import { useTrackLocationStore } from '@/stores/trackLocation'
import dayjs from 'dayjs'

export interface TrackUploadPayload {
  points: TrackPoint[]
  sessionId: string
  startedAt: number
  [key: string]: any
}

export interface TrackLocationConfig {
  sessionId?: string
  interval?: number
  type?: 'wgs84' | 'gcj02'
  upload?: (payload: TrackUploadPayload) => Promise<any> | any
  batchSize?: number
  extra?: Record<string, any>
  enableBackground?: boolean
  /** 最小位移米；0 按 0.5m 去重 */
  minDistance?: number
  startToast?: string | false
  stopToast?: string | false
  continueToast?: string | false
  /** 允许页 path；不在范围内兜底 stop；不传则仅显式 stop */
  trackScope?: string[]
}

type Loc = {
  latitude: number
  longitude: number
  accuracy?: number
  speed?: number
  altitude?: number
}

const rt = {
  config: {} as TrackLocationConfig,
  timer: null as ReturnType<typeof setInterval> | null,
  uploadTimer: null as ReturnType<typeof setInterval> | null,
  h5WatchId: null as number | null,
  usingNative: false,
  usingBg: false,
  onLoc: null as ((res: Loc) => void) | null,
  uploading: false,
  lastUploadAt: 0,
  warnedNoUpload: false,
  locationGranted: false,
  scopeGuard: false,
  scopeChecking: false,
  resuming: false,
}

/** 登录类页面：停轨且不恢复、不弹授权 */
const STOP_AND_BLOCK_PATHS = [
  'pages/login/index',
]
/** 启动中转页：暂不恢复，避免冷启动误 stop */
const DEFER_RESUME_PATHS = [
  'pages/index',
]

const store = () => useTrackLocationStore()
const toast = (title: string) => uni.showToast({ title, icon: 'none', duration: 2000 })
const genId = () => `trk_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
const normPath = (p: string) => String(p || '').split('?')[0].replace(/^\//, '').replace(/\.html$/, '')

function pathMatchAny(path: string, list: string[]) {
  const p = normPath(path)
  if (!p) return false
  return list.some((s) => {
    const sp = normPath(s)
    return !!sp && (p === sp || p.endsWith(`/${sp}`) || p.endsWith(sp))
  })
}

function isLoginLikePath(path?: string) {
  const p = normPath(path || '')
  return !!p && (p.includes('pages/login/') || pathMatchAny(p, STOP_AND_BLOCK_PATHS))
}

function isDeferResumePath(path?: string) {
  return pathMatchAny(path || '', DEFER_RESUME_PATHS)
}

const inScope = pathMatchAny

function hasLoginToken() {
  try {
    const u = useUserStore() as any
    return !!(u?.userInfo?.token || u?.token || u?.enterpriseToken)
  }
  catch { return false }
}

/** 自动恢复前置：已登录、业务页就绪；登录/中转页不恢复 */
function canAutoResume() {
  const s = store()
  if (!s.opening || !s.tracking) return false
  if (!hasLoginToken()) return false
  const path = currentPath()
  if (!path || isLoginLikePath(path) || isDeferResumePath(path)) return false
  if (s.trackScope?.length && !inScope(path, s.trackScope)) return false
  return true
}

function toPoint(res: Loc): TrackPoint {
  const timestamp = Date.now()
  const time = dayjs(timestamp).format('YYYY-MM-DD HH:mm:ss')
  return { ...res, timestamp,time }
}

function fromGeo(pos: { coords: Loc & { speed: number | null; altitude: number | null } }): Loc {
  const c = pos.coords
  return {
    latitude: c.latitude,
    longitude: c.longitude,
    accuracy: c.accuracy,
    speed: c.speed ?? undefined,
    altitude: c.altitude ?? undefined,
  }
}

function distanceM(a: TrackPoint, b: TrackPoint) {
  const R = 6371000
  const rad = (d: number) => (d * Math.PI) / 180
  const dLat = rad(b.latitude - a.latitude)
  const dLng = rad(b.longitude - a.longitude)
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

function currentPath() {
  try {
    const pages = getCurrentPages()
    const cur = pages[pages.length - 1] as any
    return cur ? normPath(cur.route || cur.$page?.fullPath || cur.$page?.path || '') : ''
  }
  catch { return '' }
}

function applyConfig(options?: TrackLocationConfig) {
  if (!options) return
  rt.config = { ...rt.config, ...options }
  const s = store()
  if (options.interval != null) s.interval = options.interval
  if (options.type) s.coordType = options.type
  if (options.batchSize != null) s.batchSize = options.batchSize
  if (options.enableBackground != null) s.enableBackground = options.enableBackground
  if (options.minDistance != null) s.minDistance = options.minDistance
  if (options.extra) s.extra = { ...s.extra, ...options.extra }
  if (options.trackScope) s.trackScope = options.trackScope.map(normPath).filter(Boolean)
}

export const configureTrackLocation = applyConfig

export async function checkTrackScope(routePath?: string) {
  const s = store()
  if (!s.tracking || rt.scopeChecking) return
  const path = normPath(routePath || currentPath())
  // 路由栈未就绪 / 启动中转页：不误判 stop
  if (!path || isDeferResumePath(path)) return

  const shouldStop = isLoginLikePath(path)
    || (!!s.trackScope?.length && !inScope(path, s.trackScope))
  if (!shouldStop) return

  rt.scopeChecking = true
  try { await stopTrack({ flush: true, toast: false }) }
  finally { rt.scopeChecking = false }
}

export function installTrackScopeGuard() {
  if (rt.scopeGuard) return
  rt.scopeGuard = true
  const tick = () => setTimeout(() => checkTrackScope(), 0)
  for (const m of ['navigateTo', 'redirectTo', 'reLaunch', 'switchTab', 'navigateBack'] as const) {
    try { uni.addInterceptor(m, { complete: tick }) } catch {}
  }
  // #ifdef H5
  window?.addEventListener('popstate', tick)
  // #endif
}

function uniSetting() {
  return new Promise<any>((resolve, reject) => uni.getSetting({ success: resolve, fail: reject }))
}

function showDeniedGuide() {
  return new Promise<void>((resolve) => {
    uni.showModal({
      title: '定位权限已关闭',
      content: '浏览器已拒绝本站定位。请在地址栏「锁 / 站点设置」中将位置改为允许后刷新。',
      showCancel: false,
      confirmText: '我知道了',
      complete: () => resolve(),
    })
  })
}

/** silent：自动恢复时不弹窗，仅探测是否已授权 */
async function ensureAuth(silent = false): Promise<boolean> {
  // #ifdef H5
  if (!navigator?.geolocation) {
    if (!silent) toast('当前浏览器不支持定位')
    return false
  }
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    const h = location.hostname
    if (h !== 'localhost' && h !== '127.0.0.1') {
      if (!silent) {
        uni.showModal({ title: '无法定位', content: '仅 HTTPS（或 localhost）允许定位授权。', showCancel: false })
      }
      return false
    }
  }
  try {
    const st = await (navigator as any).permissions?.query?.({ name: 'geolocation' })
    if (st?.state === 'denied') {
      if (!silent) await showDeniedGuide()
      return false
    }
  }
  catch {}
  return true
  // #endif

  // #ifdef MP-WEIXIN
  try {
    let auth = (await uniSetting()).authSetting?.['scope.userLocation']
    if (auth === true) return true
    if (silent) return false
    if (auth === false) {
      const modal = await new Promise<any>((r) => uni.showModal({
        title: '需要定位权限',
        content: '请开启位置信息用于轨迹上报',
        confirmText: '去设置',
        success: r,
      }))
      if (modal.confirm) await new Promise((r) => uni.openSetting({ complete: r }))
    }
    else {
      await new Promise((resolve, reject) => {
        uni.authorize({ scope: 'scope.userLocation', success: resolve, fail: reject })
      }).catch(() => null)
    }
    return !!(await uniSetting()).authSetting?.['scope.userLocation']
  }
  catch { return false }
  // #endif

  return true
}

async function enableBgAuth() {
  if (!store().enableBackground) return false
  // #ifdef H5
  return false
  // #endif
  // #ifdef APP
  return true
  // #endif
  // #ifdef MP-WEIXIN
  try {
    if ((await uniSetting()).authSetting?.['scope.userLocationBackground']) return true
    await new Promise((resolve, reject) => {
      uni.authorize({ scope: 'scope.userLocationBackground', success: resolve, fail: reject })
    })
    return true
  }
  catch { return false }
  // #endif
  return false
}

function getLocationOnce(): Promise<Loc> {
  // #ifdef H5
  return new Promise((resolve, reject) => {
    if (!navigator?.geolocation) { reject({ errMsg: '当前浏览器不支持定位', code: 2 }); return }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve(fromGeo(pos)),
      (err) => reject({ errMsg: err.message || 'getLocation:fail', code: err.code, message: err.message }),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    )
  })
  // #endif
  // #ifndef H5
  return new Promise((resolve, reject) => {
    uni.getLocation({
      type: store().coordType,
      isHighAccuracy: true,
      highAccuracyExpireTime: 5000,
      success: resolve as any,
      fail: reject,
    })
  })
  // #endif
}

async function uploadIfNeeded(force = false) {
  const s = store()
  const upload = rt.config.upload
  if (!upload || rt.uploading || !rt.locationGranted || !s.pending.length) return
  // 未登录不上报，避免登录页/过期 token 刷失败请求
  if (!hasLoginToken()) return

  const need = Math.max(1, s.batchSize)
  const intervalReady = Date.now() - rt.lastUploadAt >= s.interval
  if (!force && !intervalReady && s.pending.length < need) return

  const batch = s.peekBatch(force || intervalReady ? s.pending.length : need)
  if (!batch.length) return

  rt.uploading = true
  try {
    await upload({ points: batch, sessionId: s.sessionId, startedAt: s.startedAt, ...s.extra })
    s.commitBatch(batch.length)
    rt.lastUploadAt = Date.now()
    s.lastError = ''
  }
  catch (e: any) {
    s.lastError = e?.message || '轨迹上报失败'
    console.warn('[useTrackLocation] upload failed', e)
  }
  finally { rt.uploading = false }
}

function handleLocation(res: Loc) {
  const s = store()
  if (!s.tracking) return
  rt.locationGranted = true
  const point = toPoint(res)
  if (s.lastPoint) {
    const thr = s.minDistance > 0 ? s.minDistance : 0.5
    if (distanceM(s.lastPoint, point) < thr) return
  }
  s.pushPoint(point)
}

function isLocating() {
  return rt.h5WatchId != null || rt.usingNative || rt.timer != null
}

function clearTimers() {
  if (rt.timer != null) { clearInterval(rt.timer); rt.timer = null }
  if (rt.uploadTimer != null) { clearInterval(rt.uploadTimer); rt.uploadTimer = null }
}

function stopH5Watch() {
  // #ifdef H5
  if (rt.h5WatchId != null && navigator?.geolocation) {
    navigator.geolocation.clearWatch(rt.h5WatchId)
    rt.h5WatchId = null
  }
  // #endif
}

function stopNative() {
  if (!rt.usingNative) return
  try { if (rt.onLoc && uni.offLocationChange) uni.offLocationChange(rt.onLoc as any) } catch {}
  try { uni.stopLocationUpdate?.({ fail: () => {} }) } catch {}
  rt.usingNative = false
  rt.usingBg = false
  rt.onLoc = null
}

function stopEngine(clearIntent: boolean) {
  clearTimers()
  stopH5Watch()
  stopNative()
  const s = store()
  s.engineRunning = false
  if (clearIntent) {
    s.tracking = false
    s.pausedByBackground = false
    rt.locationGranted = false
  }
}

function tickMs() {
  return Math.max(1000, store().interval || 10_000)
}

function startPolling() {
  if (rt.timer != null) clearInterval(rt.timer)
  const s = store()
  rt.timer = setInterval(async () => {
    if (!s.tracking) return
    try { handleLocation(await getLocationOnce()) }
    catch (e: any) { s.lastError = e?.errMsg || e?.message || '定位失败' }
  }, tickMs())
}

function startH5Watch() {
  // #ifdef H5
  if (!navigator?.geolocation) { startPolling(); return }
  stopH5Watch()
  rt.h5WatchId = navigator.geolocation.watchPosition(
    (pos) => handleLocation(fromGeo(pos)),
    () => { stopH5Watch(); startPolling() },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 15_000 },
  )
  // #endif
  // #ifndef H5
  startPolling()
  // #endif
}

function warnNoUpload() {
  if (rt.warnedNoUpload) return
  rt.warnedNoUpload = true
  console.warn('[useTrackLocation] 未配置 upload，点位只落本地')
}

function startUploadLoop() {
  if (rt.uploadTimer != null) clearInterval(rt.uploadTimer)
  const s = store()
  rt.uploadTimer = setInterval(async () => {
    if (!s.tracking) return
    if (!rt.config.upload) { warnNoUpload(); return }
    if (s.pending.length) await uploadIfNeeded(true)
  }, tickMs())
}

function startLocApi(api: (opt: any) => void, type: string) {
  return new Promise<boolean>((resolve) => {
    api({ type, success: () => resolve(true), fail: () => resolve(false) })
  })
}

async function startNative(preferBg: boolean): Promise<boolean> {
  if (!uni.startLocationUpdate || !uni.onLocationChange) return false
  const s = store()
  stopNative()
  rt.onLoc = (res) => handleLocation(res)
  uni.onLocationChange(rt.onLoc as any)

  let ok = false
  if (preferBg && (await enableBgAuth()) && (uni as any).startLocationUpdateBackground) {
    ok = await startLocApi((uni as any).startLocationUpdateBackground, s.coordType)
    if (ok) rt.usingBg = true
  }
  if (!ok) ok = await startLocApi(uni.startLocationUpdate, s.coordType)
  if (!ok) { stopNative(); return false }
  rt.usingNative = true
  return true
}

async function startEngine(preferBg = false) {
  const s = store()
  stopEngine(false)
  // #ifdef H5
  startH5Watch()
  // #endif
  // #ifndef H5
  if (!(await startNative(preferBg && s.enableBackground))) startPolling()
  // #endif
  startUploadLoop()
  s.engineRunning = true
  s.pausedByBackground = false
}

async function resumeEngine(opts: boolean | { toastOnFail?: boolean; promptAuth?: boolean } = false): Promise<boolean> {
  const options = typeof opts === 'boolean'
    ? { toastOnFail: opts, promptAuth: opts }
    : { toastOnFail: !!opts.toastOnFail, promptAuth: opts.promptAuth ?? false }
  const s = store()
  if (rt.resuming) return false
  rt.resuming = true
  try {
    if (!(await ensureAuth(!options.promptAuth))) {
      rt.locationGranted = false
      if (options.toastOnFail) toast('未获得定位权限')
      return false
    }
    const res = await getLocationOnce()
    rt.locationGranted = true
    await startEngine(!!s.enableBackground)
    handleLocation(res)
    if (s.pending.length) await uploadIfNeeded(true)
    return true
  }
  catch (e: any) {
    rt.locationGranted = false
    s.lastError = e?.errMsg || e?.message || '恢复定位失败'
    if (options.toastOnFail) toast('定位失败，请检查权限与定位服务')
    return false
  }
  finally { rt.resuming = false }
}

function engineHealthy() {
  const s = store()
  return s.engineRunning && !s.pausedByBackground && isLocating() && !!rt.uploadTimer && rt.locationGranted
}

function pauseCollect() {
  const s = store()
  clearTimers()
  stopH5Watch()
  s.engineRunning = false
  s.pausedByBackground = true
}

async function failStart(e: any): Promise<false> {
  rt.locationGranted = false
  store().lastError = e?.errMsg || e?.message || '定位失败'
  // #ifdef H5
  const code = Number(e?.code)
  const denied = code === 1 || /permission|denied|拒绝|auth deny|authorize|not allowed/i.test(String(e?.errMsg || e?.message || e || ''))
  if (denied) { await showDeniedGuide(); return false }
  if (code === 2) { toast('定位失败，请检查设备定位服务是否开启'); return false }
  if (code === 3) { toast('定位超时，请到开阔处重试'); return false }
  // #endif
  toast('定位失败，请检查权限与定位服务')
  return false
}

export async function startTrack(options?: TrackLocationConfig): Promise<boolean> {
  applyConfig(options)
  installTrackScopeGuard()
  const s = store()
  if (!s.opening) return false

  const id = String(options?.sessionId ?? rt.config.sessionId ?? '')
  if (s.tracking && s.sessionId) {
    if (!id || id === s.sessionId) {
      if (!engineHealthy() && !(await resumeEngine({ toastOnFail: true, promptAuth: true }))) return false
      if (rt.config.continueToast) toast(rt.config.continueToast)
      return true
    }
    await stopTrack({ flush: true, toast: false })
  }

  if (!(await ensureAuth(false))) {
    rt.locationGranted = false
    toast('未获得定位权限')
    return false
  }
  if (!rt.config.upload) warnNoUpload()

  try {
    const first = await getLocationOnce()
    rt.locationGranted = true
    s.sessionId = id || genId()
    s.startedAt = Date.now()
    s.points = []
    s.pending = []
    s.tracking = true
    s.pushPoint(toPoint(first))
    await uploadIfNeeded(true)
  }
  catch (e: any) {
    return failStart(e)
  }

  await startEngine(!!s.enableBackground)
  if (rt.config.startToast !== false) toast(rt.config.startToast || '已开始记录轨迹')
  return true
}

export async function stopTrack(options?: { flush?: boolean; toast?: string | false }) {
  if (options?.flush !== false && rt.locationGranted) await uploadIfNeeded(true)
  stopEngine(true)
  store().resetSession()
  const tip = options?.toast ?? rt.config.stopToast
  if (tip !== false) toast(tip || '已停止记录轨迹')
}

export async function onTrackAppHide() {
  const s = store()
  if (!s.tracking) return
  if (rt.locationGranted && s.pending.length) await uploadIfNeeded(true)
  if (rt.usingBg) return
  if (s.enableBackground && (await startNative(true)) && rt.usingBg) return

  // #ifdef H5
  pauseCollect()
  return
  // #endif
  // #ifndef H5
  if (rt.usingNative && !rt.usingBg) s.pausedByBackground = true
  else if (rt.timer) pauseCollect()
  // #endif
}

/** 统一恢复：登录/中转页只暂停；业务页静默恢复 */
async function tryResumeTrack(opts?: { installGuard?: boolean; checkScope?: boolean }) {
  if (opts?.installGuard) installTrackScopeGuard()
  if (opts?.checkScope) await checkTrackScope()
  const s = store()
  if (!s.tracking || engineHealthy()) return
  if (!canAutoResume()) {
    if (isLocating() || s.engineRunning) pauseCollect()
    return
  }
  await resumeEngine({ toastOnFail: false, promptAuth: false })
}

export const onTrackAppShow = () => tryResumeTrack({ checkScope: true })
export const restoreTrackIfNeeded = () => tryResumeTrack({ installGuard: true, checkScope: true })

export function useTrackLocation(options?: TrackLocationConfig) {
  if (options) applyConfig(options)
  const s = store()
  const start = (opts?: TrackLocationConfig) => startTrack({ ...rt.config, ...opts })
  const stop = (opts?: { flush?: boolean; toast?: string | false }) => stopTrack(opts)
  return {
    isTracking: computed(() => s.tracking),
    isPaused: computed(() => s.pausedByBackground),
    lastPoint: computed(() => s.lastPoint),
    points: computed(() => s.points),
    sessionId: computed(() => s.sessionId),
    lastError: computed(() => s.lastError),
    start,
    stop,
    toggle: async (opts?: TrackLocationConfig) => {
      if (s.tracking) { await stop(); return false }
      return start(opts)
    },
    setExtra: (extra: Record<string, any>) => { s.extra = { ...s.extra, ...extra } },
    store: s,
  }
}
