import { ref, onMounted, onUnmounted } from 'vue'
import { ElNotification } from 'element-plus'
import { useMessageStore } from '@/stores/message'
import { useMailStore } from '@/stores/mail'

// 全局 SSE 连接（单例）
let eventSource = null
let reconnectTimer = null
const listeners = new Map() // event -> Set<callback>

/**
 * 实时更新组合式函数
 *
 * 用法：
 *   const { onEvent } = useRealtime()
 *   onEvent('policy', () => { refreshData() })
 *
 * 事件类型：policy, task, purchase, vote, album, schedule,
 *           accounting, cloud, housework, appupdate, message, mail
 */
export function useRealtime() {
  const connected = ref(false)

  function connect() {
    const token = localStorage.getItem('token')
    if (!token) return

    // 已连接且未断开，不重复连接
    if (eventSource && eventSource.readyState === EventSource.OPEN) return

    // 关闭旧连接
    if (eventSource) {
      eventSource.close()
      eventSource = null
    }

    const url = `/api/realtime/events?token=${encodeURIComponent(token)}`
    eventSource = new EventSource(url)

    eventSource.onopen = () => {
      connected.value = true
    }

    eventSource.onerror = () => {
      connected.value = false
      eventSource.close()
      eventSource = null
      // 5 秒后自动重连
      if (reconnectTimer) clearTimeout(reconnectTimer)
      reconnectTimer = setTimeout(() => {
        const t = localStorage.getItem('token')
        if (t) connect()
      }, 5000)
    }

    // 监听所有已知事件类型
    const eventTypes = ['policy', 'task', 'purchase', 'vote', 'album',
                        'schedule', 'accounting', 'cloud', 'housework',
                        'appupdate', 'message', 'mail']

    for (const type of eventTypes) {
      eventSource.addEventListener(type, (e) => {
        let data = null
        try { data = JSON.parse(e.data) } catch {}

        // message 事件：更新消息角标
        if (type === 'message') {
          const messageStore = useMessageStore()
          messageStore.fetchUnreadCount()
        }

        // mail 事件：更新邮箱角标 + 弹桌面通知（抽屉开着时不打扰，由 MailBox 自己刷新列表）
        if (type === 'mail') {
          const mailStore = useMailStore()
          mailStore.fetchUnreadCount()
          if (!mailStore.drawerOpen) {
            ElNotification({
              title: '📩 收到新邮件',
              message: data?.title || '点击顶栏信封图标查看',
              duration: 6000
            })
          }
        }

        // 触发注册的回调
        const callbacks = listeners.get(type)
        if (callbacks) {
          for (const cb of callbacks) {
            try { cb(data) } catch (err) { console.error('[Realtime] listener error:', err) }
          }
        }
      })
    }
  }

  function disconnect() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
    if (eventSource) {
      eventSource.close()
      eventSource = null
    }
    connected.value = false
  }

  /**
   * 注册事件监听，组件卸载时自动清理
   */
  function onEvent(eventType, callback) {
    if (!listeners.has(eventType)) {
      listeners.set(eventType, new Set())
    }
    listeners.get(eventType).add(callback)

    // 返回取消监听函数
    return () => {
      const set = listeners.get(eventType)
      if (set) set.delete(callback)
    }
  }

  onMounted(() => {
    connect()
  })

  onUnmounted(() => {
    // 组件卸载时只移除自己的监听，不断开 SSE 连接
    // 连接由 MainLayout 统一管理
  })

  return { connected, onEvent, connect, disconnect }
}
