import {
  ShadowWolfAPI,
  type SessionInfo,
  type CreateSessionOptions,
  type SessionState,
} from '@shadow-wolf/runtime'

type Page = 'login' | 'main'
type ToastType = 'success' | 'error' | 'warning'

export class App {
  private root: HTMLElement
  private api: ShadowWolfAPI | null = null
  private currentPage: Page = 'login'
  private token: string = ''
  private sessionList: SessionInfo[] = []
  private isLoading: boolean = false
  private toastContainer: HTMLElement | null = null
  /// 正在创建的session ID集合（用于显示loading spinner）
  private creatingSessions: Set<string> = new Set()

  constructor() {
    this.root = document.getElementById('app')!
  }

  mount(): void {
    const savedToken = localStorage.getItem('sw_token')
    if (savedToken) {
      this.token = savedToken
      this.api = new ShadowWolfAPI(window.location.origin)
      this.api.verifyToken(this.token).then((result) => {
        if (result.valid) {
          this.api!.setToken(this.token)
          this.currentPage = 'main'
          this.render()
          this.loadSessions()
        } else {
          localStorage.removeItem('sw_token')
          this.api = null
          this.showToast('Token已失效，请重新登录', 'warning')
          this.render()
        }
      }).catch(() => {
        this.api = null
        this.render()
      })
      return
    }
    this.render()
  }

  private render(): void {
    switch (this.currentPage) {
      case 'login': this.renderLogin(); break
      case 'main': this.renderMain(); break
    }
  }

  // ══════ 登录 ════════════════════════════════════════════

  private renderLogin(): void {
    this.root.innerHTML = ''

    const page = this.el('div', 'login-page')
    const card = this.el('div', 'login-card')

    const title = this.el('h1', 'login-title')
    title.textContent = 'ShadowWolf'
    const subtitle = this.el('p', 'login-subtitle')
    subtitle.textContent = '管理控制台'

    const tokenGroup = this.el('div', 'form-group')
    const tokenLabel = this.el('label', 'form-label')
    tokenLabel.textContent = 'JWT Token'
    tokenLabel.setAttribute('for', 'login-token')
    const tokenInput = document.createElement('input')
    tokenInput.type = 'password'
    tokenInput.id = 'login-token'
    tokenInput.className = 'form-input'
    tokenInput.placeholder = '请输入JWT Token'
    tokenInput.value = this.token
    tokenGroup.append(tokenLabel, tokenInput)

    const connectBtn = this.el('button', 'btn btn-primary btn-block')
    connectBtn.textContent = '连接'
    connectBtn.id = 'login-submit'

    connectBtn.addEventListener('click', async () => {
      this.token = tokenInput.value.trim()
      await this.handleLogin()
    })
    tokenInput.addEventListener('keydown', async (e) => {
      if (e.key === 'Enter') {
        this.token = tokenInput.value.trim()
        await this.handleLogin()
      }
    })

    card.append(title, subtitle, tokenGroup, connectBtn)
    page.appendChild(card)
    this.root.appendChild(page)
  }

  private async handleLogin(): Promise<void> {
    if (!this.token) { this.showToast('请输入JWT Token', 'warning'); return }
    try {
      this.api = new ShadowWolfAPI(window.location.origin)
      const result = await this.api.verifyToken(this.token)
      if (!result.valid) {
        this.api = null
        this.showToast(`Token无效: ${result.error ?? '验证失败'}`, 'error')
        return
      }
      this.api.setToken(this.token)
      localStorage.setItem('sw_token', this.token)
      this.currentPage = 'main'
      this.render()
      await this.loadSessions()
    } catch (err) {
      this.api = null
      this.showToast(`连接失败: ${this.getErrorMessage(err)}`, 'error')
    }
  }

  // ══════ 主页 ════════════════════════════════════════════

  private renderMain(): void {
    this.root.innerHTML = ''

    const page = this.el('div', 'main-page')

    const header = this.el('div', 'main-header')
    const title = this.el('h1', 'main-title')
    title.innerHTML = '<span>Session</span> 管理'

    const actions = this.el('div', 'header-actions')
    const createBtn = this.el('button', 'btn btn-primary')
    createBtn.textContent = '+ 创建新Session'
    createBtn.addEventListener('click', () => this.renderCreateDialog())

    const refreshBtn = this.el('button', 'btn btn-secondary')
    refreshBtn.textContent = '刷新'
    refreshBtn.addEventListener('click', () => this.loadSessions())

    const logoutBtn = this.el('button', 'btn btn-secondary')
    logoutBtn.textContent = '退出'
    logoutBtn.addEventListener('click', () => this.handleLogout())

    actions.append(createBtn, refreshBtn, logoutBtn)
    header.append(title, actions)
    page.appendChild(header)

    if (this.isLoading) {
      const spinner = this.el('div', 'loading-spinner')
      spinner.appendChild(this.el('div', 'spinner'))
      page.appendChild(spinner)
    } else if (this.sessionList.length === 0 && this.creatingSessions.size === 0) {
      const empty = this.el('div', 'empty-state')
      const icon = this.el('div', 'empty-state-icon')
      icon.textContent = '📺'
      const text = this.el('p', 'empty-state-text')
      text.textContent = '暂无Session，点击上方按钮创建'
      empty.append(icon, text)
      page.appendChild(empty)
    } else {
      const grid = this.el('div', 'session-grid')
      for (const session of this.sessionList) {
        grid.appendChild(this.renderSessionCard(session))
      }
      page.appendChild(grid)
    }

    this.root.appendChild(page)
  }

  private renderSessionCard(session: SessionInfo): HTMLElement {
    const card = this.el('div', 'session-card')

    // Loading spinner（创建中）
    if (this.creatingSessions.has(session.id)) {
      const loadingOverlay = this.el('div', 'session-card-loading')
      loadingOverlay.appendChild(this.el('div', 'card-spinner'))
      card.appendChild(loadingOverlay)
    }

    const header = this.el('div', 'session-card-header')
    const name = this.el('div', 'session-name')
    name.textContent = session.name || session.id
    name.title = session.name || session.id

    const state = this.el('span', `session-state session-state--${session.state}`)
    state.textContent = this.getStateLabel(session.state)

    header.append(name, state)
    card.appendChild(header)

    if (session.user_id) {
      const userId = this.el('div', 'session-user-id')
      userId.textContent = `用户: ${session.user_id}`
      card.appendChild(userId)
    }

    const info = this.el('div', 'session-info')
    info.append(
      this.createInfoRow('URL', session.initial_url || '-'),
      this.createInfoRow('分辨率', `${session.width}×${session.height}`),
      this.createInfoRow('帧率', `${session.max_frame_rate} fps`),
      this.createInfoRow('创建时间', this.formatTime(session.created_at)),
    )
    card.appendChild(info)

    const actions = this.el('div', 'session-actions')

    // 连接按钮：creating 和 recovering 状态下不可点击
    const connectBtn = this.el('button', 'btn btn-primary btn-sm') as HTMLButtonElement
    const isReady = session.state === 'running' || session.state === 'stopped'
    const stateLabels: Record<string, string> = {
      creating: '启动中...',
      recovering: '恢复中...',
    }
    connectBtn.textContent = stateLabels[session.state] || '连接'
    connectBtn.disabled = !isReady
    if (!isReady) {
      connectBtn.style.opacity = '0.5'
      connectBtn.style.cursor = 'not-allowed'
    }
    connectBtn.addEventListener('click', () => this.navigateToView(session.id))

    const editBtn = this.el('button', 'btn btn-secondary btn-sm')
    editBtn.textContent = '编辑'
    editBtn.addEventListener('click', () => this.renderEditDialog(session))

    const deleteBtn = this.el('button', 'btn btn-danger btn-sm')
    deleteBtn.textContent = '删除'
    deleteBtn.addEventListener('click', () => this.confirmDelete(session))

    actions.append(connectBtn, editBtn, deleteBtn)
    card.appendChild(actions)

    return card
  }

  // ══════ 创建对话框 ════════════════════════════════════════

  private renderCreateDialog(): void {
    this.showDialog('创建新Session', (body, dialogEl) => {
      const nameInput = this.createFormField(body, '名称', 'session-name', 'text', '我的Session')
      const urlInput = this.createFormField(body, '初始URL', 'session-url', 'text', 'https://example.com')
      const urlError = this.el('div', 'form-error')
      urlError.textContent = '请输入有效的URL地址'
      urlInput.parentElement!.appendChild(urlError)

      const resRow = this.el('div', 'form-row')
      const widthGroup = this.el('div', 'form-group')
      const widthLabel = this.el('label', 'form-label')
      widthLabel.textContent = '宽度'; widthLabel.setAttribute('for', 'session-width')
      const widthInput = document.createElement('input')
      widthInput.type = 'number'; widthInput.id = 'session-width'
      widthInput.className = 'form-input'; widthInput.value = '1920'
      widthGroup.append(widthLabel, widthInput)

      const heightGroup = this.el('div', 'form-group')
      const heightLabel = this.el('label', 'form-label')
      heightLabel.textContent = '高度'; heightLabel.setAttribute('for', 'session-height')
      const heightInput = document.createElement('input')
      heightInput.type = 'number'; heightInput.id = 'session-height'
      heightInput.className = 'form-input'; heightInput.value = '1080'
      heightGroup.append(heightLabel, heightInput)
      resRow.append(widthGroup, heightGroup)
      body.appendChild(resRow)

      const fpsInput = this.createFormField(body, '最大帧率', 'session-fps', 'number', '30')
      const uaInput = this.createFormField(body, 'User Agent', 'session-ua', 'text', '')
      this.createUaShortcuts(body, uaInput)

      return async () => {
        const url = urlInput.value.trim()
        // URL校验
        if (url && !isValidUrl(url)) {
          urlError.classList.add('visible')
          urlInput.classList.add('input-error')
          throw new Error('URL格式无效')
        }
        urlError.classList.remove('visible')
        urlInput.classList.remove('input-error')

        const opts: CreateSessionOptions = {
          name: nameInput.value.trim() || undefined,
          initial_url: url || undefined,
          width: parseInt(widthInput.value) || undefined,
          height: parseInt(heightInput.value) || undefined,
          max_frame_rate: parseInt(fpsInput.value) || undefined,
          user_agent: uaInput.value.trim() || undefined,
        }
        await this.handleCreate(opts, dialogEl)
      }
    })
  }

  // ══════ 编辑对话框 ════════════════════════════════════════

  private renderEditDialog(session: SessionInfo): void {
    this.showDialog('编辑Session', (body) => {
      const nameInput = this.createFormField(body, '名称', 'edit-name', 'text', 'Session名称', session.name)
      const urlInput = this.createFormField(body, '初始URL', 'edit-url', 'text', 'https://example.com', session.initial_url)
      const urlError = this.el('div', 'form-error')
      urlError.textContent = '请输入有效的URL地址'
      urlInput.parentElement!.appendChild(urlError)

      const resRow = this.el('div', 'form-row')
      const widthGroup = this.el('div', 'form-group')
      const widthLabel = this.el('label', 'form-label')
      widthLabel.textContent = '宽度'; widthLabel.setAttribute('for', 'edit-width')
      const widthInput = document.createElement('input')
      widthInput.type = 'number'; widthInput.id = 'edit-width'
      widthInput.className = 'form-input'; widthInput.value = String(session.width)
      widthGroup.append(widthLabel, widthInput)

      const heightGroup = this.el('div', 'form-group')
      const heightLabel = this.el('label', 'form-label')
      heightLabel.textContent = '高度'; heightLabel.setAttribute('for', 'edit-height')
      const heightInput = document.createElement('input')
      heightInput.type = 'number'; heightInput.id = 'edit-height'
      heightInput.className = 'form-input'; heightInput.value = String(session.height)
      heightGroup.append(heightLabel, heightInput)
      resRow.append(widthGroup, heightGroup)
      body.appendChild(resRow)

      const fpsInput = this.createFormField(body, '最大帧率', 'edit-fps', 'number', '30', String(session.max_frame_rate))
      const uaInput = this.createFormField(body, 'User Agent', 'edit-ua', 'text', '', session.user_agent)
      this.createUaShortcuts(body, uaInput)

      return async () => {
        const url = urlInput.value.trim()
        if (url && !isValidUrl(url)) {
          urlError.classList.add('visible')
          urlInput.classList.add('input-error')
          throw new Error('URL格式无效')
        }
        urlError.classList.remove('visible')
        urlInput.classList.remove('input-error')

        const trimmedName = nameInput.value.trim()
        const trimmedUrl = urlInput.value.trim()
        const trimmedUa = uaInput.value.trim()
        const w = parseInt(widthInput.value)
        const h = parseInt(heightInput.value)
        const fps = parseInt(fpsInput.value)

        // 只发送与当前值不同的字段，保留原有值
        const updates: Record<string, unknown> = {}
        if (trimmedName !== session.name) updates.name = trimmedName
        if (trimmedUrl !== session.initial_url) updates.initial_url = trimmedUrl
        if (!isNaN(w) && w !== session.width) updates.width = w
        if (!isNaN(h) && h !== session.height) updates.height = h
        if (!isNaN(fps) && fps !== session.max_frame_rate) updates.max_frame_rate = fps
        if (trimmedUa !== session.user_agent) updates.user_agent = trimmedUa
        // state 由服务器管理，不在编辑中发送

        if (Object.keys(updates).length === 0) {
          return // nothing changed
        }
        await this.handleUpdate(session.id, updates)
      }
    })
  }

  // ══════ 对话框框架 ════════════════════════════════════════

  private showDialog(
    titleText: string,
    buildContent: (body: HTMLElement, dialogEl?: HTMLElement) => (() => Promise<void>) | null
  ): void {
    this.closeDialog()

    const overlay = this.el('div', 'dialog-overlay')
    const dialog = this.el('div', 'dialog')

    const header = this.el('div', 'dialog-header')
    const title = this.el('h2', 'dialog-title')
    title.textContent = titleText
    const closeBtn = this.el('button', 'dialog-close')
    closeBtn.textContent = '✕'
    closeBtn.addEventListener('click', () => this.closeDialog())
    header.append(title, closeBtn)

    const body = this.el('div', 'dialog-body')
    const submitHandler = buildContent(body, dialog)

    const footer = this.el('div', 'dialog-footer')
    const cancelBtn = this.el('button', 'btn btn-secondary')
    cancelBtn.textContent = '取消'
    cancelBtn.addEventListener('click', () => this.closeDialog())

    const confirmBtn = this.el('button', 'btn btn-primary')
    confirmBtn.textContent = '确认'
    if (submitHandler) {
      confirmBtn.addEventListener('click', async () => {
        confirmBtn.setAttribute('disabled', '')
        confirmBtn.textContent = '处理中...'
        try {
          await submitHandler()
          this.closeDialog()
        } catch (err) {
          this.showToast(`操作失败: ${this.getErrorMessage(err)}`, 'error')
          confirmBtn.removeAttribute('disabled')
          confirmBtn.textContent = '确认'
        }
      })
    }

    footer.append(cancelBtn, confirmBtn)
    dialog.append(header, body, footer)
    overlay.appendChild(dialog)

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) this.closeDialog()
    })
    const escHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { this.closeDialog(); document.removeEventListener('keydown', escHandler) }
    }
    document.addEventListener('keydown', escHandler)
    document.body.appendChild(overlay)
  }

  private closeDialog(): void {
    const overlay = document.querySelector('.dialog-overlay')
    if (overlay) overlay.remove()
  }

  private confirmDelete(session: SessionInfo): void {
    this.showDialog('确认删除', (body) => {
      const text = this.el('p', 'confirm-text')
      text.textContent = `确定要删除Session "${session.name || session.id}" 吗？此操作不可撤销。`
      body.appendChild(text)
      return async () => { await this.handleDelete(session.id) }
    })
  }

  // ══════ 业务逻辑 ══════════════════════════════════════════

  private async loadSessions(): Promise<void> {
    if (!this.api) return
    this.isLoading = true
    this.renderMain()
    try {
      this.sessionList = await this.api.listSessions()
    } catch (err) {
      this.showToast(`加载Session失败: ${this.getErrorMessage(err)}`, 'error')
      this.sessionList = []
    } finally {
      this.isLoading = false
      this.renderMain()
    }
  }

  /** 异步创建Session：先创建card+spinner，不阻塞UI */
  private async handleCreate(opts: CreateSessionOptions, dialogEl?: HTMLElement): Promise<void> {
    if (!this.api) return

    // 立即关闭对话框
    this.closeDialog()

    // 乐观UI：先添加临时card
    const tempCard = this.addTempCard(opts)

    try {
      const session = await this.api.createSession(opts)
      // 移除临时card
      if (tempCard) tempCard.remove()
      this.showToast('Session创建成功', 'success')
      await this.loadSessions()
    } catch (err) {
      if (tempCard) tempCard.remove()
      this.showToast(`创建失败: ${this.getErrorMessage(err)}`, 'error')
      await this.loadSessions()
    }
  }

  /** 添加临时card显示加载状态 */
  private addTempCard(opts: CreateSessionOptions): HTMLElement | null {
    const grid = document.querySelector('.session-grid')
    if (!grid) return null

    const tempId = `temp-${Date.now()}`
    const tempSession: SessionInfo = {
      id: tempId,
      user_id: '',
      name: opts.name || '创建中...',
      state: 'creating',
      initial_url: opts.initial_url || '',
      width: opts.width || 1920,
      height: opts.height || 1080,
      max_frame_rate: opts.max_frame_rate || 30,
      user_agent: opts.user_agent || '',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }
    this.creatingSessions.add(tempId)
    this.sessionList.push(tempSession)

    const card = this.renderSessionCard(tempSession)
    grid.appendChild(card)
    return card
  }

  private async handleUpdate(sessionId: string, updates: Record<string, unknown>): Promise<void> {
    if (!this.api) return
    await this.api.updateSession(sessionId, updates)
    this.showToast('Session更新成功', 'success')
    await this.loadSessions()
  }

  private async handleDelete(sessionId: string): Promise<void> {
    if (!this.api) return
    await this.api.deleteSession(sessionId)
    this.showToast('Session已删除', 'success')
    await this.loadSessions()
  }

  private handleLogout(): void {
    localStorage.removeItem('sw_token')
    this.token = ''; this.api = null; this.sessionList = []
    this.currentPage = 'login'
    this.render()
  }

  private navigateToView(sessionId: string): void {
    window.open(`/view.html?sessionId=${sessionId}`, '_blank')
  }

  // ══════ 工具 ══════════════════════════════════════════════

  private el(tag: string, className: string): HTMLElement {
    const e = document.createElement(tag)
    e.className = className
    return e
  }

  private createInfoRow(label: string, value: string): HTMLElement {
    const row = this.el('div', 'session-info-row')
    const labelEl = this.el('span', 'session-info-label')
    labelEl.textContent = label
    const valueEl = this.el('span', 'session-info-value')
    valueEl.textContent = value
    row.append(labelEl, valueEl)
    return row
  }

  private createFormField(
    container: HTMLElement,
    labelText: string,
    inputId: string,
    type: string,
    placeholder: string,
    value?: string
  ): HTMLInputElement {
    const group = this.el('div', 'form-group')
    const label = this.el('label', 'form-label')
    label.textContent = labelText
    label.setAttribute('for', inputId)
    const input = document.createElement('input')
    input.type = type; input.id = inputId; input.className = 'form-input'
    input.placeholder = placeholder
    if (value !== undefined) input.value = value
    group.append(label, input)
    container.appendChild(group)
    return input
  }

  /// 创建UA快捷填入按钮组
  private createUaShortcuts(container: HTMLElement, uaInput: HTMLInputElement): void {
    const presets: Array<{ label: string; ua: string }> = [
      {
        label: '当前浏览器',
        ua: navigator.userAgent,
      },
      {
        label: 'iPhone',
        ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
      },
      {
        label: 'Android',
        ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      },
      {
        label: 'Windows',
        ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      },
    ]

    const row = this.el('div', 'ua-shortcuts')
    const label = this.el('span', 'ua-shortcuts-label')
    label.textContent = '快捷填入：'
    row.appendChild(label)

    for (const preset of presets) {
      const chip = this.el('button', 'ua-chip')
      chip.textContent = preset.label
      chip.title = preset.label === '当前浏览器' ? navigator.userAgent : preset.ua
      chip.addEventListener('click', (e) => {
        e.preventDefault()
        uaInput.value = preset.ua
        uaInput.focus()
      })
      row.appendChild(chip)
    }

    // 追加到UA输入框所在form-group后面
    uaInput.parentElement!.after(row)
  }

  private getStateLabel(state: SessionState): string {
    const labels: Record<SessionState, string> = {
      creating: '启动中',
      recovering: '恢复中',
      running: '运行中',
      stopped: '已停止',
      error: '错误',
    }
    return labels[state] || state
  }

  private formatTime(isoString: string): string {
    try {
      return new Date(isoString).toLocaleString('zh-CN', {
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit',
      })
    } catch { return isoString }
  }

  private getErrorMessage(err: unknown): string {
    if (err instanceof Error) return err.message
    if (typeof err === 'string') return err
    return '未知错误'
  }

  private showToast(message: string, type: ToastType = 'success'): void {
    if (!this.toastContainer) {
      const container = this.el('div', 'toast-container')
      document.body.appendChild(container)
      this.toastContainer = container
    }
    const toast = this.el('div', `toast toast-${type}`)
    toast.textContent = message
    this.toastContainer.appendChild(toast)
    setTimeout(() => {
      toast.style.animation = 'toast-out 0.3s ease forwards'
      setTimeout(() => toast.remove(), 300)
    }, 3000)
  }
}

/// URL校验
function isValidUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    // 可能缺少协议，尝试补上再校验
    if (/^[a-zA-Z0-9][-a-zA-Z0-9]*\.[a-zA-Z]{2,}(\/|$)/.test(url)) {
      try {
        const u = new URL('https://' + url)
        return u.protocol === 'https:'
      } catch { return false }
    }
    return false
  }
}
