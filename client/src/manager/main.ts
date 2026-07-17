import { setupMobileViewport } from '@shadow-wolf/runtime'
import { App } from './app'

setupMobileViewport()

const app = new App()
app.mount()
