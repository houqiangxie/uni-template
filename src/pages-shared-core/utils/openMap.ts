export type MapPoint = {
  latitude: number
  longitude: number
  name?: string
}

export type MapMode = 'drive' | 'bus' | 'walk' | 'bike'

export type RoutePlanOptions = {
  origin?: MapPoint
  destination: MapPoint
  mode?: MapMode
}

export type NavigationOptions = {
  destination: MapPoint
}

type CoordType = 'gcj02' | 'wgs84' | 'bd09'
type MapVendor = 'baidu' | 'amap' | 'qq' | 'apple'

const MAP_LABELS: Record<MapVendor, string> = {
  baidu: '百度地图',
  amap: '高德地图',
  qq: '腾讯地图',
  apple: 'Apple地图',
}

const BD_MODE: Record<MapMode, string> = {
  drive: 'driving',
  bus: 'transit',
  walk: 'walking',
  bike: 'riding',
}

const AMAP_MODE: Record<MapMode, number> = {
  drive: 0,
  bus: 1,
  walk: 2,
  bike: 3,
}

const APPLE_MODE: Record<MapMode, string> = {
  drive: 'd',
  bus: 'r',
  walk: 'w',
  bike: 'w',
}

function isWeChatBrowser() {
  // #ifdef H5
  return /micromessenger/i.test(navigator.userAgent || '')
  // #endif
  // #ifndef H5
  return false
  // #endif
}

function normalizeCoord(point: MapPoint, type: CoordType): MapPoint {
  const t = type.toLowerCase() as CoordType
  if (t === 'wgs84') {
    const c = gcjEncrypt(point.latitude, point.longitude)
    return { ...point, latitude: c.lat, longitude: c.lon }
  }
  if (t === 'bd09') {
    const c = bdDecrypt(point.latitude, point.longitude)
    return { ...point, latitude: c.lat, longitude: c.lon }
  }
  return { ...point }
}

function getInstalledMaps(): MapVendor[] {
  // #ifdef APP
  const hasBaidu = !!plus.runtime.isApplicationExist?.({ pname: 'com.baidu.BaiduMap', action: 'baidumap://' })
  const hasAmap = !!plus.runtime.isApplicationExist?.({ pname: 'com.autonavi.minimap', action: 'iosamap://' })
  const list: MapVendor[] = []
  if (hasBaidu)
    list.push('baidu')
  if (hasAmap)
    list.push('amap')
  list.push('qq')
  return list
  // #endif
  // #ifndef APP
  return ['baidu', 'amap', 'qq']
  // #endif
}

function buildUrls(
  origin: MapPoint | undefined,
  destination: MapPoint,
  mode: MapMode,
  platform: 'android' | 'ios',
) {
  const from = origin?.name || '起点'
  const to = destination.name || '终点'
  const { latitude: dLat, longitude: dLng } = destination
  const oLat = origin?.latitude
  const oLng = origin?.longitude
  const bdMode = BD_MODE[mode]
  const amapMode = AMAP_MODE[mode]
  const appleMode = APPLE_MODE[mode]

  const baiduApp = origin
    ? `baidumap://map/direction?origin=name:${from}|latlng:${oLat},${oLng}&destination=name:${to}|latlng:${dLat},${dLng}&coord_type=gcj02&mode=${bdMode}&src=uniapp`
    : platform === 'android'
      ? `baidumap://map/navi?location=${dLat},${dLng}&query=${to}&coord_type=gcj02&src=uniapp`
      : `baidumap://map/direction?origin=我的位置&destination=name:${to}|latlng:${dLat},${dLng}&coord_type=gcj02&mode=${bdMode}&src=uniapp`

  const baiduWeb = `http://api.map.baidu.com/marker?location=${dLat},${dLng}&title=${encodeURIComponent(to)}&content=${encodeURIComponent(to)}&output=html&src=webapp.baidu.openAPIdemo`

  const amapScheme = platform === 'ios' ? 'iosamap' : 'amapuri'
  const amapApp = origin
    ? `${amapScheme}://route/plan/?sourceApplication=uniapp&slat=${oLat}&slon=${oLng}&sname=${encodeURIComponent(from)}&dlat=${dLat}&dlon=${dLng}&dname=${encodeURIComponent(to)}&t=${amapMode}`
    : platform === 'android'
      ? `androidamap://navi?sourceApplication=uniapp&lat=${dLat}&lon=${dLng}&poiname=${encodeURIComponent(to)}&dev=1`
      : `iosamap://navi?sourceApplication=uniapp&lat=${dLat}&lon=${dLng}&poiname=${encodeURIComponent(to)}&dev=1`

  const amapWeb = `https://uri.amap.com/marker?position=${dLng},${dLat}&name=${encodeURIComponent(to)}&src=mypage&coordinate=gaode&callnative=0`

  const qqApp = origin
    ? `qqmap://map/routeplan?type=${mode}&from=${encodeURIComponent(from)}&fromcoord=${oLat},${oLng}&to=${encodeURIComponent(to)}&tocoord=${dLat},${dLng}`
    : `qqmap://map/routeplan?type=${mode === 'drive' ? 'drive' : mode}&to=${encodeURIComponent(to)}&tocoord=${dLat},${dLng}`

  const qqWeb = origin
    ? `https://apis.map.qq.com/uri/v1/routeplan?type=${mode}&from=${encodeURIComponent(from)}&fromcoord=${oLat},${oLng}&to=${encodeURIComponent(to)}&tocoord=${dLat},${dLng}&policy=1`
    : `https://apis.map.qq.com/uri/v1/routeplan?type=${mode}&to=${encodeURIComponent(to)}&tocoord=${dLat},${dLng}&policy=1`

  const apple = origin
    ? `http://maps.apple.com/?saddr=${oLat},${oLng}&daddr=${dLat},${dLng}&dirflg=${appleMode}`
    : `http://maps.apple.com/?daddr=${dLat},${dLng}&dirflg=${appleMode}`

  return {
    baidu: { app: baiduApp, web: baiduWeb },
    amap: { app: amapApp, web: amapWeb },
    qq: { app: qqApp, web: qqWeb },
    apple: { app: apple, web: apple },
  }
}

function openAppUrl(url: string) {
  // #ifdef APP
  plus.runtime.openURL(encodeURI(`${url}&time=${Date.now()}`))
  // #endif
}

/** 微信内无法唤起地图 App，遮罩引导「··· → 在浏览器打开」 */
function showWeChatOpenBrowserGuide(webUrl = '') {
  // #ifdef H5
  const exist = document.getElementById('uni-wx-open-browser-guide')
  if (exist)
    exist.remove()

  const mask = document.createElement('div')
  mask.id = 'uni-wx-open-browser-guide'
  mask.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.72);box-sizing:border-box;padding:24px;display:flex;flex-direction:column;align-items:center;justify-content:center'

  const arrow = document.createElement('div')
  arrow.textContent = '↗'
  arrow.style.cssText = 'position:absolute;top:12px;right:28px;color:#fff;font-size:36px;line-height:1;font-weight:600'

  const tip = document.createElement('div')
  tip.style.cssText = 'color:#fff;font-size:16px;line-height:1.6;text-align:center;max-width:280px'
  tip.innerHTML = '请点击右上角 <b>···</b><br/>选择「在浏览器中打开」<br/>即可使用地图 App 导航'

  const close = () => mask.remove()

  const btn = document.createElement('div')
  if (webUrl) {
    btn.textContent = '先用网页版'
    btn.style.cssText = 'margin-top:28px;padding:10px 28px;border:1px solid rgba(255,255,255,.55);border-radius:4px;color:#fff;font-size:14px'
    btn.onclick = (e) => {
      e.stopPropagation()
      close()
      window.location.href = encodeURI(webUrl)
    }
  }
  else {
    btn.textContent = '我知道了'
    btn.style.cssText = 'margin-top:28px;color:rgba(255,255,255,.85);font-size:14px;padding:8px 20px'
    btn.onclick = (e) => {
      e.stopPropagation()
      close()
    }
  }

  mask.onclick = e => e.target === mask && close()
  mask.append(arrow, tip, btn)
  document.body.appendChild(mask)
  // #endif
}

function openH5Url(appUrl: string, webUrl = '') {
  // #ifdef H5
  if (isWeChatBrowser()) {
    showWeChatOpenBrowserGuide(webUrl)
    return
  }

  const stamped = `${appUrl}${appUrl.includes('?') ? '&' : '?'}time=${Date.now()}`
  window.location.href = encodeURI(stamped)
  if (!webUrl)
    return

  const start = Date.now()
  const timer = setTimeout(() => {
    if (Date.now() - start < 2000)
      return
    const doc = document as Document & { webkitHidden?: boolean }
    if (!(doc.hidden || doc.webkitHidden))
      window.location.href = encodeURI(webUrl)
  }, 2000)

  document.addEventListener('visibilitychange', () => {
    const doc = document as Document & { webkitHidden?: boolean }
    if (doc.hidden || doc.webkitHidden)
      clearTimeout(timer)
  })
  // #endif
}

function pickAndOpen(
  urls: ReturnType<typeof buildUrls>,
  platform: 'android' | 'ios',
  title?: string,
) {
  const installed = getInstalledMaps()
  const vendors: MapVendor[] = platform === 'ios' ? [...installed, 'apple'] : installed

  // #ifdef APP
  plus.nativeUI?.actionSheet(
    {
      title: '选择导航',
      cancel: '取消',
      buttons: vendors.map(v => ({ title: MAP_LABELS[v] })),
    },
    (res) => {
      const vendor = vendors[res.index - 1]
      if (!vendor)
        return
      openAppUrl(urls[vendor].app)
    },
  )
  return
  // #endif

  // #ifndef APP
  uni.showActionSheet({
    title: title || '选择导航',
    itemList: vendors.map(v => MAP_LABELS[v]),
    success: (res) => {
      const vendor = vendors[res.tapIndex]
      if (!vendor)
        return
      openH5Url(urls[vendor].app, urls[vendor].web)
    },
  })
  // #endif
}

function openByPlatform(origin: MapPoint | undefined, destination: MapPoint, mode: MapMode) {
  // #ifdef MP
  uni.openLocation({
    latitude: destination.latitude,
    longitude: destination.longitude,
    name: destination.name || '',
  })
  return
  // #endif

  // #ifndef MP
  const platform = uni.getSystemInfoSync().platform
  if (platform !== 'android' && platform !== 'ios')
    return
  const urls = buildUrls(origin, destination, mode, platform)
  pickAndOpen(urls, platform, destination.name)
  // #endif
}

/** 路径规划（可带起点） */
export function routePlanMap(options: RoutePlanOptions, type: CoordType = 'gcj02') {
  if (!options?.destination?.latitude || !options?.destination?.longitude) {
    uni.showToast({ title: '缺少坐标信息', icon: 'none' })
    return
  }
  const mode = options.mode || 'drive'
  const destination = normalizeCoord(options.destination, type)
  const origin = options.origin ? normalizeCoord(options.origin, type) : undefined
  openByPlatform(origin, destination, mode)
}

/** 导航到终点 */
export function navigationMap(options: NavigationOptions, type: CoordType = 'gcj02') {
  if (!options?.destination?.latitude || !options?.destination?.longitude) {
    uni.showToast({ title: '缺少坐标信息', icon: 'none' })
    return
  }
  const destination = normalizeCoord(options.destination, type)
  openByPlatform(undefined, destination, 'drive')
}

/* ---------- 坐标转换 ---------- */

const PI = 3.14159265358979324
const X_PI = (PI * 3000.0) / 180.0

function outOfChina(lat: number, lon: number) {
  return lon < 72.004 || lon > 137.8347 || lat < 0.8293 || lat > 55.8271
}

function transformLat(x: number, y: number) {
  let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x))
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0
  ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0
  ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0
  return ret
}

function transformLon(x: number, y: number) {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x))
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0
  ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0
  ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0
  return ret
}

function delta(lat: number, lon: number) {
  const a = 6378245.0
  const ee = 0.00669342162296594323
  let dLat = transformLat(lon - 105.0, lat - 35.0)
  let dLon = transformLon(lon - 105.0, lat - 35.0)
  const radLat = (lat / 180.0) * PI
  let magic = Math.sin(radLat)
  magic = 1 - ee * magic * magic
  const sqrtMagic = Math.sqrt(magic)
  dLat = (dLat * 180.0) / (((a * (1 - ee)) / (magic * sqrtMagic)) * PI)
  dLon = (dLon * 180.0) / ((a / sqrtMagic) * Math.cos(radLat) * PI)
  return { lat: dLat, lon: dLon }
}

function gcjEncrypt(wgsLat: number, wgsLon: number) {
  if (outOfChina(wgsLat, wgsLon))
    return { lat: wgsLat, lon: wgsLon }
  const d = delta(wgsLat, wgsLon)
  return { lat: wgsLat + d.lat, lon: wgsLon + d.lon }
}

function bdDecrypt(bdLat: number, bdLon: number) {
  const x = bdLon - 0.0065
  const y = bdLat - 0.006
  const z = Math.sqrt(x * x + y * y) - 0.00002 * Math.sin(y * X_PI)
  const theta = Math.atan2(y, x) - 0.000003 * Math.cos(x * X_PI)
  return { lat: z * Math.sin(theta), lon: z * Math.cos(theta) }
}
