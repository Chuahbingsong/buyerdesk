import { defineConfig, minimal2023Preset } from '@vite-pwa/assets-generator/config'

// `npm run pwa-assets` regenerates the PNG icons in public/ from public/favicon.svg.
export default defineConfig({
  headLinkOptions: { preset: '2023' },
  preset: minimal2023Preset,
  images: ['public/favicon.svg'],
})
