/**
 * 跨分包异步加载 JS 模块（多端兼容）
 *
 * 微信限制：主包 / 分包 A 不能同步 require 分包 B 的 JS，需「分包异步化」`require.async`。
 * H5 / App 无此限制，走动态 `import()`，便于 Vite 拆 chunk。
 *
 * 优先把能力沉到分包组件里（配合 placeholder 插件）；只有纯工具必须在包外直接调时，才用本方法。
 *
 * @example
 * ```ts
 * const { compressSingle } = await loadModule(
 *   () => import('@/pages-shared-core/utils/compress'),
 *   '/pages-shared-core/utils/compress',
 * )
 * await compressSingle(file)
 * ```
 */

const moduleCache = new Map<string, Promise<any>>()

/** 微信 require.async：统一成小程序根绝对路径，并补 `.js` */
function normalizeMpPath(path: string) {
  let p = path.trim().replace(/\\/g, '/')
  if (!p.startsWith('/'))
    p = `/${p}`
  if (p.endsWith('.ts'))
    p = `${p.slice(0, -3)}.js`
  else if (!p.endsWith('.js'))
    p = `${p}.js`
  return p
}

/**
 * @param importer H5 / App 用的动态 import 工厂（路径用 `@/`，便于 Vite 静态分析）
 * @param mpPath 微信小程序路径，建议绝对分包路径，如 `/pages-shared-core/utils/foo`
 */
export function loadModule<T extends Record<string, any> = Record<string, any>>(
  importer: () => Promise<T>,
  mpPath: string,
): Promise<T> {
  const cacheKey = normalizeMpPath(mpPath)
  const cached = moduleCache.get(cacheKey)
  if (cached)
    return cached as Promise<T>

  let task: Promise<T>

  // #ifdef MP-WEIXIN
  task = new Promise<T>((resolve, reject) => {
    // @ts-expect-error 微信分包异步化 API（基础库 >= 2.11.2）
    require.async(cacheKey)
      .then((mod: T) => resolve(mod))
      .catch((err: { mod?: string, errMsg?: string } | Error) => {
        const msg = err && typeof err === 'object' && 'errMsg' in err
          ? String(err.errMsg || '')
          : err instanceof Error
            ? err.message
            : `loadModule failed: ${cacheKey}`
        reject(new Error(msg || `loadModule failed: ${cacheKey}`))
      })
  })
  // #endif

  // #ifndef MP-WEIXIN
  task = importer()
  // #endif

  moduleCache.set(cacheKey, task)
  task.catch(() => {
    moduleCache.delete(cacheKey)
  })
  return task
}

/** 清除模块缓存（失败重试 / 测试） */
export function clearModuleCache(mpPath?: string) {
  if (!mpPath) {
    moduleCache.clear()
    return
  }
  moduleCache.delete(normalizeMpPath(mpPath))
}
