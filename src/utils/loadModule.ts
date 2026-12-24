/**
 * 跨分包异步加载 JS 模块（多端兼容）
 *
 * 微信：`require.async`；H5 / App：`import.meta.glob` 按 path 取 loader。
 * 优先把能力沉到分包组件里（配合 placeholder 插件）；只有纯工具必须在包外直接调时，才用本方法。
 *
 * @example
 * ```ts
 * const { compressSingle } = await loadModule('@/pages-shared-core/utils/compress')
 * await compressSingle(file)
 * ```
 */

const moduleCache = new Map<string, Promise<any>>()

// #ifndef MP-WEIXIN
/** 通配所有 `pages-*` 分包，新增分包无需改这里 */
const h5Loaders = import.meta.glob('@/pages-*/**/*.{ts,js}') as Record<
  string,
  () => Promise<Record<string, any>>
>
// #endif

/** 归一成 `pages-xxx/utils/foo`（无 `@/`、无后缀） */
function toModuleId(path: string) {
  let p = path.trim().replace(/\\/g, '/')
  if (p.startsWith('@/'))
    p = p.slice(2)
  else if (p.startsWith('/src/'))
    p = p.slice(5)
  else if (p.startsWith('src/'))
    p = p.slice(4)
  else if (p.startsWith('/'))
    p = p.slice(1)
  return p.replace(/\.(js|ts)$/, '')
}

function toMpPath(id: string) {
  return `/${id}.js`
}

// #ifndef MP-WEIXIN
function resolveH5Loader(id: string) {
  for (const [key, loader] of Object.entries(h5Loaders)) {
    const normalized = key
      .replace(/\\/g, '/')
      .replace(/^@\//, '')
      .replace(/^\/src\//, '')
      .replace(/^src\//, '')
      .replace(/^\//, '')
      .replace(/\.(js|ts)$/, '')
    if (normalized === id)
      return loader
  }
}
// #endif

/**
 * @param path 模块路径，`@/pages-xxx/...` 或 `/pages-xxx/...` 均可
 */
export function loadModule<T extends Record<string, any> = Record<string, any>>(
  path: string,
): Promise<T> {
  const id = toModuleId(path)
  const cacheKey = toMpPath(id)
  const cached = moduleCache.get(cacheKey)
  if (cached)
    return cached as Promise<T>

  let task: Promise<T>

  // #ifdef MP-WEIXIN
  task = new Promise<T>((resolve, reject) => {
    // @ts-expect-error 微信分包异步化 API（基础库 >= 2.11.2）
    require.async(cacheKey)
      .then((mod: T) => resolve(mod))
      .catch((err: { errMsg?: string } | Error) => {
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
  const loader = resolveH5Loader(id)
  if (!loader)
    task = Promise.reject(new Error(`loadModule: module not found: ${path}`))
  else
    task = loader() as Promise<T>
  // #endif

  moduleCache.set(cacheKey, task)
  task.catch(() => {
    moduleCache.delete(cacheKey)
  })
  return task
}

/** 清除模块缓存（失败重试 / 测试） */
export function clearModuleCache(path?: string) {
  if (!path) {
    moduleCache.clear()
    return
  }
  moduleCache.delete(toMpPath(toModuleId(path)))
}
