import type { RequestConfig } from '@/composables/useRequest'
import useRequest from '@/composables/useRequest'
import { formatUrl } from '@/utils/jsencrypt'

const DOC_EXTS = ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'pdf']
const IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'heic', 'heif', 'jfif']
const VIDEO_EXTS = ['mp4', 'mov', 'avi', 'mkv']

const MIME_EXT_MAP: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/zip': 'zip',
  'image/jpeg': 'jpg',
  'image/png': 'png',
}

const EXT_MIME_MAP: Record<string, string> = Object.fromEntries(
  Object.entries(MIME_EXT_MAP).map(([mime, ext]) => [`.${ext}`, mime]),
)

function toast(title: string) {
  uni.showToast({ title, icon: 'none' })
}

function getExt(name: string, url = '') {
  const m = (name || '').trim().match(/\.([a-z0-9]+)$/i)
  if (m)
    return m[1].toLowerCase()
  const path = (url || '').split('?')[0] || ''
  const u = path.match(/\.([a-z0-9]+)$/i)
  return u ? u[1].toLowerCase() : ''
}

/** 清洗文件名并补后缀；extOrMime 可为扩展名或 MIME */
function ensureFileName(name: string, extOrMime = '') {
  const base = (name || '下载文件').replace(/[\\/:*?"<>|]/g, '_')
  if (/\.[a-z0-9]+$/i.test(base))
    return base
  let ext = extOrMime
  if (ext.includes('/'))
    ext = MIME_EXT_MAP[ext] || 'bin'
  else
    ext = ext.replace(/^\./, '')
  return ext ? `${base}.${ext}` : `${base}_${Date.now()}`
}

function openLocalDocument(
  filePath: string,
  options: { fileType?: string; open?: boolean } = {},
): Promise<void> {
  const { fileType, open = true } = options
  if (!open) {
    toast('下载成功')
    return Promise.resolve()
  }
  return new Promise((resolve, reject) => {
    uni.openDocument({
      filePath,
      showMenu: true,
      ...(fileType ? { fileType: fileType as any } : {}),
      success: () => resolve(),
      fail: (err) => {
        toast(fileType ? '无法打开文件' : '文件已保存，打开失败')
        reject(err)
      },
    })
  })
}

/** 文件下载（直链） */
export function download(url: string, name = '下载文件', flag = true) {
  if (flag)
    url = formatUrl(url)

  // #ifdef H5
  downloadH5(url, name)
  // #endif

  // #ifndef H5
  uni.downloadFile({
    url,
    success(res) {
      if (!res.tempFilePath || res.statusCode !== 200) {
        toast('下载失败')
        return
      }
      const ext = getExt(name, url)
      if (IMAGE_EXTS.includes(ext))
        saveImage(res.tempFilePath)
      else if (VIDEO_EXTS.includes(ext))
        saveVideo(res.tempFilePath)
      else
        openDownloadedDoc(res.tempFilePath, name, ext)
    },
    fail: () => toast('下载失败'),
  })
  // #endif
}

function saveImage(filePath: string) {
  uni.saveImageToPhotosAlbum({
    filePath,
    success: () => uni.showToast({ title: '已保存到相册' }),
    fail: () => {
      uni.previewImage({
        urls: [filePath],
        current: filePath,
        fail: () => toast('无法打开图片'),
      })
    },
  })
}

function saveVideo(filePath: string) {
  uni.saveVideoToPhotosAlbum({
    filePath,
    success: () => uni.showToast({ title: '已保存到相册' }),
    fail: () => {
      const previewMedia = (uni as any).previewMedia
      if (typeof previewMedia === 'function') {
        previewMedia({
          sources: [{ url: filePath, type: 'video' }],
          fail: () => toast('无法保存视频'),
        })
        return
      }
      toast('无法保存视频')
    },
  })
}

function openDownloadedDoc(tempPath: string, name: string, ext: string) {
  if (!DOC_EXTS.includes(ext)) {
    toast('当前端不支持打开该文件类型')
    return
  }

  // #ifdef MP-WEIXIN
  // 微信临时文件常无后缀，拷一份带 name 的再打开
  const dir = wx.env?.USER_DATA_PATH
  const fs = wx.getFileSystemManager?.()
  if (dir && fs?.copyFile) {
    const dest = `${dir}/${ensureFileName(name, ext)}`
    fs.copyFile({
      srcPath: tempPath,
      destPath: dest,
      success: () => { openLocalDocument(dest, { fileType: ext }) },
      fail: () => { openLocalDocument(tempPath, { fileType: ext }) },
    })
    return
  }
  // #endif

  openLocalDocument(tempPath, { fileType: ext })
}

// #ifdef H5
function isWeixin() {
  return /micromessenger/i.test(navigator.userAgent || '')
}

function blobToDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = reject
    reader.readAsDataURL(blob)
  })
}

function saveByAnchor(href: string, name: string) {
  const a = document.createElement('a')
  a.href = href
  a.download = name
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

// 微信里 a.download 基本不可用，只能长按存图
function showLongPressImage(src: string) {
  const mask = document.createElement('div')
  mask.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.85);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:24px;box-sizing:border-box'

  const tip = document.createElement('div')
  tip.textContent = '长按图片保存到相册'
  tip.style.cssText = 'color:#fff;font-size:14px;margin-bottom:16px'

  const img = document.createElement('img')
  img.src = src
  img.style.cssText = 'max-width:90%;max-height:70vh;object-fit:contain'

  const btn = document.createElement('div')
  btn.textContent = '关闭'
  btn.style.cssText = 'margin-top:20px;color:rgba(255,255,255,.85);font-size:14px;padding:8px 20px'

  const close = () => mask.remove()
  btn.onclick = close
  mask.onclick = e => e.target === mask && close()

  mask.append(tip, img, btn)
  document.body.appendChild(mask)
}

function downloadH5(url: string, name: string) {
  const ext = getExt(name, url)
  const fileName = ensureFileName(name || '下载文件', ext || 'bin')
  const xhr = new XMLHttpRequest()
  xhr.open('GET', url, true)
  xhr.responseType = 'blob'
  xhr.onload = async () => {
    if (xhr.status !== 200) {
      toast('下载失败')
      return
    }
    const blob = xhr.response as Blob
    const wxH5 = isWeixin()

    if (wxH5 && IMAGE_EXTS.includes(ext)) {
      try {
        showLongPressImage(await blobToDataUrl(blob))
      }
      catch {
        toast('下载失败')
      }
      return
    }

    const objectUrl = URL.createObjectURL(blob)
    if (wxH5 && ext === 'pdf') {
      window.open(objectUrl, '_blank')
      toast('下载请点右上角在浏览器打开')
    }
    else {
      saveByAnchor(objectUrl, fileName)
      if (wxH5)
        toast('若未开始下载，请点右上角在浏览器打开')
    }
    setTimeout(() => URL.revokeObjectURL(objectUrl), wxH5 ? 60000 : 2000)
  }
  xhr.onerror = () => toast('下载失败')
  xhr.send()
}
// #endif

/* ---------- 接口文件流下载 ---------- */

export interface DownloadStreamConfig extends RequestConfig {
  fileName?: string
  mimeType?: string
  openDocument?: boolean
}

export interface FileStreamResponse {
  data: ArrayBuffer
  headers: Record<string, string>
  fileName: string
  mimeType: string
}

const streamDefaults: DownloadStreamConfig = {
  method: 'POST',
  loading: true,
  proxy: true,
  showMessage: true,
  checkAuth: true,
  sharePromise: false,
  joinUrl: false,
  timeout: 60000,
  responseType: 'arraybuffer',
  openDocument: true,
  fileName: '下载文件.xlsx',
}

function parseFileNameFromDisposition(disposition = '') {
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i)
  if (utf8Match?.[1])
    return decodeURIComponent(utf8Match[1])
  const match = disposition.match(/filename="?([^";]+)"?/i)
  return match?.[1] ? decodeURIComponent(match[1]) : ''
}

function resolveMime(fileName: string, contentType = '') {
  const ext = fileName.slice(fileName.lastIndexOf('.')).toLowerCase()
  return contentType.split(';')[0] || EXT_MIME_MAP[ext] || 'application/octet-stream'
}

function tryParseJsonError(arrayBuffer: ArrayBuffer) {
  try {
    const text = new TextDecoder('utf-8').decode(arrayBuffer.slice(0, Math.min(arrayBuffer.byteLength, 2048)))
    if (!text.trim().startsWith('{'))
      return null
    const json = JSON.parse(text)
    if (json && (json.code !== undefined || json.message))
      return json
  }
  catch { /* ignore */ }
  return null
}

function rejectIfBusinessError(arrayBuffer: ArrayBuffer, contentType: string, showMessage: boolean) {
  const isJson = contentType.includes('application/json') || contentType.includes('text/json')
  const json = tryParseJsonError(arrayBuffer)
  if (!json)
    return null
  const code = json.code == 200 ? 0 : json.code
  // 明确 JSON 响应，或二进制里夹了业务错误体
  if (isJson || (code !== undefined && code !== 0 && code !== 200)) {
    if (code === 0 || code === undefined)
      return null
    const message = json.message || '文件下载失败'
    if (showMessage)
      toast(message)
    return { code, message, data: json }
  }
  return null
}

/** 请求接口文件流（ArrayBuffer），复用 useRequest 鉴权 / loading / 失败提示 */
export async function requestFileStream(
  path: string,
  data: Record<string, any> = {},
  config: DownloadStreamConfig = {},
): Promise<FileStreamResponse> {
  const cfg = { ...streamDefaults, ...config, responseType: 'arraybuffer' as const, sharePromise: false }
  const method = (cfg.method || 'POST').toUpperCase()

  const res = await useRequest<ArrayBuffer>(method, path, data, cfg)
  const headers = res.headers || {}
  const arrayBuffer = res.data
  const contentType = headers['content-type'] || ''

  const bizErr = rejectIfBusinessError(arrayBuffer, contentType, cfg.showMessage !== false)
  if (bizErr)
    return Promise.reject(bizErr)

  let fileName = cfg.fileName || '下载文件.xlsx'
  if (!config.fileName) {
    const parsedName = parseFileNameFromDisposition(headers['content-disposition'])
    if (parsedName)
      fileName = parsedName
  }
  const mimeType = cfg.mimeType || resolveMime(fileName, contentType)
  fileName = ensureFileName(fileName, mimeType)

  return { data: arrayBuffer, headers, fileName, mimeType }
}

function saveStreamBuffer(arrayBuffer: ArrayBuffer, fileName: string, mimeType: string, openDocument: boolean) {
  // #ifdef H5
  const blob = new Blob([arrayBuffer], { type: mimeType })
  const url = URL.createObjectURL(blob)
  saveByAnchor(url, fileName)
  setTimeout(() => URL.revokeObjectURL(url), 2000)
  return Promise.resolve()
  // #endif

  // #ifdef MP-WEIXIN
  return new Promise<void>((resolve, reject) => {
    const dir = wx.env?.USER_DATA_PATH
    const fs = wx.getFileSystemManager?.()
    if (!dir || !fs?.writeFile) {
      toast('文件保存失败')
      reject(new Error('fs unavailable'))
      return
    }
    const safeName = ensureFileName(fileName)
    const filePath = `${dir}/${Date.now()}_${safeName}`
    fs.writeFile({
      filePath,
      data: arrayBuffer,
      success: () => openLocalDocument(filePath, { open: openDocument }).then(resolve).catch(reject),
      fail: (err: unknown) => {
        toast('文件保存失败')
        reject(err)
      },
    })
  })
  // #endif

  // #ifdef APP
  return new Promise<void>((resolve, reject) => {
    const name = `${Date.now()}_${ensureFileName(fileName)}`
    plus.io.resolveLocalFileSystemURL('_doc/', (entry) => {
      entry.getFile(name, { create: true }, (fileEntry: any) => {
        fileEntry.createWriter((writer: any) => {
          writer.onwriteend = () => {
            openLocalDocument(fileEntry.toLocalURL(), { open: openDocument }).then(resolve).catch(reject)
          }
          writer.onerror = (err: unknown) => {
            toast('文件保存失败')
            reject(err)
          }
          writer.write(new Blob([arrayBuffer]) as unknown as string)
        }, reject)
      }, reject)
    }, reject)
  })
  // #endif

  return Promise.reject(new Error('unsupported platform'))
}

/** 请求文件流并保存 / 打开 */
export async function downloadFileStream(
  path: string,
  data: Record<string, any> = {},
  config: DownloadStreamConfig = {},
) {
  const { data: arrayBuffer, fileName, mimeType } = await requestFileStream(path, data, config)
  await saveStreamBuffer(arrayBuffer, fileName, mimeType, config.openDocument !== false)
  return { fileName, mimeType }
}

export const downloadFileStreamGet = (
  path: string,
  data: Record<string, any> = {},
  config: DownloadStreamConfig = {},
) => downloadFileStream(path, data, { ...config, method: 'GET' })

export const downloadFileStreamPost = (
  path: string,
  data: Record<string, any> = {},
  config: DownloadStreamConfig = {},
) => downloadFileStream(path, data, { ...config, method: 'POST' })
