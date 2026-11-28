import { createRouter, createWebHashHistory } from 'vue-router'

// Hash 路由：电视端内置浏览器对 history API 支持参差不齐，hash 最稳
const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/login', component: () => import('./views/Login.vue') },
    { path: '/register', component: () => import('./views/Register.vue') },
    { path: '/', component: () => import('./views/Library.vue') },
    { path: '/search', component: () => import('./views/Search.vue') },
    { path: '/upload', component: () => import('./views/Upload.vue') },
    { path: '/space', component: () => import('./views/Space.vue') },
    // 视频审核已移到「吾家」主站的「视频审核」页面（/media-audit），旧链接兜底回首页
    { path: '/audit', redirect: '/' },
    { path: '/watch/:key', component: () => import('./views/Watch.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/' }
  ]
})

// 未登录直达 → 回登录页（token 校验交给接口，这里只做粗筛）
router.beforeEach((to) => {
  const token = localStorage.getItem('cinema_token')
  if (!token && to.path !== '/login' && to.path !== '/register') return { path: '/login', query: { redirect: to.fullPath } }
  if (token && (to.path === '/login' || to.path === '/register')) return '/'
})

export default router
