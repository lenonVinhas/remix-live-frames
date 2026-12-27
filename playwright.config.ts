import { existsSync } from 'node:fs'

import { defineConfig } from 'playwright/test'

function resolveChannel(): string | undefined {
  if (process.env.PLAYWRIGHT_CHANNEL !== undefined) {
    return process.env.PLAYWRIGHT_CHANNEL || undefined
  }
  if (process.platform === 'darwin' && existsSync('/Applications/Google Chrome.app')) {
    return 'chrome'
  }
  return undefined
}

let channel = resolveChannel()

export default defineConfig({
  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
        ...(channel ? { channel } : {}),
      },
    },
  ],
})
