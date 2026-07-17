import { setupMobileViewport, preventDefaultTouchBehavior } from '@shadow-wolf/runtime'
import { App } from './app'

setupMobileViewport()
preventDefaultTouchBehavior(document.body)

const params = new URLSearchParams(window.location.search)
const sessionId = params.get('sessionId')
// token: 同源下直接读取登录时存储的token，无需额外传递
const token = localStorage.getItem('sw_token')

if (!sessionId || !token) {
  const app = document.getElementById('app')!
  const el = document.createElement('div')
  el.className = 'status-overlay error'
  el.innerHTML = `
    <div class="error-icon">✕</div>
    <div class="status-text">
      缺少必要参数<br>
      需要: sessionId, token<br>
      <small>请先从管理页面登录并连接</small>
    </div>
  `
  app.appendChild(el)
  throw new Error('缺少必要参数: sessionId, token')
}

const app = new App(sessionId, token)
app.start()

window.addEventListener('beforeunload', () => {
  app.disconnect()
})
