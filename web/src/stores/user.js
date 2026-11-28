import { defineStore } from 'pinia'
import { auth } from '@/api'

export const useUserStore = defineStore('user', {
  state: () => ({
    token: localStorage.getItem('token') || '',
    user: JSON.parse(localStorage.getItem('user') || 'null')
  }),

  getters: {
    isLoggedIn: (state) => !!state.token,
    role: (state) => state.user?.role || 0,
    isAdult: (state) => state.user?.is_adult === 1,
    isRegular: (state) => state.user?.role === 1,
    isChild: (state) => state.user?.role === 2,
    isParent: (state) => state.user?.role >= 3,
    isAdmin: (state) => state.user?.role === 4,
    isAuditor: (state) => state.user?.is_auditor === 1,
    isServerAdmin: (state) => state.user?.is_server_admin === 1,
    canVote: (state) => state.user?.role >= 3 || (state.user?.role === 2 && state.user?.is_adult === 1),
    displayName: (state) => state.user?.username || '访客'
  },

  actions: {
    async login(data) {
      const res = await auth.login(data)
      this.token = res.data.token
      this.user = res.data.user
      localStorage.setItem('token', this.token)
      localStorage.setItem('user', JSON.stringify(this.user))
      // 通知 Android 原生层保存 token（用于推送通知服务）
      if (window.Android?.saveToken) window.Android.saveToken(this.token)
      return res
    },

    async register(data) {
      const res = await auth.register(data)
      this.token = res.data.token
      this.user = res.data.user
      localStorage.setItem('token', this.token)
      localStorage.setItem('user', JSON.stringify(this.user))
      if (window.Android?.saveToken) window.Android.saveToken(this.token)
      return res
    },

    async fetchMe() {
      const res = await auth.getMe()
      this.user = res.data
      localStorage.setItem('user', JSON.stringify(this.user))
      return res
    },

    logout() {
      this.token = ''
      this.user = null
      localStorage.removeItem('token')
      localStorage.removeItem('user')
      // 通知 Android 原生层清除 token
      if (window.Android?.removeToken) window.Android.removeToken()
    }
  }
})
