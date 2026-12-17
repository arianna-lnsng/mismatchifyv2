import { defineConfig } from 'vite'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const projectRoot = dirname(fileURLToPath(import.meta.url))
const viewsRoot = resolve(projectRoot, 'views')

export default defineConfig({
  root: viewsRoot,
  envDir: projectRoot,

  build: {
    rolldownOptions: {
      input: {
        index: resolve(viewsRoot, 'index.html'),
        dashboard: resolve(viewsRoot, 'dashboard.html'),
        invite: resolve(viewsRoot, 'invite.html'),
        mismatch: resolve(viewsRoot, 'mismatch.html')
      }
    }
  },

  server: {
    proxy: {
      '/api': 'http://127.0.0.1:3000'
    }
  }
})
