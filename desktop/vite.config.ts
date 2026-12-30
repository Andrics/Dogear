import { defineConfig } from 'vite'

// Packs the one library that the Windows program itself uses, since the installer takes no others.
export default defineConfig({
  publicDir: false,
  build: {
    ssr: 'desktop/youtube/mux.js',
    outDir: 'desktop/built',
    target: 'node24',
    minify: true,
  },
  ssr: { noExternal: true },
})
