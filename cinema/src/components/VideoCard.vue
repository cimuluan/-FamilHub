<script setup>
import { computed, ref } from 'vue'
import { getToken, getPToken } from '../api'

const props = defineProps({
  group: { type: Object, required: true },
  src: { type: String, default: 'shared' },   // shared | mine | private
  progress: { type: Object, default: null },  // 记忆点 { file_id, episode_no, position }
  to: { type: String, required: true }        // 跳转链接
})

const epCount = computed(() => props.group.count || (props.group.episodes?.length ?? 0))

const posterUrl = computed(() => {
  const ep = props.group.episodes?.[0]
  if (!ep || !ep.has_thumb) return ''
  const pt = props.src === 'private' ? getPToken() : ''
  const q = `token=${encodeURIComponent(getToken())}` + (pt ? `&ptoken=${encodeURIComponent(pt)}` : '')
  return `/api/cloud/file/${ep.id}/thumb?${q}`
})

const fallbackChar = computed(() => String(props.group.title || '影').slice(0, 1))
// 封面占位渐变：按标题生成稳定色相，同片永远同色
const hue = computed(() => {
  let h = 0
  for (const ch of String(props.group.title || '')) h = (h * 31 + ch.codePointAt(0)) % 360
  return h
})
const coverBg = computed(() =>
  `linear-gradient(135deg, hsl(${hue.value}, 42%, 30%), hsl(${(hue.value + 40) % 360}, 48%, 20%))`)

const resumeEp = computed(() => {
  const p = props.progress
  if (!p || !p.episode_no) return null
  return p.episode_no
})

// 封面加载失败（无权取缩略图/文件被删）→ 退回占位封面，避免破图
const imgFail = ref(false)
</script>

<template>
  <router-link class="card" :to="to">
    <div class="cover" :style="!posterUrl ? { background: coverBg } : {}">
      <img v-if="posterUrl && !imgFail" :src="posterUrl" loading="lazy" alt="" @error="imgFail = true" />
      <template v-else>
        <svg class="play-ic" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z" /></svg>
        <span class="cover-t">{{ fallbackChar }}</span>
      </template>
      <span class="badge-eps">{{ epCount }} 集</span>
      <!-- 我的投稿：未审核通过（待审/被拒/已下架）的合集不在共享片库公开，左上角标「私密」 -->
      <span v-if="src === 'mine' && group.sharedStatus !== 1" class="badge-private">私密</span>
      <span v-if="resumeEp" class="badge-resume">续看第{{ resumeEp }}集</span>
    </div>
    <p class="title" :title="group.title">{{ group.title }}</p>
    <p class="meta">
      <span v-if="group.uploaders?.length">来自 {{ group.uploaders.join('、') }}</span>
      <span v-else>&nbsp;</span>
      <span v-if="src === 'mine' && group.sharedStatus !== undefined && group.sharedStatus !== -1"
        class="share-tag" :class="'st' + group.sharedStatus">
        {{ group.sharedStatus === 1 ? '审核通过' : group.sharedStatus === 0 ? '待审核' : '未通过' }}
      </span>
    </p>
  </router-link>
</template>

<style scoped>
.card { display: block; min-width: 0; color: var(--text-1); }
.cover {
  position: relative;
  aspect-ratio: 16 / 9;
  border-radius: var(--radius-sm);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  background: var(--bg-subtle);
}
.cover img { width: 100%; height: 100%; object-fit: cover; display: block; transition: transform var(--dur-slow); }
.card:hover .cover img { transform: scale(1.05); }
/* 遥控器导航聚焦卡片 = hover 的视觉效果（remote-mode 挂在 <html> 上，需 :global 穿透 scoped） */
:global(.remote-mode) .card:focus .cover img { transform: scale(1.05); }
.play-ic { width: 34px; height: 34px; opacity: 0.8; color: var(--primary); }
.cover-t {
  font-weight: 700;
  font-size: 15px;
  color: var(--text-1);
  text-shadow: 0 1px 6px rgba(0, 0, 0, 0.4);
}
.badge-eps, .badge-resume, .badge-private {
  position: absolute;
  bottom: 6px;
  font-size: 12px;
  padding: 1px 7px;
  border-radius: 4px;
  z-index: 1;
}
.badge-eps { right: 6px; background: rgba(0, 0, 0, 0.72); color: #fff; }
.badge-private {
  top: 6px;
  bottom: auto;
  left: 6px;
  background: rgba(0, 0, 0, 0.62);
  color: #ffd9a0;
  border: 1px solid rgba(255, 217, 160, 0.45);
}
.badge-resume {
  left: 6px;
  background: var(--accent-soft);
  color: var(--accent-warm);
  border: 1px solid rgba(196, 126, 76, 0.4);
}
.title {
  margin: 8px 0 0;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.4;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.card:hover .title { color: var(--primary); }
:global(.remote-mode) .card:focus .title { color: var(--primary); }
.meta {
  margin: 5px 0 0;
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--text-3);
  font-size: 12px;
  overflow: hidden;
  white-space: nowrap;
}
.share-tag {
  flex: none;
  padding: 1px 7px;
  border-radius: 4px;
  font-size: 11px;
}
.share-tag.st1 { color: var(--success); background: rgba(111, 165, 107, 0.15); }
.share-tag.st0 { color: var(--warning); background: rgba(210, 162, 76, 0.15); }
.share-tag.st2 { color: var(--danger); background: rgba(208, 106, 91, 0.15); }
</style>
