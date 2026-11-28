import { computed } from 'vue'
import router from '@/router'
import { useUserStore } from '@/stores/user'

/**
 * 统一权限层
 *
 * 唯一真理源：路由 meta.minRole。菜单、首页快捷入口、页面内按钮全部从这里派生，
 * 避免"菜单能点进去、按钮点了才提示权限不足"这类前后端/多套配置漂移的问题。
 *
 * 等级：1 普通账户 / 2 限制 / 3 正常 / 4 超管
 * 另有独立的第二身份「审核员」（is_auditor），不属于等级，见 auditMenu 路由
 */
export const ROLE = {
  REGULAR: 1,
  CHILD: 2,
  PARENT: 3,
  ADMIN: 4
}

/** 取某路径在路由表声明的最低等级，未声明视为 0（仅要求登录） */
export function getMinRole(path) {
  try {
    return router.resolve(path)?.meta?.minRole || 0
  } catch {
    return 0
  }
}

/**
 * 能否访问某路径
 * @param {string} path
 * @param {{role?: number, canVote?: boolean}} ctx 用户上下文（角色 + 投票权）
 *
 * 除了等级，还要处理「投票权」这类独立于等级的规则：
 * 未成年孩子等级是 2，但后端会拒绝其投票，所以入口要一并隐藏。
 */
export function canVisitPath(path, ctx) {
  const role = ctx?.role || 0
  const canVote = ctx?.canVote !== false
  const isServerAdmin = !!ctx?.isServerAdmin
  let meta = {}
  try {
    meta = router.resolve(path)?.meta || {}
  } catch { /* 路径不存在则按无限制处理 */ }
  // 第二身份「服务器管理员」例外：仅系统设置（sysMenu）对它开放，且必须挂了该身份
  if (meta.sysMenu) return role >= 4 || isServerAdmin
  if (role < (meta.minRole || 0)) return false
  if (meta.voteOnly && !canVote) return false
  return true
}

/** 按用户上下文过滤一批带 path 的入口配置 */
export function filterByRole(list, ctx) {
  return (list || []).filter((item) => canVisitPath(item.path, ctx))
}

/**
 * 首页快捷入口配置。
 * 新增入口只需在这里加一条并填 path，权限自动跟随路由 meta.minRole。
 * 图标配色统一取设计 Token（主色 / 语义色 / 中性色），不写随手色值。
 */
export const QUICK_ENTRIES = [
  { path: '/policy', title: '家庭公告', icon: 'Document', color: 'var(--primary)' },
  { path: '/purchase/hall', title: '购买征集', icon: 'ShoppingCart', color: 'var(--success)' },
  { path: '/task/hall', title: '任务大厅', icon: 'List', color: 'var(--accent-warm)' },
  { path: '/vote', title: '政策投票', icon: 'Histogram', color: 'var(--danger)' },
  { path: '/album', title: '家庭相册', icon: 'Picture', color: 'var(--text-3)' },
  { path: '/cloud', title: '家庭云盘', icon: 'FolderOpened', color: 'var(--info)', query: { tab: 'family' } },
  { path: '/schedule', title: '家庭日程', icon: 'Calendar', color: 'var(--primary)' },
  { path: '/housework', title: '家务排班', icon: 'Brush', color: 'var(--success)' },
  { path: '/software', title: '软件下载', icon: 'Download', color: 'var(--info)' },
  { path: '/worklog', title: '计工本', icon: 'Timer', color: 'var(--warning)' }
]

/**
 * 侧边栏菜单：从路由表里带 meta.menu 的记录派生，按 minRole 过滤、按 order 排序。
 * 以后新增页面只要在 meta.menu 里声明，菜单和权限就同时生效。
 */
export function buildMenuItems(ctx, badgeResolver) {
  const role = ctx?.role || 0
  const canVote = ctx?.canVote !== false
  const isAuditor = !!ctx?.isAuditor
  const isServerAdmin = !!ctx?.isServerAdmin
  const records = router.getRoutes().filter((r) => r.meta?.menu && !r.meta?.hidden)
  const visible = records.filter((r) => {
    // 第二身份「服务器管理员」：只有系统设置（sysMenu）对它开放，其余系统管理菜单照旧仅超管
    if (r.meta.sysMenu) {
      if (!(role >= 4 || isServerAdmin)) return false
    } else if (role < (r.meta.minRole || 0)) {
      return false
    }
    if (r.meta.voteOnly && !canVote) return false
    // 视频审核入口：超管权限最大可直接审；其余角色需挂第二身份「审核员」
    if (r.meta.auditMenu && !(role >= 4 || isAuditor)) return false
    return true
  })

  // order 决定顶层位置，sub 决定组内顺序（不用依赖路由定义顺序）
  const sorted = [...visible].sort((a, b) => {
    const oa = a.meta.menu.order ?? 999
    const ob = b.meta.menu.order ?? 999
    if (oa !== ob) return oa - ob
    return (a.meta.menu.sub ?? 0) - (b.meta.menu.sub ?? 0)
  })

  const items = []
  const groups = new Map()

  for (const r of sorted) {
    const m = r.meta.menu
    if (m.group) {
      if (!groups.has(m.group)) {
        const group = { index: `group-${m.group}`, title: m.group, icon: m.groupIcon, children: [] }
        groups.set(m.group, group)
        items.push(group)
      }
      groups.get(m.group).children.push({ index: r.path, title: m.title })
    } else {
      items.push({ index: r.path, title: m.title, icon: m.icon })
    }
  }

  // 未读消息角标：只对消息中心生效
  if (badgeResolver) {
    const msgItem = items.find((i) => i.index === '/message')
    if (msgItem) {
      const badge = badgeResolver('/message')
      if (badge) msgItem.badge = badge
    }
  }

  return items
}

export function usePermission() {
  const userStore = useUserStore()
  const role = computed(() => userStore.role || 0)
  const canVote = computed(() => !!userStore.canVote)
  const ctx = computed(() => ({ role: role.value, canVote: canVote.value, isServerAdmin: !!userStore.isServerAdmin }))

  /** 是否达到某个等级 */
  const can = (minRole = 0) => role.value >= (minRole || 0)

  /** 是否能进某个路由（path 需与路由表一致） */
  const canVisit = (path) => canVisitPath(path, ctx.value)

  const quickEntries = computed(() => filterByRole(QUICK_ENTRIES, ctx.value))

  return {
    role,
    can,
    canVote,
    canVisit,
    quickEntries,
    isRegular: computed(() => role.value === ROLE.REGULAR),
    isChild: computed(() => role.value === ROLE.CHILD),
    isParent: computed(() => role.value >= ROLE.PARENT),
    isAdmin: computed(() => role.value === ROLE.ADMIN)
  }
}

export default usePermission
