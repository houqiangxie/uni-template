/** 业务侧填入微信长期订阅模板 ID */
export const DEFAULT_SUBSCRIBE_TMPL_IDS: string[] = [
  // 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
]

export type UseSubscribeMessageOptions = {
  tmplIds?: string[]
  autoCheckOnShow?: boolean
}

type StatusValue = 'none' | 'partial' | 'all'

function toIds(raw: unknown): string[] {
  if (!Array.isArray(raw))
    return []
  return raw.map(id => String(id || '').trim()).filter(Boolean)
}

function statusOf(accepted: string[], all: string[]): StatusValue {
  if (!all.length || !accepted.length)
    return 'none'
  return all.every(id => accepted.includes(id)) ? 'all' : 'partial'
}

export function wxLoginCode(): Promise<string> {
  return new Promise((resolve) => {
    // #ifdef MP-WEIXIN
    uni.login({
      provider: 'weixin',
      success: res => resolve(res.code || ''),
      fail: () => resolve(''),
    })
    // #endif
    // #ifndef MP-WEIXIN
    resolve('')
    // #endif
  })
}

/** accept / blocked(reject|ban|总开关关) / unset(可弹窗) */
async function wxSubDetail(ids: string[]) {
  const empty = { mainSwitch: true, accepted: [] as string[], blocked: [] as string[], unset: [] as string[] }
  if (!ids.length)
    return empty

  return new Promise<typeof empty>((resolve) => {
    // #ifdef MP-WEIXIN
    uni.getSetting({
      withSubscriptions: true,
      success: (res) => {
        const mainSwitch = res.subscriptionsSetting?.mainSwitch !== false
        const map = (res.subscriptionsSetting?.itemSettings || {}) as Record<string, string>
        if (!mainSwitch) {
          resolve({ mainSwitch: false, accepted: [], blocked: [...ids], unset: [] })
          return
        }
        const accepted: string[] = []
        const blocked: string[] = []
        const unset: string[] = []
        for (const id of ids) {
          const v = map[id]
          if (v === 'accept')
            accepted.push(id)
          else if (v === 'reject' || v === 'ban')
            blocked.push(id)
          else
            unset.push(id)
        }
        resolve({ mainSwitch: true, accepted, blocked, unset })
      },
      fail: () => resolve({ ...empty, unset: [...ids] }),
    })
    // #endif
    // #ifndef MP-WEIXIN
    resolve({ ...empty, unset: [...ids] })
    // #endif
  })
}

function goSetting(content: string, done?: () => void) {
  uni.showModal({
    title: '提示',
    content,
    confirmText: '去设置',
    success: (res) => {
      if (res.confirm)
        uni.openSetting({ withSubscriptions: true, complete: () => done?.() })
    },
  })
}

function requestWx(ids: string[]): Promise<string[]> {
  const list = ids.filter(Boolean).slice(0, 3)
  if (!list.length)
    return Promise.resolve([])
  return new Promise((resolve) => {
    uni.requestSubscribeMessage({
      tmplIds: list,
      success: res => resolve(list.filter(id => res[id] === 'accept')),
      fail: (err) => {
        if (err?.errCode === 20004 || err?.errMsg?.includes('reject'))
          goSetting('订阅消息已关闭，请在设置中开启')
        else
          uni.showToast({ title: '订阅失败，请稍后重试', icon: 'none' })
        resolve([])
      },
    })
  })
}

export function useSubscribeMessage(options: UseSubscribeMessageOptions = {}) {
  const remoteTmplIds = ref<string[]>([])
  const tmplIds = computed(() =>
    options.tmplIds !== undefined ? toIds(options.tmplIds) : remoteTmplIds.value,
  )
  const subscribeStatus = ref<StatusValue>('none')
  const pendingTmplIds = ref<string[]>([])
  const acceptedIds = ref<string[]>([])

  const showSubscribeEntry = computed(() => tmplIds.value.length > 0 && subscribeStatus.value !== 'all')
  const showCancelEntry = computed(() => tmplIds.value.length > 0 && subscribeStatus.value !== 'none')
  const subscribeTitle = computed(() =>
    subscribeStatus.value === 'partial' ? '继续订阅' : '订阅消息',
  )

  function applyAccepted(list: string[]) {
    acceptedIds.value = list
    pendingTmplIds.value = tmplIds.value.filter(id => !list.includes(id))
    subscribeStatus.value = statusOf(list, tmplIds.value)
  }

  async function checkSubscribeStatus() {
    if (options.tmplIds === undefined && !remoteTmplIds.value.length)
      remoteTmplIds.value = [...DEFAULT_SUBSCRIBE_TMPL_IDS]
    const ids = tmplIds.value
    if (!ids.length)
      return applyAccepted([])
    applyAccepted((await wxSubDetail(ids)).accepted)
  }

  function reportSave(ids: string[]) {
    if (!ids.length)
      return
    applyAccepted([...new Set([...acceptedIds.value, ...ids])])
  }

  async function requestSubscribe(idsInput?: string[]) {
    const ids = (idsInput || pendingTmplIds.value).filter(Boolean).slice(0, 3)
    if (!ids.length) {
      await checkSubscribeStatus()
      return uni.showToast({
        title: subscribeStatus.value === 'all' ? '已全部订阅' : '请重新点击订阅',
        icon: 'none',
      })
    }

    const detail = await wxSubDetail(ids)
    if (!detail.mainSwitch || detail.blocked.length)
      return goSetting('订阅消息已关闭，请在设置中开启', checkSubscribeStatus)

    const toRequest = detail.unset.slice(0, 3)
    if (!toRequest.length) {
      if (detail.accepted.length) {
        await reportSave(detail.accepted)
        uni.showToast({ title: '订阅成功', icon: 'success' })
      }
      return checkSubscribeStatus()
    }

    const accepted = await requestWx(toRequest)
    if (!accepted.length) {
      const after = await wxSubDetail(ids)
      if (!after.mainSwitch || after.blocked.length)
        return goSetting('订阅消息已关闭，请在设置中开启', checkSubscribeStatus)
      uni.showToast({ title: '未完成订阅授权', icon: 'none' })
      return checkSubscribeStatus()
    }

    uni.showToast({
      title: accepted.length === toRequest.length
        ? '订阅成功'
        : `已订阅 ${accepted.length}/${toRequest.length} 项`,
      icon: accepted.length === toRequest.length ? 'success' : 'none',
    })
    await reportSave([...new Set([...detail.accepted, ...accepted])])
    await checkSubscribeStatus()
  }

  function handleSubscribe() {
    // #ifdef MP-WEIXIN
    if (!tmplIds.value.length)
      return uni.showToast({ title: '暂无订阅模板', icon: 'none' })
    requestSubscribe(pendingTmplIds.value.slice(0, 3))
    // #endif
    // #ifndef MP-WEIXIN
    uni.showToast({ title: '请在微信小程序中操作', icon: 'none' })
    // #endif
  }

  async function handleCancelSubscribe() {
    // #ifdef MP-WEIXIN
    const ids = tmplIds.value
    if (!ids.length)
      return
    const detail = await wxSubDetail(ids)
    const canManageInSetting = !detail.mainSwitch || detail.accepted.length > 0 || detail.blocked.length > 0
    if (!canManageInSetting)
      return requestSubscribe(detail.unset.slice(0, 3))
    goSetting('请在设置页关闭对应订阅消息', checkSubscribeStatus)
    // #endif
    // #ifndef MP-WEIXIN
    uni.showToast({ title: '请在微信小程序中操作', icon: 'none' })
    // #endif
  }

  // #ifdef MP-WEIXIN
  checkSubscribeStatus()
  if (options.autoCheckOnShow !== false)
    onShow(checkSubscribeStatus)
  // #endif

  return {
    tmplIds,
    subscribeStatus,
    showSubscribeEntry,
    showCancelEntry,
    subscribeTitle,
    checkSubscribeStatus,
    handleSubscribe,
    handleCancelSubscribe,
  }
}
