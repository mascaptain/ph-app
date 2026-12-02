import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

const REAL_CLIENT = fileURLToPath(new URL('./src/supabase.js', import.meta.url))
const DEMO_CLIENT = fileURLToPath(new URL('./src/demo/supabase-demo.js', import.meta.url))

// Mode demo (npm run demo) : le client Supabase est remplace par un client en memoire.
// En build normal ce plugin n'existe pas : la production ne contient rien du mode demo.
const demoClient = () => ({
  name: 'ph-demo-client',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (!importer || importer === DEMO_CLIENT) return null
    const r = await this.resolve(source, importer, { ...options, skipSelf: true })
    return r && r.id === REAL_CLIENT ? DEMO_CLIENT : null
  },
})

export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === 'demo' ? [demoClient()] : [])],
  build: {
    // Le catalogue et React changent a des rythmes tres differents de l'application :
    // les separer permet au navigateur de garder en cache ce qui ne bouge pas.
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('src/catalog.js')) return 'catalogue'
          if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) return 'react'
          if (id.includes('node_modules/@supabase')) return 'supabase'
        },
      },
    },
    chunkSizeWarningLimit: 700,
  },
}))
