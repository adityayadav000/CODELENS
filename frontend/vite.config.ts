import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/repos': 'http://localhost:3000',
      '/ask': 'http://localhost:3000',
      '/index': 'http://localhost:3000',
      '/health': 'http://localhost:3000',
    },
  },
})
