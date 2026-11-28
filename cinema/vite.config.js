import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import legacy from '@vitejs/plugin-legacy'
import { fileURLToPath, URL } from 'node:url'

// 影院站：独立前端，端口 8767；/api 代理到吾家后端 8766（数据互通）
export default defineConfig({
  plugins: [
    vue(),
    // 兼容旧电视的 WebView：构建时生成 ES5 转译版本 + polyfill
    legacy({
      targets: ['defaults', 'chrome >= 49', 'not IE 11'],
      modernPolyfills: true
    })
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  server: {
    host: '0.0.0.0',
    // 开发服务器端口（不自启动，npm run dev 手动起；生产端口 8767 见 preview）
    port: 3001,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8766',
        changeOrigin: true
      },
      // 用户头像等静态资源（/uploads/avatars/...）同样走吾家后端
      '/uploads': {
        target: 'http://127.0.0.1:8766',
        changeOrigin: true
      }
    }
  },
  // 生产构建预览：npm run preview 用 8767 端口托管 dist/，电视端 URL 不变
  preview: {
    host: '0.0.0.0',
    port: 8767,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8766',
        changeOrigin: true
      },
      '/uploads': {
        target: 'http://127.0.0.1:8766',
        changeOrigin: true
      }
    }
  }
})
