/**
 * 控制栏组件 - 浮动在view左上角的浏览器导航控制栏
 * 可拖动（GPU加速transform）、折叠/展开、地址栏收缩动画
 * 显示当前页面URL，非URL输入自动Bing搜索
 */

export interface ControlBarActions {
  onBack?: () => void
  onForward?: () => void
  onRefresh?: () => void
  onNavigate?: (url: string) => void
  onToggleTouchSimulation?: (enabled: boolean) => void
}

export class ControlBar {
  private container: HTMLElement
  private actions: ControlBarActions
  private collapsed = false
  private dragging = false
  private dragStartX = 0
  private dragStartY = 0
  private posX = 8
  private posY = 8

  /// 当前URL（独立于输入框文本的状态变量）
  private _currentUrl = ''
  /// 触摸模拟状态
  private _touchSimulation = false

  private barEl!: HTMLDivElement
  private urlInput!: HTMLInputElement
  private collapseBtn!: HTMLButtonElement
  private dragHandle!: HTMLDivElement
  private touchToggleBtn!: HTMLButtonElement

  constructor(parent: HTMLElement, actions: ControlBarActions) {
    this.container = parent
    this.actions = actions
    this.render()
  }

  private render(): void {
    this.barEl = document.createElement('div')
    this.barEl.className = 'control-bar'

    this.barEl.innerHTML = `
      <div class="cb-drag-handle" title="拖动移动">
        <svg viewBox="0 0 16 16" width="14" height="14"><circle cx="4" cy="4" r="2"/><circle cx="12" cy="4" r="2"/><circle cx="4" cy="8" r="2"/><circle cx="12" cy="8" r="2"/><circle cx="4" cy="12" r="2"/><circle cx="12" cy="12" r="2"/></svg>
      </div>
      <div class="cb-buttons">
        <button class="cb-btn" id="cb-back" title="后退">
          <svg viewBox="0 0 16 16" width="16" height="16"><path d="M11 3L6 8l5 5" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round"/></svg>
        </button>
        <button class="cb-btn" id="cb-forward" title="前进">
          <svg viewBox="0 0 16 16" width="16" height="16"><path d="M5 3l5 5-5 5" stroke="currentColor" fill="none" stroke-width="2" stroke-linecap="round"/></svg>
        </button>
        <button class="cb-btn" id="cb-refresh" title="刷新">
          <svg viewBox="0 0 16 16" width="16" height="16"><path d="M2 8a6 6 0 0110.5-4M14 8a6 6 0 01-10.5 4M2 2v4h4M14 14v-4h-4" stroke="currentColor" fill="none" stroke-width="1.5" stroke-linecap="round"/></svg>
        </button>
      </div>
      <div class="cb-url-wrap">
        <input class="cb-url" type="text" placeholder="输入网址或搜索..." spellcheck="false" />
      </div>
      <button class="cb-btn cb-touch-toggle" id="cb-touch" title="模拟移动设备输入">
        <svg viewBox="0 0 16 16" width="16" height="16"><path d="M5.5 1C4.67 1 4 1.67 4 2.5v5.05c-.22-.03-.44-.05-.67-.05A2.5 2.5 0 00.83 10l4.5 4.84A2.5 2.5 0 007.28 15H12a3 3 0 003-3V6.5A3.5 3.5 0 0011.5 3H7.3a2.5 2.5 0 00-1.8.74V2.5C5.5 1.67 4.83 1 4 1h-.5A1.5 1.5 0 002 2.5v3a.5.5 0 001 0v-3A.5.5 0 013.5 2h.5a.5.5 0 01.5.5V9a.5.5 0 001 0V2.5A.5.5 0 016 2h1.5a.5.5 0 01.5.5V9a.5.5 0 001 0V2.5A1.5 1.5 0 007.5 1H5.5z" fill="currentColor"/></svg>
      </button>
      <button class="cb-btn cb-collapse" id="cb-collapse" title="折叠">
        <svg viewBox="0 0 16 16" width="14" height="14"><path d="M4 6l4 4 4-4" stroke="currentColor" fill="none" stroke-width="2"/></svg>
      </button>
    `

    this.dragHandle = this.barEl.querySelector('.cb-drag-handle')!
    this.urlInput = this.barEl.querySelector('.cb-url')!
    this.collapseBtn = this.barEl.querySelector('#cb-collapse')!
    this.touchToggleBtn = this.barEl.querySelector('#cb-touch')!

    this.bindEvents()
    this.container.appendChild(this.barEl)
  }

  private bindEvents(): void {
    this.barEl.querySelector('#cb-back')!.addEventListener('click', (e) => {
      e.stopPropagation(); this.actions.onBack?.()
    })
    this.barEl.querySelector('#cb-forward')!.addEventListener('click', (e) => {
      e.stopPropagation(); this.actions.onForward?.()
    })
    this.barEl.querySelector('#cb-refresh')!.addEventListener('click', (e) => {
      e.stopPropagation(); this.actions.onRefresh?.()
    })

    this.urlInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        const raw = this.urlInput.value.trim()
        if (!raw) return
        let url: string
        /// 检查是否为有效URL（含协议），否则作为Bing搜索
        if (/^(https?:\/\/|file:\/\/|data:)/i.test(raw)) {
          url = raw
        } else if (/^[a-zA-Z0-9][-a-zA-Z0-9]*\.[a-zA-Z]{2,}(\/|$)/.test(raw)) {
          url = 'https://' + raw
        } else {
          url = 'https://www.bing.com/search?q=' + encodeURIComponent(raw)
        }
        this.actions.onNavigate?.(url)
        this.urlInput.blur()
      }
      e.stopPropagation()
    })

    this.urlInput.addEventListener('focus', () => {
      this.urlInput.parentElement!.classList.add('cb-url-expanded')
    })
    this.urlInput.addEventListener('blur', () => {
      this.urlInput.parentElement!.classList.remove('cb-url-expanded')
    })

    this.collapseBtn.addEventListener('click', () => {
      this.collapsed = !this.collapsed
      if (this.collapsed) {
        this.barEl.classList.add('cb-collapsed')
        this.collapseBtn.querySelector('svg')!.innerHTML =
          '<path d="M6 4l4 4-4 4" stroke="currentColor" fill="none" stroke-width="2"/>'
        this.collapseBtn.title = '展开'
      } else {
        this.barEl.classList.remove('cb-collapsed')
        this.collapseBtn.querySelector('svg')!.innerHTML =
          '<path d="M4 6l4 4 4-4" stroke="currentColor" fill="none" stroke-width="2"/>'
        this.collapseBtn.title = '折叠'
      }
    })

    this.touchToggleBtn.addEventListener('click', () => {
      this._touchSimulation = !this._touchSimulation
      this.updateTouchToggleAppearance()
      this.actions.onToggleTouchSimulation?.(this._touchSimulation)
    })

    // GPU加速拖动：使用 transform:translate() 替代 left/top，无回流
    this.dragHandle.addEventListener('mousedown', (e) => {
      this.dragging = true
      this.dragStartX = e.clientX - this.posX
      this.dragStartY = e.clientY - this.posY
      e.preventDefault()
    })
    const onMove = (e: MouseEvent) => {
      if (!this.dragging) return
      this.posX = Math.max(0, e.clientX - this.dragStartX)
      this.posY = Math.max(0, e.clientY - this.dragStartY)
      this.barEl.style.transform = `translate3d(${this.posX}px,${this.posY}px,0)`
    }
    const onUp = () => { this.dragging = false }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }

  /// 获取当前URL状态
  get currentUrl(): string {
    return this._currentUrl
  }

  /// 是否处于触摸模拟模式
  get touchSimulation(): boolean {
    return this._touchSimulation
  }

  /// 由外部设置触摸模拟状态（用于初始同步和外部切换）
  setTouchSimulation(enabled: boolean): void {
    this._touchSimulation = enabled
    this.updateTouchToggleAppearance()
  }

  /// 更新触摸切换按钮外观
  private updateTouchToggleAppearance(): void {
    if (this._touchSimulation) {
      this.touchToggleBtn.style.color = 'rgba(66,184,131,0.9)'
      this.touchToggleBtn.style.background = 'rgba(66,184,131,0.12)'
      this.touchToggleBtn.title = '触摸模拟：开（点击关闭）'
    } else {
      this.touchToggleBtn.style.color = 'rgba(255,255,255,0.6)'
      this.touchToggleBtn.style.background = 'transparent'
      this.touchToggleBtn.title = '模拟移动设备输入'
    }
  }

  /// 设置地址栏URL（不触发导航），用于同步服务器推送的URL变更
  /// 当用户正在输入时不干扰，仅更新内部状态
  setUrl(url: string): void {
    this._currentUrl = url
    if (document.activeElement !== this.urlInput) {
      this.urlInput.value = url
    }
  }

  dispose(): void {
    this.barEl?.remove()
  }
}
