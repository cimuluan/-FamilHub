<template>
  <transition name="slide-up">
    <div v-if="tasks.length" class="transfer-panel">
      <div class="panel-header">
        <span class="panel-title">
          <el-icon v-if="isBusy" class="spin-icon"><Loading /></el-icon>
          <el-icon v-else-if="hasFailed" color="var(--danger)" size="18"><CircleCloseFilled /></el-icon>
          <el-icon v-else color="var(--success)" size="18"><CircleCheckFilled /></el-icon>
          {{ titleText }}
        </span>
        <el-button v-if="!isBusy" text size="small" @click="$emit('clear')">关闭</el-button>
      </div>
      <div v-if="isBusy" class="panel-warn">请勿退出 · 请勿切换页面，退出将导致传输中断</div>
      <div v-if="tasks.length > 1" class="panel-overall">
        <span class="overall-label">总进度 {{ overallPercentage }}%</span>
        <el-progress :percentage="overallPercentage" :stroke-width="8" :show-text="false" />
      </div>
      <div class="task-list">
        <div v-for="t in tasks" :key="t.uid" class="task-item">
          <div class="task-row">
            <el-icon size="13" class="kind-icon" :color="t.kind === 'upload' ? 'var(--family-primary)' : 'var(--success)'">
              <Upload v-if="t.kind === 'upload'" />
              <Download v-else />
            </el-icon>
            <span class="task-name" :title="t.name">{{ t.name }}</span>
            <span class="task-size">{{ taskSizeText(t) }}</span>
            <span class="task-status" :class="t.status">
              {{ t.status === 'success' ? '完成' : t.status === 'error' ? '失败' : t.percentage + '%' }}
            </span>
            <el-button
              v-if="t.cancellable && t.status === 'uploading'"
              text size="small" type="danger" class="task-cancel"
              title="取消并清理已缓存的数据" @click="$emit('cancel', t.uid)"
            >
              取消
            </el-button>
          </div>
          <el-progress
            :percentage="t.percentage"
            :stroke-width="6"
            :show-text="false"
            :status="t.status === 'error' ? 'exception' : t.status === 'success' ? 'success' : undefined"
          />
        </div>
      </div>
    </div>
  </transition>
</template>

<script setup>
import { computed } from 'vue'
import { Loading, CircleCheckFilled, CircleCloseFilled, Upload, Download } from '@element-plus/icons-vue'

const props = defineProps({
  tasks: { type: Array, default: () => [] },
  isBusy: { type: Boolean, default: false },
  hasFailed: { type: Boolean, default: false },
  overallPercentage: { type: Number, default: 0 },
  uploadingCount: { type: Number, default: 0 },
  downloadingCount: { type: Number, default: 0 }
})

defineEmits(['clear', 'cancel'])

const titleText = computed(() => {
  if (props.isBusy) {
    const parts = []
    if (props.uploadingCount) parts.push(`上传 ${props.uploadingCount}`)
    if (props.downloadingCount) parts.push(`下载 ${props.downloadingCount}`)
    return `正在传输（${parts.join(' · ')}），请勿关闭或刷新页面`
  }
  return props.hasFailed ? '传输结束（部分失败）' : '全部传输完成'
})

// 下载中显示「已下载 / 总量」，其余情况只显示总量
const taskSizeText = (t) => {
  if (!t.size) return ''
  if (t.kind === 'download' && t.status === 'uploading' && t.received) {
    return `${formatSize(t.received)} / ${formatSize(t.size)}`
  }
  return formatSize(t.size)
}

const formatSize = (bytes = 0) => {
  if (!bytes) return ''
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let n = bytes
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024
    i++
  }
  return `${n >= 100 ? Math.round(n) : n.toFixed(1)} ${units[i]}`
}
</script>

<style scoped lang="scss">
.transfer-panel {
  position: fixed; right: 20px; bottom: 20px; z-index: 2000;
  width: 360px; max-width: calc(100vw - 32px);
  background: var(--bg-elevated); border-radius: var(--radius-md); padding: 14px 16px;
  box-shadow: var(--shadow-3);
  .panel-header {
    display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px;
    .panel-title { display: flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 600; color: var(--text-1); }
  }
  .panel-warn { font-size: 12px; color: var(--accent-warm); background: var(--el-color-warning-light-9); border-radius: 6px; padding: 4px 8px; margin: 6px 0; }
  .panel-overall {
    display: flex; align-items: center; gap: 10px; margin-bottom: 8px;
    .overall-label { font-size: 12px; color: var(--text-2); white-space: nowrap; }
    .el-progress { flex: 1; }
  }
  .task-list { max-height: 240px; overflow-y: auto; }
  .task-item {
    padding: 6px 0; border-bottom: 1px dashed var(--bg-subtle);
    &:last-child { border-bottom: none; }
  }
  .task-row {
    display: flex; align-items: center; gap: 8px; margin-bottom: 4px;
    .kind-icon { flex-shrink: 0; }
    .task-name { flex: 1; font-size: 12px; color: var(--text-1); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .task-size { font-size: 11px; color: var(--text-3); white-space: nowrap; }
    .task-cancel { flex-shrink: 0; padding: 0 2px; height: 18px; font-size: 11px; }
    .task-status {
      font-size: 12px; font-weight: 600; white-space: nowrap; min-width: 38px; text-align: right;
      &.uploading { color: var(--family-primary); }
      &.success { color: var(--success); }
      &.error { color: var(--danger); }
    }
  }
}
.spin-icon { animation: rotating 1.2s linear infinite; color: var(--family-primary); }
@keyframes rotating {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
.slide-up-enter-active, .slide-up-leave-active { transition: all 0.3s ease; }
.slide-up-enter-from, .slide-up-leave-to { opacity: 0; transform: translateY(20px); }

@media (max-width: 768px) {
  .transfer-panel { right: 12px; bottom: 12px; width: calc(100vw - 24px); }
}
</style>
