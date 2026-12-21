import { defineConfig, minimal2023Preset } from '@vite-pwa/assets-generator/config';

// Generates 64/192/512 (any + maskable) and the 180 apple-touch icon from public/icon.svg.
// Run: npx pwa-assets-generator   (outputs are committed under public/)
export default defineConfig({
  preset: {
    ...minimal2023Preset,
    transparent: { sizes: [192, 512], favicons: [] },
    maskable: { sizes: [192, 512], padding: 0.2, resizeOptions: { background: '#0B1B4D' } },
    apple: { sizes: [180], padding: 0.1, resizeOptions: { background: '#0B1B4D' } },
  },
  images: ['public/icon.svg'],
});
