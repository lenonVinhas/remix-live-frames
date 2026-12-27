import { defineConfig } from 'playwright/test'

// Firefox and WebKit, after `npx playwright install firefox webkit`. Run with `npm run test:browsers`.
export default defineConfig({
  projects: [
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
})
