<template>
  <transition name="birthday-pop">
    <div v-if="show" class="birthday-banner">
      <!-- 彩带：纯 CSS 落体动画，无第三方依赖 -->
      <span v-for="i in 18" :key="i" class="confetti" :class="'c' + (i % 6)" :style="confettiStyle(i)"></span>
      <div class="b-text">
        <span class="b-cake">🎂</span>
        <div class="b-main">
          <h3>{{ isSelf ? `${username}，生日快乐！` : `今天是 ${birthdayUser} 的生日` }}</h3>
          <p>{{ isSelf ? '全家人都在为你庆祝，愿你新的一岁平安喜乐、心想事成 🎉' : '去邮箱看看提醒，别忘了送上祝福哦' }}</p>
        </div>
      </div>
      <el-icon class="b-close" @click="close"><Close /></el-icon>
    </div>
  </transition>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { Close } from '@element-plus/icons-vue'
import { mail } from '@/api'
import { useUserStore } from '@/stores/user'
import dayjs from 'dayjs'

const userStore = useUserStore()
const show = ref(false)
const todayList = ref([])

// 需求口径：生日 UI 只给寿星本人展示（其他成员通过邮箱收到提醒）
const mine = computed(() => todayList.value.find((b) => b.id === userStore.user?.id))
const isSelf = computed(() => !!mine.value)
const username = computed(() => userStore.displayName)
const birthdayUser = computed(() => todayList.value.map((b) => b.username).join('、'))

// 当天只打扰一次：手动关掉后当天不再弹（存日期，跨天自动失效）
const closedKey = 'birthday-banner-closed'
const todayKey = `birthday-${dayjs().format('YYYY-MM-DD')}`

onMounted(async () => {
  try {
    const res = await mail.birthdays({ today: 1 })
    todayList.value = res.data || []
    if (todayList.value.length && localStorage.getItem(closedKey) !== todayKey) {
      show.value = !!mine.value
    }
  } catch (e) { /* 生日横幅失败不阻断 */ }
})

const close = () => {
  show.value = false
  try { localStorage.setItem(closedKey, todayKey) } catch (e) { /* ignore */ }
}

// 彩带的水平位置 / 落体时长 / 延迟按序号错开
const confettiStyle = (i) => ({
  left: `${(i * 97) % 100}%`,
  animationDuration: `${2.6 + (i % 5) * 0.5}s`,
  animationDelay: `${(i % 7) * 0.35}s`
})
</script>

<style scoped lang="scss">
.birthday-banner {
  position: relative;
  margin: var(--sp-3) var(--sp-5) 0;
  padding: var(--sp-4) var(--sp-6);
  border-radius: var(--radius-md);
  background: linear-gradient(135deg, var(--accent-warm), #D9A067);
  color: #FFF;
  box-shadow: var(--shadow-2);
  overflow: hidden;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-3);

  .b-text {
    display: flex;
    align-items: center;
    gap: var(--sp-3);

    .b-cake { font-size: 34px; line-height: 1; }

    h3 { font-size: 18px; color: #FFF; margin-bottom: 2px; }
    p { font-size: 13px; opacity: .92; }
  }

  .b-close {
    cursor: pointer;
    opacity: .85;
    flex: none;
    &:hover { opacity: 1; }
  }
}

/* 彩带：小色块从顶部飘落 */
.confetti {
  position: absolute;
  top: -12px;
  width: 8px;
  height: 14px;
  border-radius: 2px;
  opacity: .85;
  animation: confetti-fall linear infinite;
  pointer-events: none;
}
.c0 { background: #F6D66B; }
.c1 { background: #FFFFFF; }
.c2 { background: #7EC8A9; }
.c3 { background: #F2A0A0; }
.c4 { background: #9FC5E8; }
.c5 { background: #FBE3B5; }

@keyframes confetti-fall {
  0%   { transform: translateY(-20px) rotate(0deg); }
  100% { transform: translateY(120px) rotate(540deg); }
}

@media (prefers-reduced-motion: reduce) {
  .confetti { animation: none; opacity: 0; }
}

.birthday-pop-enter-active { transition: all var(--dur-slow) var(--ease-spring); }
.birthday-pop-leave-active { transition: all var(--dur-base) var(--ease-standard); }
.birthday-pop-enter-from { opacity: 0; transform: translateY(-12px); }
.birthday-pop-leave-to { opacity: 0; transform: translateY(-8px); }

@media (max-width: 768px) {
  .birthday-banner {
    margin: var(--sp-2) var(--sp-4) 0;
    padding: var(--sp-3) var(--sp-4);
    .b-text .b-cake { font-size: 28px; }
    h3 { font-size: 15px !important; }
    p { font-size: 12px !important; }
  }
}
</style>
