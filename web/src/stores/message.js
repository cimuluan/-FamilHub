import { defineStore } from 'pinia'
import { message } from '@/api'

export const useMessageStore = defineStore('message', {
  state: () => ({
    unreadCount: 0
  }),

  actions: {
    async fetchUnreadCount() {
      try {
        const res = await message.list({ pageSize: 1 })
        this.unreadCount = res.data.unreadCount || 0
      } catch (e) {
        // silent fail
      }
    },

    clearUnread() {
      this.unreadCount = 0
    }
  }
})
