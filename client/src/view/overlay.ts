/// 性能叠加层 - 类似NVIDIA性能面板，在右上角显示延迟/帧率/分辨率/编码器
/// 可拖动（GPU加速transform），折叠展开动画

export class PerformanceOverlay {
  private container: HTMLDivElement
  private fpsDisplay: HTMLSpanElement
  private latencyDisplay: HTMLSpanElement
  private resolutionDisplay: HTMLSpanElement
  private codecDisplay: HTMLSpanElement
  private toggleBtn: HTMLDivElement
  private content: HTMLDivElement
  private dragHandle: HTMLDivElement

  private frameCount = 0
  private lastFpsTime = 0
  private currentFps = 0
  private statsInterval: number | null = null
  private collapsed = false

  // 拖动状态
  private dragging = false
  private dragStartX = 0
  private dragStartY = 0
  private posX = 0
  private posY = 8
  private dragMoved = false

  constructor(parent: HTMLElement) {
    this.container = document.createElement('div')
    this.container.className = 'perf-overlay'
    // 初始位置：右上角
    this.container.style.transform = `translate3d(0px,8px,0)`

    // 拖动把手
    this.dragHandle = document.createElement('div')
    this.dragHandle.className = 'perf-drag-handle'
    this.dragHandle.innerHTML = `<svg viewBox="0 0 16 16" width="12" height="12"><circle cx="4" cy="4" r="2"/><circle cx="12" cy="4" r="2"/><circle cx="4" cy="8" r="2"/><circle cx="12" cy="8" r="2"/><circle cx="4" cy="12" r="2"/><circle cx="12" cy="12" r="2"/></svg>`

    // 折叠按钮
    this.toggleBtn = document.createElement('div')
    this.toggleBtn.className = 'perf-toggle'
    this.toggleBtn.textContent = '⚡'

    // 内容区域
    this.content = document.createElement('div')
    this.content.className = 'perf-content'

    const fpsRow = this.createRow('FPS')
    this.fpsDisplay = fpsRow.value

    const latencyRow = this.createRow('RTT')
    this.latencyDisplay = latencyRow.value

    const resRow = this.createRow('分辨率')
    this.resolutionDisplay = resRow.value

    const codecRow = this.createRow('编码')
    this.codecDisplay = codecRow.value

    this.content.appendChild(fpsRow.row)
    this.content.appendChild(latencyRow.row)
    this.content.appendChild(resRow.row)
    this.content.appendChild(codecRow.row)

    // 头部：拖动把手 + 折叠按钮
    const header = document.createElement('div')
    header.className = 'perf-header'
    header.appendChild(this.dragHandle)
    header.appendChild(this.toggleBtn)
    this.container.appendChild(header)
    this.container.appendChild(this.content)
    parent.appendChild(this.container)

    // 点击toggle折叠/展开（仅在非拖拽时生效）
    this.toggleBtn.addEventListener('click', () => {
      if (!this.dragMoved) this.toggle()
    })

    // 拖动：使用dragHandle + perf-header区域
    const onDragDown = (e: MouseEvent) => {
      this.dragging = true
      this.dragMoved = false
      this.dragStartX = e.clientX - this.posX
      this.dragStartY = e.clientY - this.posY
      e.preventDefault()
    }
    this.dragHandle.addEventListener('mousedown', onDragDown)

    const onMove = (e: MouseEvent) => {
      if (!this.dragging) return
      const rx = e.clientX - this.dragStartX
      const ry = e.clientY - this.dragStartY
      if (Math.abs(rx - this.posX) > 2 || Math.abs(ry - this.posY) > 2) {
        this.dragMoved = true
      }
      this.posX = rx
      this.posY = Math.max(0, ry)
      this.container.style.transform = `translate3d(${this.posX}px,${this.posY}px,0)`
    }
    const onUp = () => {
      this.dragging = false
      // 延迟重置，让click事件先判断
      setTimeout(() => { this.dragMoved = false }, 0)
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)

    this.lastFpsTime = performance.now()
    this.statsInterval = window.setInterval(() => {
      const now = performance.now()
      const elapsed = (now - this.lastFpsTime) / 1000
      this.currentFps = elapsed > 0 ? Math.round(this.frameCount / elapsed) : 0
      this.frameCount = 0
      this.lastFpsTime = now
      this.fpsDisplay.textContent = `${this.currentFps}`
    }, 1000)
  }

  private createRow(label: string): { row: HTMLDivElement; value: HTMLSpanElement } {
    const row = document.createElement('div')
    row.className = 'perf-row'
    const lbl = document.createElement('span')
    lbl.className = 'perf-label'
    lbl.textContent = label
    const val = document.createElement('span')
    val.className = 'perf-value'
    val.textContent = '--'
    row.appendChild(lbl)
    row.appendChild(val)
    return { row, value: val }
  }

  recordFrame(): void {
    this.frameCount++
  }

  updateLatency(rttMs: number): void {
    this.latencyDisplay.textContent = `${Math.round(rttMs)} ms`
  }

  setResolution(width: number, height: number): void {
    this.resolutionDisplay.textContent = `${width}×${height}`
  }

  setCodec(codec: string): void {
    this.codecDisplay.textContent = codec.toUpperCase()
  }

  toggle(): void {
    this.collapsed = !this.collapsed
    if (this.collapsed) {
      this.container.classList.add('perf-collapsed')
    } else {
      this.container.classList.remove('perf-collapsed')
    }
  }

  dispose(): void {
    if (this.statsInterval !== null) {
      clearInterval(this.statsInterval)
      this.statsInterval = null
    }
    this.container.remove()
  }
}

/// 注入叠加层样式
const style = document.createElement('style')
style.textContent = `
  .perf-overlay {
    position: fixed;
    top: 0;
    right: 8px;
    z-index: 9999;
    font-family: 'Consolas', 'Monaco', 'Courier New', monospace;
    font-size: 11px;
    color: rgba(255,255,255,0.7);
    background: rgba(0,0,0,0.45);
    border-radius: 6px;
    padding: 4px 6px;
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    border: 1px solid rgba(255,255,255,0.08);
    user-select: none;
    -webkit-user-select: none;
    pointer-events: auto;
    will-change: transform;
    transition: opacity 0.2s, padding 0.25s ease;
  }

  .perf-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
  }

  .perf-drag-handle {
    cursor: grab;
    display: flex;
    align-items: center;
    padding: 2px;
    opacity: 0.45;
    transition: opacity 0.15s;
  }
  .perf-drag-handle:hover { opacity: 1; }
  .perf-drag-handle:active { cursor: grabbing; }
  .perf-drag-handle svg { fill: rgba(255,255,255,0.6); }

  .perf-toggle {
    cursor: pointer;
    text-align: right;
    font-size: 14px;
    line-height: 1;
    padding: 2px 4px;
    opacity: 0.7;
    transition: opacity 0.15s, background 0.15s, transform 0.25s ease;
    border-radius: 4px;
  }
  .perf-toggle:hover { opacity: 1; }

  .perf-overlay.perf-collapsed .perf-toggle {
    transform: rotate(180deg);
  }

  .perf-content {
    margin-top: 4px;
    overflow: hidden;
    max-height: 120px;
    opacity: 1;
    transition: max-height 0.3s ease, opacity 0.25s ease, margin-top 0.25s ease;
  }

  .perf-overlay.perf-collapsed .perf-content {
    max-height: 0;
    opacity: 0;
    margin-top: 0;
  }

  .perf-overlay.perf-collapsed {
    padding: 4px 6px;
  }

  .perf-row {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    line-height: 1.6;
    white-space: nowrap;
  }

  .perf-label {
    color: rgba(255,255,255,0.45);
  }

  .perf-value {
    color: rgba(66,184,131,0.85);
    font-weight: bold;
    text-align: right;
    min-width: 60px;
  }
`
document.head.appendChild(style)
