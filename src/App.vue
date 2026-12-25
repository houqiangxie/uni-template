<template>
</template>

<script setup lang="ts">
import { useDialog, useNotify, useToast } from '@wot-ui/ui'
import {
  installTrackScopeGuard,
  onTrackAppHide,
  onTrackAppShow,
  restoreTrackIfNeeded,
} from '@/composables/useTrackLocation'
import { runColdStartGuard, setLaunchOptions } from './router'

uni.$toast = useToast()
uni.$notify = useNotify()
uni.$dialog = useDialog()

onLaunch((options) => {
  setLaunchOptions(options)
  installTrackScopeGuard()
  setTimeout(() => restoreTrackIfNeeded(), 600)
})

/** H5 刷新 / App 冷启动：onLaunch 时页面栈可能未就绪，在首个 onShow 补执行守卫 */
onShow(async () => {
  runColdStartGuard()
  await onTrackAppShow()
})

onHide(() => {
  onTrackAppHide()
})
</script>

<style lang="scss">
@import './styles/main.scss';
</style>
