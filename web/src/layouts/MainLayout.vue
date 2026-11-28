<template>
  <el-container class="main-layout">
    <!-- Desktop Sidebar -->
    <el-aside v-if="!isMobile" :width="isCollapse ? '64px' : '220px'" class="sidebar">
      <div class="logo">
        <el-icon size="28" class="logo-icon"><HomeFilled /></el-icon>
        <span v-show="!isCollapse" class="logo-text">吾家</span>
        <el-tooltip content="刷新当前页面（未保存的表单内容会丢失）" placement="right">
          <button class="refresh-btn" title="刷新当前页面" @click="onRefreshPage">
            <el-icon size="16"><Refresh /></el-icon>
          </button>
        </el-tooltip>
      </div>
      <div class="sidebar-scroll">
      <el-menu
        :default-active="activeMenu"
        :collapse="isCollapse"
        :collapse-transition="false"
        router
      >
        <template v-for="item in menuItems" :key="item.index || item.title">
          <!-- Sub-menu -->
          <el-sub-menu v-if="item.children" :index="item.index">
            <template #title>
              <el-icon><component :is="item.icon" /></el-icon>
              <span>{{ item.title }}</span>
            </template>
            <el-menu-item
              v-for="child in item.children"
              :key="child.index"
              :index="child.index"
            >
              {{ child.title }}
            </el-menu-item>
          </el-sub-menu>
          <!-- Single item -->
          <el-menu-item v-else :index="item.index">
            <el-icon><component :is="item.icon" /></el-icon>
            <span>{{ item.title }}</span>
            <el-badge v-if="item.badge" :value="item.badge" class="menu-badge" />
          </el-menu-item>
        </template>
      </el-menu>
      </div>
    </el-aside>

    <!-- Mobile Drawer -->
    <el-drawer
      v-if="isMobile"
      v-model="drawerVisible"
      direction="ltr"
      :size="260"
      :with-header="false"
      class="mobile-drawer"
    >
      <div class="drawer-sidebar">
        <div class="logo">
          <el-icon size="28" class="logo-icon"><HomeFilled /></el-icon>
          <span class="logo-text">吾家</span>
          <el-tooltip content="刷新当前页面（未保存的表单内容会丢失）" placement="right">
            <button class="refresh-btn" title="刷新当前页面" @click="onRefreshPage">
              <el-icon size="16"><Refresh /></el-icon>
            </button>
          </el-tooltip>
        </div>
        <div class="drawer-scroll">
        <el-menu
          :default-active="activeMenu"
          router
          @select="onMenuSelect"
        >
          <template v-for="item in menuItems" :key="item.index || item.title">
            <el-sub-menu v-if="item.children" :index="item.index">
              <template #title>
                <el-icon><component :is="item.icon" /></el-icon>
                <span>{{ item.title }}</span>
              </template>
              <el-menu-item
                v-for="child in item.children"
                :key="child.index"
                :index="child.index"
              >
                {{ child.title }}
              </el-menu-item>
            </el-sub-menu>
            <el-menu-item v-else :index="item.index">
              <el-icon><component :is="item.icon" /></el-icon>
              <span>{{ item.title }}</span>
              <el-badge v-if="item.badge" :value="item.badge" class="menu-badge" />
            </el-menu-item>
          </template>
        </el-menu>
        </div>
      </div>
    </el-drawer>

    <!-- Main content -->
    <el-container>
      <el-header class="header" :class="{ 'header-mobile': isMobile }">
        <div class="header-left">
          <el-icon v-if="!isMobile" class="collapse-btn" @click="isCollapse = !isCollapse" size="20">
            <Fold v-if="!isCollapse" />
            <Expand v-else />
          </el-icon>
          <el-icon v-else class="collapse-btn" @click="drawerVisible = true" size="22">
            <Expand />
          </el-icon>
          <span class="page-title">{{ currentTitle }}</span>
        </div>
        <div class="header-right">
          <!-- 明暗主题切换：跟随系统为默认，手动选择后持久化 -->
          <el-tooltip :content="isDark ? '切换为亮色' : '切换为深色'" placement="bottom">
            <el-icon size="20" class="header-icon" @click="onToggleTheme">
              <Sunny v-if="isDark" />
              <Moon v-else />
            </el-icon>
          </el-tooltip>
          <el-badge :value="messageStore.unreadCount" :hidden="messageStore.unreadCount === 0" class="header-badge">
            <el-icon size="20" class="header-icon" @click="router.push('/message')"><Bell /></el-icon>
          </el-badge>
          <!-- 站内邮箱：位于头像左侧，管理员可写信，所有人可收信 -->
          <el-tooltip content="站内邮箱" placement="bottom">
            <el-badge :value="mailStore.unreadCount" :hidden="mailStore.unreadCount === 0" :max="99" class="header-badge">
              <el-icon size="20" class="header-icon" @click="mailOpen = true"><Message /></el-icon>
            </el-badge>
          </el-tooltip>
          <el-dropdown @command="handleCommand" trigger="click">
            <span class="user-info">
              <el-avatar :size="32" :src="userStore.user?.avatar">
                {{ userStore.displayName.charAt(0) }}
              </el-avatar>
              <span v-if="!isMobile" class="user-name">{{ userStore.displayName }}</span>
              <el-icon v-if="!isMobile"><ArrowDown /></el-icon>
            </span>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="profile">个人中心</el-dropdown-item>
                <el-dropdown-item command="logout" divided>退出登录</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </el-header>

      <!-- 生日横幅：当天寿星登录后展示（彩带 + 祝福），可关闭、当天不再弹 -->
      <BirthdayBanner />

      <el-main class="main-content" :class="{ 'main-content-mobile': isMobile }">
        <router-view v-slot="{ Component }">
          <transition name="fade" mode="out-in">
            <component :is="Component" />
          </transition>
        </router-view>
      </el-main>

      <!-- 站内邮箱抽屉 -->
      <MailBox v-model="mailOpen" />

      <!-- Mobile Bottom Nav -->
      <div v-if="isMobile" class="mobile-bottom-nav">
        <div class="nav-item" :class="{ active: activeMenu === '/home' }" @click="router.push('/home')">
          <el-icon size="20"><HomeFilled /></el-icon>
          <span>首页</span>
        </div>
        <div class="nav-item" :class="{ active: activeMenu === '/message' }" @click="router.push('/message')">
          <el-icon size="20"><Bell /></el-icon>
          <span>消息</span>
          <span v-if="messageStore.unreadCount > 0" class="nav-dot"></span>
        </div>
        <div class="nav-item" :class="{ active: activeMenu === '/profile' }" @click="router.push('/profile')">
          <el-icon size="20"><User /></el-icon>
          <span>我的</span>
        </div>
      </div>
    </el-container>
  </el-container>
</template>

<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { scheduleRestore } from '@/utils/scrollRestore'
import { useUserStore } from '@/stores/user'
import { useMessageStore } from '@/stores/message'
import { useMailStore } from '@/stores/mail'
import { useBreakpoint } from '@/composables/useBreakpoint'
import { useRealtime } from '@/composables/useRealtime'
import { buildMenuItems } from '@/composables/usePermission'
import { getTheme, toggleTheme } from '@/utils/theme'
import { ElMessageBox, ElMessage } from 'element-plus'
import MailBox from '@/components/MailBox.vue'
import BirthdayBanner from '@/components/BirthdayBanner.vue'

const route = useRoute()
const router = useRouter()
const userStore = useUserStore()
const messageStore = useMessageStore()
const mailStore = useMailStore()
const mailOpen = ref(false)
const { isMobile } = useBreakpoint()
const { connect, disconnect } = useRealtime()

const isCollapse = ref(false)
const drawerVisible = ref(false)

// 明暗主题（仅展示层偏好）
const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
const isDark = ref(getTheme() === 'dark' || (getTheme() === 'auto' && prefersDark))
const onToggleTheme = () => {
  toggleTheme()
  isDark.value = document.documentElement.dataset.theme === 'dark'
}

const activeMenu = computed(() => route.path)
const currentTitle = computed(() => route.meta.title || '首页')

const onMenuSelect = () => {
  drawerVisible.value = false
}

// 左上角刷新：整页重载（WV 壳 PC 端没有刷新手段）；未保存内容会丢，tooltip 已提示
const onRefreshPage = () => { window.location.reload() }

// 菜单直接由路由 meta.menu 派生，并按 meta.minRole 过滤：
// 没权限的页面根本不会出现在菜单里，改路由即改菜单，不会再出现两份配置漂移
const menuItems = computed(() =>
  buildMenuItems(
    { role: userStore.role, canVote: userStore.canVote, isAuditor: userStore.isAuditor, isServerAdmin: userStore.isServerAdmin },
    (path) => (path === '/message' && messageStore.unreadCount > 0 ? messageStore.unreadCount : null)
  )
)

const handleCommand = async (command) => {
  if (command === 'profile') {
    router.push('/profile')
  } else if (command === 'logout') {
    await ElMessageBox.confirm('确定要退出登录吗？', '提示', {
      type: 'warning'
    })
    userStore.logout()
    router.push('/login')
  }
}

// 列表数据就绪（异步拉完、DOM 渲染完）后再试一次，避免靠定时器硬等
const onContentReady = () => scheduleRestore()

onMounted(async () => {
  messageStore.fetchUnreadCount()
  mailStore.fetchUnreadCount()
  connect()
  // 从播放页等独立页回来时 MainLayout 是全新实例，只能在这里补一次恢复
  scheduleRestore()
  window.addEventListener('page-content-ready', onContentReady)

  // 角色可能已被管理员改动（升降级 / 生日成年自动升级 / 禁用），本地 localStorage 是登录时的快照，
  // 以服务端为准刷一次，否则会出现「菜单显示正常、点进去提示权限不足」
  try {
    const prevRole = userStore.role
    await userStore.fetchMe()
    if (prevRole !== userStore.role && route.meta.minRole && userStore.role < route.meta.minRole) {
      ElMessage.warning('您的账号权限已变更')
      router.replace('/home')
    }
  } catch {
    // 刷新失败就继续用本地快照，不阻断页面
  }
})

// 同一布局内换页（如 /cloud → /message）时容器不清空但组件重建，同样要写回
watch(() => route.fullPath, () => scheduleRestore(), { flush: 'post' })

onUnmounted(() => {
  disconnect()
  window.removeEventListener('page-content-ready', onContentReady)
})
</script>

<style scoped lang="scss">
.main-layout {
  height: 100vh;
}

/* 侧栏：宣纸浅底，靠描边与留白区分层次 */
.sidebar {
  background-color: var(--bg-elevated);
  border-right: 1px solid var(--border);
  transition: width var(--dur-base) var(--ease-standard);
  overflow: hidden;
  display: flex;
  flex-direction: column;

  .logo {
    height: 60px;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    flex-shrink: 0;
    border-bottom: 1px solid var(--border);

    .logo-icon {
      color: var(--primary);
    }

    .logo-text {
      color: var(--text-1);
      font-size: 20px;
      font-weight: 600;
      letter-spacing: 2px;
    }

    .refresh-btn {
      border: none;
      background: transparent;
      color: var(--text-2);
      cursor: pointer;
      padding: 4px;
      border-radius: var(--radius-sm, 6px);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: color var(--dur-fast) ease, background var(--dur-fast) ease;

      &:hover {
        color: var(--primary);
        background: var(--primary-soft);
      }
    }
  }

  // 折叠态（64px）：logo + 刷新图标竖排居中
  .is-collapse .logo,
  .el-menu--collapse + * .logo {
    flex-direction: row;
  }

  .sidebar-scroll {
    flex: 1;
    overflow-y: auto;
    overflow-x: hidden;
    padding: var(--sp-2) 0;

    &::-webkit-scrollbar {
      width: 6px;
    }
    &::-webkit-scrollbar-thumb {
      background: var(--border-strong);
      border-radius: 999px;
    }
    &::-webkit-scrollbar-thumb:hover {
      background: var(--text-3);
    }
  }

  :deep(.el-menu) {
    border-right: none;
  }
}

/* 顶栏：半透明毛玻璃，降级为接近不透明底色 */
.header {
  background: var(--header-bg);
  @supports (backdrop-filter: blur(12px)) {
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
  }
  display: flex;
  justify-content: space-between;
  align-items: center;
  border-bottom: 1px solid var(--border);
  padding: 0 var(--sp-5);
  z-index: 10;
  height: 56px;

  .header-left {
    display: flex;
    align-items: center;
    gap: var(--sp-3);

    .collapse-btn {
      cursor: pointer;
      color: var(--text-2);

      &:hover {
        color: var(--primary);
      }
    }

    .page-title {
      font-size: 16px;
      font-weight: 500;
      color: var(--text-1);
    }
  }

  .header-right {
    display: flex;
    align-items: center;
    gap: var(--sp-5);

    .header-icon {
      cursor: pointer;
      color: var(--text-2);
      transition: color var(--dur-fast) var(--ease-standard);

      &:hover {
        color: var(--primary);
      }
    }

    .user-info {
      display: flex;
      align-items: center;
      gap: var(--sp-2);
      cursor: pointer;

      .user-name {
        font-size: 14px;
        color: var(--text-1);
      }
    }
  }
}

.header-mobile {
  padding: 0 var(--sp-3);

  .header-left {
    gap: var(--sp-2);

    .page-title {
      font-size: 15px;
    }
  }

  .header-right {
    gap: var(--sp-3);
  }
}

.main-content {
  background: var(--bg-page);
  overflow-y: auto;
  padding: 0;
}

.main-content-mobile {
  /* 底部导航高度 + iPhone 安全区 */
  padding-bottom: calc(60px + env(safe-area-inset-bottom, 0px));
}

.menu-badge {
  margin-left: var(--sp-2);
}

/* 移动端底部导航 */
.mobile-bottom-nav {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  height: calc(56px + env(safe-area-inset-bottom, 0px));
  padding-bottom: env(safe-area-inset-bottom, 0px);
  background: var(--header-bg);
  @supports (backdrop-filter: blur(12px)) {
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
  }
  border-top: 1px solid var(--border);
  display: flex;
  z-index: 100;

  .nav-item {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    cursor: pointer;
    color: var(--text-3);
    position: relative;
    transition: color var(--dur-fast) var(--ease-standard);

    span {
      font-size: 11px;
    }

    &.active {
      color: var(--primary);
    }

    .nav-dot {
      position: absolute;
      top: 8px;
      right: calc(50% - 16px);
      width: 8px;
      height: 8px;
      background: var(--danger);
      border-radius: 50%;
    }
  }
}
</style>

<style lang="scss">
/* Mobile Drawer (global style needed for el-drawer) */
.mobile-drawer {
  .el-drawer__body {
    padding: 0;
  }

  .drawer-sidebar {
    height: 100%;
    background-color: var(--bg-elevated);
    display: flex;
    flex-direction: column;

    .logo {
      height: 60px;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 10px;
      flex-shrink: 0;
      border-bottom: 1px solid var(--border);

      .logo-icon {
        color: var(--primary);
      }

      .logo-text {
        color: var(--text-1);
        font-size: 20px;
        font-weight: 600;
        letter-spacing: 2px;
      }

      .refresh-btn {
        border: none;
        background: transparent;
        color: var(--text-2);
        cursor: pointer;
        padding: 4px;
        border-radius: var(--radius-sm, 6px);
        display: inline-flex;
        align-items: center;
        justify-content: center;

        &:hover {
          color: var(--primary);
          background: var(--primary-soft);
        }
      }
    }

    .drawer-scroll {
      flex: 1;
      overflow-y: auto;
      overflow-x: hidden;
      padding: var(--sp-2) 0;

      &::-webkit-scrollbar {
        width: 6px;
      }
      &::-webkit-scrollbar-thumb {
        background: var(--border-strong);
        border-radius: 999px;
      }
      &::-webkit-scrollbar-thumb:hover {
        background: var(--text-3);
      }
    }

    .el-menu {
      border-right: none;
    }
  }
}
</style>
