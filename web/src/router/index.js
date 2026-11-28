import { createRouter, createWebHistory } from 'vue-router'
// 必须最先引入：它要抢在 vue-router 之前注册 popstate 监听，才能分辨「返回」导航
import { beforeRouteChange } from '@/utils/scrollRestore'
import { useUserStore } from '@/stores/user'
import { ElMessage } from 'element-plus'

/**
 * meta 约定：
 *   minRole  访问该页面所需的最低等级（1 普通账户 / 2 限制 / 3 正常 / 4 超管）
 *   hidden   不出现在侧边栏菜单
 *   menu     侧边栏菜单声明 { title, icon, group, groupIcon, order }
 *            group 相同的会自动合并成二级菜单；order 决定排序
 *   auditMenu 视频审核入口：超管（role=4，权限最大）或第二身份「审核员」（is_auditor=1）的账号可见
 *
 * minRole 是权限的唯一真理源：路由守卫、侧边栏菜单、首页快捷入口都从这里派生，
 * 保证「没权限的入口根本不显示」，而不是显示出来点了才报错。
 */
const routes = [
  // Public routes
  {
    path: '/login',
    name: 'Login',
    component: () => import('@/views/Login.vue'),
    meta: { public: true }
  },
  {
    path: '/register',
    name: 'Register',
    component: () => import('@/views/Register.vue'),
    meta: { public: true }
  },
  {
    path: '/policy/public',
    name: 'PublicPolicy',
    component: () => import('@/views/PolicyPublic.vue'),
    meta: { public: true }
  },

  // Protected routes
  {
    path: '/',
    component: () => import('@/layouts/MainLayout.vue'),
    redirect: '/home',
    children: [
      {
        path: 'home',
        name: 'Home',
        component: () => import('@/views/Home.vue'),
        meta: { title: '首页', icon: 'HomeFilled', minRole: 1, menu: { title: '首页', icon: 'HomeFilled', order: 1 } }
      },
      {
        path: 'policy',
        name: 'PolicyList',
        component: () => import('@/views/PolicyList.vue'),
        meta: { title: '家庭公告', icon: 'Document', minRole: 1, menu: { title: '家庭公告', icon: 'Document', order: 2 } }
      },
      {
        path: 'policy/:id',
        name: 'PolicyDetail',
        component: () => import('@/views/PolicyDetail.vue'),
        meta: { title: '政策详情', minRole: 1, hidden: true }
      },
      {
        path: 'policy/publish',
        name: 'PolicyPublish',
        component: () => import('@/views/PolicyPublish.vue'),
        meta: { title: '发布公告', minRole: 3, hidden: true }
      },
      {
        path: 'purchase/hall',
        name: 'PurchaseHall',
        component: () => import('@/views/PurchaseHall.vue'),
        meta: {
          title: '购买征集', icon: 'ShoppingCart', minRole: 2,
          menu: { group: '购买征集', groupIcon: 'ShoppingCart', title: '征集大厅', order: 5, sub: 1 }
        }
      },
      {
        path: 'purchase/my',
        name: 'PurchaseMy',
        component: () => import('@/views/PurchaseMy.vue'),
        meta: { title: '我的申请', minRole: 2, menu: { group: '购买征集', title: '我的申请', order: 5, sub: 2 } }
      },
      {
        path: 'purchase/manage',
        name: 'PurchaseManage',
        component: () => import('@/views/PurchaseManage.vue'),
        meta: { title: '采购管理', minRole: 3, menu: { group: '购买征集', title: '采购管理', order: 5, sub: 3 } }
      },
      {
        path: 'purchase/cart',
        name: 'ShoppingCart',
        component: () => import('@/views/ShoppingCart.vue'),
        meta: { title: '个人购物车', minRole: 1, menu: { group: '购买征集', title: '个人购物车', order: 5, sub: 4 } }
      },
      {
        path: 'task/hall',
        name: 'TaskHall',
        component: () => import('@/views/TaskHall.vue'),
        meta: {
          title: '任务大厅', icon: 'List', minRole: 2,
          menu: { group: '任务中心', groupIcon: 'List', title: '任务大厅', order: 6, sub: 1 }
        }
      },
      {
        path: 'task/my',
        name: 'TaskMy',
        component: () => import('@/views/TaskMy.vue'),
        meta: { title: '我的任务', minRole: 2, menu: { group: '任务中心', title: '我的任务', order: 6, sub: 2 } }
      },
      {
        path: 'task/manage',
        name: 'TaskManage',
        component: () => import('@/views/TaskManage.vue'),
        meta: { title: '任务管理', minRole: 3, menu: { group: '任务中心', title: '任务管理', order: 6, sub: 3 } }
      },
      {
        path: 'vote',
        name: 'VoteList',
        component: () => import('@/views/VoteList.vue'),
        meta: {
          title: '政策投票', icon: 'Histogram', minRole: 2, voteOnly: true,
          menu: { title: '政策投票', icon: 'Histogram', order: 7 }
        }
      },
      {
        path: 'vote/:id',
        name: 'VoteDetail',
        component: () => import('@/views/VoteDetail.vue'),
        meta: { title: '投票详情', minRole: 2, voteOnly: true, hidden: true }
      },
      {
        path: 'vote/publish',
        name: 'VotePublish',
        component: () => import('@/views/VotePublish.vue'),
        meta: { title: '发起投票', minRole: 3, hidden: true }
      },
      {
        path: 'album',
        name: 'Album',
        component: () => import('@/views/Album.vue'),
        meta: { title: '家庭相册', icon: 'Picture', minRole: 2, menu: { title: '家庭相册', icon: 'Picture', order: 3 } }
      },
      {
        path: 'cloud',
        name: 'CloudDrive',
        component: () => import('@/views/CloudDrive.vue'),
        meta: { title: '家庭云盘', icon: 'Folder', minRole: 2, menu: { title: '家庭云盘', icon: 'Folder', order: 4 } }
      },
      {
        path: 'schedule',
        name: 'Schedule',
        component: () => import('@/views/Schedule.vue'),
        meta: { title: '家庭日程', icon: 'Calendar', minRole: 2, menu: { title: '家庭日程', icon: 'Calendar', order: 8 } }
      },
      {
        path: 'housework',
        name: 'Housework',
        component: () => import('@/views/Housework.vue'),
        meta: {
          title: '家务排班', icon: 'Brush', minRole: 2,
          menu: { group: '家务分工', groupIcon: 'Brush', title: '排班表', order: 9, sub: 1 }
        }
      },
      {
        path: 'housework/setting',
        name: 'HouseworkSetting',
        component: () => import('@/views/HouseworkSetting.vue'),
        meta: { title: '家务设置', minRole: 3, menu: { group: '家务分工', title: '家务设置', order: 9, sub: 3 } }
      },
      {
        path: 'housework/task',
        name: 'HouseworkTask',
        component: () => import('@/views/HouseworkTask.vue'),
        meta: { title: '任务接取', minRole: 2, menu: { group: '家务分工', title: '任务接取', order: 9, sub: 2 } }
      },
      {
        path: 'accounting',
        name: 'Accounting',
        component: () => import('@/views/Accounting.vue'),
        meta: { title: '家庭记账', icon: 'Wallet', minRole: 3, menu: { title: '家庭记账', icon: 'Wallet', order: 4, sub: 1 } }
      },
      {
        path: 'worklog',
        name: 'WorkLog',
        component: () => import('@/views/WorkLog.vue'),
        // 计工本每账户独立（后端按 user_id 隔离），任何登录用户都能记自己的工
        meta: { title: '家庭计工本', icon: 'Timer', minRole: 1, menu: { title: '家庭计工本', icon: 'Timer', order: 4, sub: 2 } }
      },
      {
        path: 'message',
        name: 'Message',
        component: () => import('@/views/Message.vue'),
        meta: { title: '消息中心', icon: 'Bell', minRole: 1, menu: { title: '消息中心', icon: 'Bell', order: 11 } }
      },
      {
        path: 'feedback/manage',
        name: 'FeedbackManage',
        component: () => import('@/views/FeedbackManage.vue'),
        meta: { title: '反馈管理', minRole: 3, menu: { title: '反馈管理', icon: 'ChatDotRound', order: 12 } }
      },
      {
        path: 'media-audit',
        name: 'MediaAudit',
        component: () => import('@/views/MediaAudit.vue'),
        meta: {
          title: '视频审核', icon: 'VideoPlay', minRole: 1, auditMenu: true,
          menu: { title: '视频审核', icon: 'VideoPlay', order: 12 }
        }
      },
      {
        path: 'profile',
        name: 'Profile',
        component: () => import('@/views/Profile.vue'),
        meta: { title: '个人中心', minRole: 1, hidden: true }
      },
      {
        path: 'system/user',
        name: 'SystemUser',
        component: () => import('@/views/SystemUser.vue'),
        meta: {
          title: '用户管理', icon: 'UserFilled', minRole: 4,
          menu: { group: '系统管理', groupIcon: 'Setting', title: '用户管理', order: 13, sub: 1 }
        }
      },
      {
        path: 'system/settings',
        name: 'SystemSettings',
        component: () => import('@/views/SystemSettings.vue'),
        meta: {
          title: '系统设置', minRole: 4, sysMenu: true,
          menu: { group: '系统管理', title: '系统设置', order: 13, sub: 2 }
        }
      },
      {
        path: 'system/mail',
        name: 'MailSettings',
        component: () => import('@/views/MailSettings.vue'),
        meta: {
          title: '邮箱管理', icon: 'Message', minRole: 4,
          menu: { group: '系统管理', title: '邮箱管理', order: 13, sub: 4 }
        }
      },
      {
        path: 'system/ai',
        name: 'AiSettings',
        component: () => import('@/views/AiSettings.vue'),
        // AI 设置只有严格超管能进：服务器管理员第二身份不显示也不可进（不走 sysMenu 例外）
        meta: {
          title: 'AI设置', icon: 'MagicStick', minRole: 4,
          menu: { group: '系统管理', title: 'AI设置', order: 13, sub: 5 }
        }
      },
      {
        path: 'software',
        name: 'SoftwareDownload',
        component: () => import('@/views/SoftwareDownload.vue'),
        meta: { title: '软件下载', icon: 'Download', minRole: 1, hidden: true }
      },
      {
        path: 'audit',
        name: 'AuditLog',
        component: () => import('@/views/AuditLog.vue'),
        meta: { title: '操作日志', icon: 'Tickets', minRole: 4, menu: { group: '系统管理', title: '操作日志', order: 13, sub: 3 } }
      }
    ]
  },

  // 影视播放页：独立于 MainLayout，做成沉浸式全屏播放器。
  // 注意 groupKey 里含 '#'，跳转时必须 encodeURIComponent 后再拼进路径
  {
    path: '/media/:key',
    name: 'MediaPlayer',
    component: () => import('@/views/MediaPlayer.vue'),
    // minRole 1：第二身份「审核员」（任意基础角色 + is_auditor）也要能从「视频审核」页点进播放页看片；
    // 能不能看由后端接口把守（未上架的共享片流接口一律 403）
    meta: { title: '影视播放', minRole: 1, hidden: true }
  },
  {
    path: '/:pathMatch(.*)*',
    redirect: '/'
  }
]

const router = createRouter({
  history: createWebHistory(),
  routes
})

// Navigation guard
router.beforeEach((to, from, next) => {
  // 在任何 DOM 变动之前记下当前滚动位置，并算出进新页面后要不要恢复
  beforeRouteChange(to, from)

  const userStore = useUserStore()

  if (to.meta.public) {
    return next()
  }

  if (!userStore.isLoggedIn) {
    return next('/login')
  }

  // 投票权独立于等级：未成年孩子等级够，但后端会拒绝投票，入口已隐藏，这里兜住直接输 URL 的情况
  if (to.meta.voteOnly && !userStore.canVote) {
    ElMessage.warning('未成年账号暂无投票权')
    return next(false)
  }

  // 第二身份「服务器管理员」例外：仅可进系统设置（sysMenu），其余系统管理页仍要求超管
  const sysMenuAllowed = to.meta.sysMenu && (userStore.role >= 4 || userStore.isServerAdmin)

  // 权限不足：给明确提示并留在原页，不让用户点了没反应
  // 注意：正常情况下不该走到这里——菜单和入口已按同一份 minRole 过滤掉了
  if (to.meta.minRole && userStore.role < to.meta.minRole && !sysMenuAllowed) {
    if (to.path === '/' || to.path === '/home') {
      // 连首页都进不去，说明账号等级异常，直接退出
      ElMessage.error('当前账号权限不足，请联系管理员')
      userStore.logout()
      return next('/login')
    }
    ElMessage.warning('当前账号无权访问该功能')
    return next(false)
  }

  next()
})

export default router
