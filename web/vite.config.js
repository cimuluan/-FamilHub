import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import path from 'path'

// DEF-01：CSP 先以 Report-Only 运行（只上报、不阻断），观察被拦截资源后再切强制策略。
// 页面 HTML 由 vite dev(3000) / vite preview(8765) 提供，响应头必须加在这一层；
// 后端 8766 只提供 /api 与 /uploads，在那里加 CSP 覆盖不到页面。
// Element Plus 大量内联样式，style-src 短期保留 'unsafe-inline'。
const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: http: https:",
  "font-src 'self' data:",
  "connect-src 'self' http: https: ws: wss:",
  "media-src 'self' http: https: blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'"
].join('; ')

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src')
    }
  },
  server: {
    host: '0.0.0.0',
    // 开发服务器端口（不自启动，npm run dev 手动起；生产端口 8765 见 preview）
    port: 3000,
    strictPort: true,
    headers: { 'Content-Security-Policy-Report-Only': CSP_REPORT_ONLY },
    // 上传经此代理到 8766 后端。Node 18+ 默认 requestTimeout=300s，大文件
    // 上传超过 5 分钟会在这一层就被掐断（还轮不到后端），必须同样关闭。
    configureServer(server) {
      const bump = (h) => { if (h) h.requestTimeout = 0 }
      bump(server.httpServer)
      server.httpServer?.on?.('listening', () => bump(server.httpServer))
    },
    proxy: {
      '/api': {
        target: 'http://localhost:8766',
        changeOrigin: true
      },
      '/uploads': {
        target: 'http://localhost:8766',
        changeOrigin: true
      }
    }
  },
  // 生产（打包运行）：process-manager 用 `vite preview` 托管 dist/，
  // 端口保持 8765 —— App / 电视 / 局域网访问地址不变
  preview: {
    host: '0.0.0.0',
    port: 8765,
    headers: { 'Content-Security-Policy-Report-Only': CSP_REPORT_ONLY },
    configurePreviewServer(server) {
      const bump = (h) => { if (h) h.requestTimeout = 0 }
      bump(server.httpServer)
      server.httpServer?.on?.('listening', () => bump(server.httpServer))
    },
    proxy: {
      '/api': {
        target: 'http://localhost:8766',
        changeOrigin: true
      },
      '/uploads': {
        target: 'http://localhost:8766',
        changeOrigin: true
      }
    }
  }
})
