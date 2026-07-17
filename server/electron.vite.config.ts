/**
 * @type {import('electron-vite').UserConfig}
 */

import { defineConfig } from 'electron-vite'

export default defineConfig({
  main: {
    build: {
      minify: true,
      rollupOptions: {
        output: {
          format: 'es',
          minify: true
        }
      }
    }
  },
  preload: {
    build: {
      minify: true,
      rollupOptions: {
        output: {
          format: 'es',
          minify: true
        }
      }
    }
  }
})
