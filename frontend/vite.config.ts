import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

function localApiTarget(value: string) {
  const target = URL.parse(value)
  if (
    !target || !['http:', 'https:'].includes(target.protocol)
    || !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)
  ) {
    throw new Error('PINFRAME_API_TARGET must be a loopback HTTP or HTTPS address.')
  }
  return target.href
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', 'PINFRAME_')
  const target = localApiTarget(env.PINFRAME_API_TARGET || 'http://127.0.0.1:8000')
  const proxy = { '/api': { target, changeOrigin: false } }
  return {
    plugins: [react()],
    server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy },
    preview: { host: '127.0.0.1', port: 5173, strictPort: true, proxy },
  }
})
