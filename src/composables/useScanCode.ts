/**
 * 跨端扫码 composable
 * - 统一 API：scanCode / scanCodeFromImage / decodeQrImage
 * - 相册 / 图片多码：jsQR + ComScanCode 点选
 * - 相机：H5 / 微信小程序 `<camera>` + jsQR；App 等 uni.scanCode
 */

import type { DetectedQr } from '@/utils/qrDecode'

export type ScanType = 'barCode' | 'qrCode' | 'datamatrix' | 'pdf417'
export type ScanMode = 'camera' | 'image' | 'both'

export interface ScanCodeOptions {
  mode?: ScanMode
  /** 兼容旧参数：true 等价于 mode: 'camera' */
  onlyFromCamera?: boolean
  scanType?: ScanType[]
  /** 仅相机模式下是否严格禁用相册（默认 false） */
  strictCameraOnly?: boolean
}

export interface ScanCodeResult {
  result: string
  scanType: string
  charSet?: string
  path?: string
}

export interface ScanMultiPickState {
  imageUrl: string
  codes: DetectedQr[]
  imageWidth: number
  imageHeight: number
}

type DetectResult = Awaited<ReturnType<typeof detectAllQrFromPath>>

/** 扫码弹层状态，供 ComScanCode 消费 */
export const scanState = reactive({
  visible: false,
  options: {} as ScanCodeOptions,
  multiPick: null as ScanMultiPickState | null,
  pendingAlbumFile: null as File | null,
  pendingAlbumPath: null as string | null,
})

/** @deprecated 使用 scanState */
export const h5ScanState = scanState

let pendingResolve: ((value: ScanCodeResult) => void) | null = null
let pendingReject: ((reason: Error) => void) | null = null

function normalizeOptions(options: ScanCodeOptions = {}): ScanCodeOptions {
  if (options.onlyFromCamera)
    return { ...options, mode: 'camera' }
  if (!options.mode)
    return { ...options, mode: 'both' }
  return options
}

function clearPendingAlbum() {
  scanState.pendingAlbumFile = null
  scanState.pendingAlbumPath = null
}

function clearPending() {
  pendingResolve = null
  pendingReject = null
}

function teardownScan(result?: ScanCodeResult, error?: Error) {
  scanState.visible = false
  scanState.multiPick = null
  clearPendingAlbum()
  if (result)
    pendingResolve?.(result)
  else if (error)
    pendingReject?.(error)
  clearPending()
}

export function resolveScan(result: ScanCodeResult) {
  teardownScan(result)
}

/** @deprecated 使用 resolveScan */
export const resolveH5Scan = resolveScan

export function rejectScan(error: Error) {
  teardownScan(undefined, error)
}

/** @deprecated 使用 rejectScan */
export const rejectH5Scan = rejectScan

export function resetScan() {
  teardownScan()
}

/** @deprecated 使用 resetScan */
export const resetH5Scan = resetScan

function ensureScanIdle() {
  if (pendingResolve && !scanState.visible)
    clearPending()
  if (pendingResolve)
    throw new Error('扫码进行中，请稍后再试')
}

function beginScan(run: () => void): Promise<ScanCodeResult> {
  ensureScanIdle()
  return new Promise((resolve, reject) => {
    pendingResolve = resolve
    pendingReject = reject
    run()
  })
}

function toMultiPick(detected: DetectResult): ScanMultiPickState {
  return {
    imageUrl: detected.path,
    codes: detected.codes,
    imageWidth: detected.imageWidth,
    imageHeight: detected.imageHeight,
  }
}

function toScanResult(detected: DetectResult): ScanCodeResult {
  const code = detected.codes[0]
  return { result: code.result, scanType: code.scanType, path: detected.path }
}

/** 相册选图解码：单码直接返回，多码打开点选层 */
function finishAlbumDetect(detected: DetectResult, options: ScanCodeOptions) {
  scanState.options = { ...options, mode: 'image' }
  scanState.multiPick = null
  clearPendingAlbum()

  if (!detected.codes.length) {
    rejectScan(new Error('未识别到二维码'))
    return
  }
  if (detected.codes.length === 1) {
    resolveScan(toScanResult(detected))
    return
  }
  scanState.multiPick = toMultiPick(detected)
  // 延后打开弹层，确保 multiPick 已写入，避免 visible watch 误判为需再次选图
  void nextTick(() => {
    scanState.visible = true
  })
}

function runAlbumDetect(task: Promise<DetectResult>, options: ScanCodeOptions) {
  uni.showLoading({ title: '正在识别...', mask: true })
  task
    .then(detected => finishAlbumDetect(detected, options))
    .catch((err) => {
      rejectScan(err instanceof Error ? err : new Error('图片识别失败'))
    })
    .finally(() => uni.hideLoading())
}

/** 从相册识别二维码（三端一致：jsQR + 多码点选） */
export function scanCodeFromImage(options: Pick<ScanCodeOptions, 'scanType'> = {}): Promise<ScanCodeResult> {
  const normalized = { scanType: options.scanType }

  return beginScan(() => {
    // #ifdef H5
    pickImageFileH5().then((file) => {
      if (!file) {
        rejectScan(new Error('用户取消选图'))
        return
      }
      runAlbumDetect(detectAllQrFromFile(file), normalized)
    })
    // #endif

    // #ifndef H5
    uni.chooseImage({
      count: 1,
      sourceType: ['album'],
      success: (res) => {
        const path = res.tempFilePaths[0]
        if (!path) {
          rejectScan(new Error('未选择图片'))
          return
        }
        runAlbumDetect(detectAllQrFromPath(path), normalized)
      },
      fail: () => rejectScan(new Error('用户取消选图')),
    })
    // #endif
  })
}

/** 识别已有图片路径中的二维码，多码时打开点选弹层 */
export async function decodeQrImage(path: string): Promise<ScanCodeResult> {
  const detected = await detectAllQrFromPath(path)
  if (!detected.codes.length)
    throw new Error('未识别到二维码')
  if (detected.codes.length === 1)
    return toScanResult(detected)

  return beginScan(() => {
    scanState.multiPick = toMultiPick(detected)
    scanState.visible = true
  })
}

/** 统一扫码入口 */
export function scanCode(options: ScanCodeOptions = {}): Promise<ScanCodeResult> {
  const normalized = normalizeOptions(options)

  if (normalized.mode === 'image')
    return scanCodeFromImage({ scanType: normalized.scanType })

  return beginScan(() => {
    scanState.options = normalized
    scanState.multiPick = null
    clearPendingAlbum()
    scanState.visible = true
  })
}
