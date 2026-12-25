import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

// Lindera's program comes with its dictionary, as a download inside the app. Its own way to find
// the program would put a copy in the app, which is never used.
const leaveOutLindera = (): Plugin => ({
  name: 'leave-out-lindera',
  enforce: 'pre',
  transform(code, id) {
    if (!id.includes('lindera_wasm.js')) return
    return {
      code: code.replace(/new URL\('lindera_wasm_bg\.wasm', import\.meta\.url\)/, 'null'),
      map: null,
    }
  },
})

export default defineConfig({
  // Relative paths let the same build run from a web folder and inside the Windows and Android apps.
  base: './',
  worker: { format: 'es', plugins: () => [leaveOutLindera()] },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      workbox: { globPatterns: ['**/*.{js,css,html,svg,png,woff2}'] },
      manifest: {
        name: 'Dogear',
        short_name: 'Dogear',
        description: 'Learn a language by reading and listening to things you like.',
        theme_color: '#14523f',
        background_color: '#e8eeea',
        display: 'standalone',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
})
