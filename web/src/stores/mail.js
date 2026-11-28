import { defineStore } from 'pinia'
import { mail } from '@/api'

export const useMailStore = defineStore('mail', {
  state: () => ({
    unreadCount: 0,
    drawerOpen: false   // 邮箱抽屉是否打开（打开时不弹桌面通知，避免打扰）
  }),

  actions: {
    async fetchUnreadCount() {
      try {
        const res = await mail.unreadCount()
        this.unreadCount = res.data.count || 0
      } catch (e) {
        // 静默失败：未读数只是提醒，失败不影响使用
      }
    },

    async decrement(count = 1) {
      this.unreadCount = Math.max(0, this.unreadCount - count)
    }
  }
})
