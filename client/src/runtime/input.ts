/**
 * 输入事件管理器
 * 使用隐藏textarea捕获键盘事件和IME组合输入，canvas处理鼠标/触摸事件
 * 支持坐标缩放以适配canvas显示尺寸与服务端webview尺寸的差异
 * 
 * 触摸模拟由服务端CDP Emulation API (Emulation.setTouchEmulationEnabled) 实现，
 * 客户端仅负责触摸光标显示和移动设备自动检测。
 */

import {
  InputEventType,
} from './types.js'
import type { InputEvent, MouseInputEvent, WheelInputEvent, KeyInputEvent } from './types.js'

/// 检测是否为移动设备（用于自动启用触摸光标）
function isMobileDevice(): boolean {
  return (
    navigator.maxTouchPoints > 0 ||
    'ontouchstart' in window ||
    /Android|iPhone|iPad|iPod|webOS|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent)
  )
}

/// ShadowWolf 输入事件管理器
export class InputManager {
  private serverWidth: number
  private serverHeight: number
  private attached = false
  private _touchSimulation = false

  private _touchCursorEl: HTMLElement | null = null

  // 存储事件处理函数引用，便于解绑
  private boundHandlers: Record<string, EventListener> = {}

  /// mousemove节流控制（每16ms最多发一次，~60fps）
  private lastMoveTime = 0
  private readonly MOVE_INTERVAL = 16

  /// 隐藏textarea用于IME组合输入和键盘事件
  private imeInput!: HTMLTextAreaElement

  /// IME组合状态：true时跳过keydown事件，等待compositionend
  private isComposing = false

  constructor(
    private readonly element: HTMLElement,
    private readonly sendCallback: (event: InputEvent) => void,
    serverWidth = 1280,
    serverHeight = 720,
    autoDetectMobile = true,
  ) {
    this.serverWidth = serverWidth
    this.serverHeight = serverHeight
    if (autoDetectMobile && isMobileDevice()) {
      this._touchSimulation = true
    }
  }

  /// 是否处于触摸模拟模式（控制光标显示）
  get touchSimulation(): boolean {
    return this._touchSimulation
  }

  setServerSize(width: number, height: number): void {
    this.serverWidth = width
    this.serverHeight = height
  }

  /// 设置触摸模拟模式（仅控制光标，CDP负责实际触摸事件转换）
  setTouchSimulation(enabled: boolean): void {
    if (this._touchSimulation === enabled) return
    this._touchSimulation = enabled
    if (enabled) {
      this.element.classList.add('touch-simulation')
    } else {
      this.element.classList.remove('touch-simulation')
      // 关闭时隐藏触摸光标
      if (this._touchCursorEl) {
        this._touchCursorEl.style.display = 'none'
        this._touchCursorEl.style.opacity = '0'
      }
    }
  }

  attach(): void {
    if (this.attached) return
    this.attached = true

    // 创建隐藏textarea（捕获取键盘和IME事件）
    this.imeInput = document.createElement('textarea')
    this.imeInput.setAttribute('autocomplete', 'off')
    this.imeInput.setAttribute('autocorrect', 'off')
    this.imeInput.setAttribute('autocapitalize', 'off')
    this.imeInput.setAttribute('spellcheck', 'false')
    this.imeInput.style.cssText =
      'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none;z-index:-1;'

    // 键盘事件（挂在textarea上以支持IME）
    this.boundHandlers.keydown = this.onKeyDown.bind(this) as EventListener
    this.boundHandlers.keyup = this.onKeyUp.bind(this) as EventListener
    this.imeInput.addEventListener('keydown', this.boundHandlers.keydown)
    this.imeInput.addEventListener('keyup', this.boundHandlers.keyup)

    // IME组合输入事件
    this.boundHandlers.compositionstart = (() => { this.isComposing = true }) as EventListener
    this.boundHandlers.compositionend = ((e: Event) => {
      this.isComposing = false
      const text = (e as globalThis.CompositionEvent).data
      if (text && text.length > 0) {
        this.sendCallback({ type: InputEventType.CompositionEnd, text } as InputEvent)
      }
    }) as EventListener
    this.imeInput.addEventListener('compositionstart', this.boundHandlers.compositionstart)
    this.imeInput.addEventListener('compositionend', this.boundHandlers.compositionend)

    document.body.appendChild(this.imeInput)

    // 鼠标事件（挂在canvas上）
    this.boundHandlers.mousemove = this.onMouseMove.bind(this) as EventListener
    this.boundHandlers.mousedown = this.onMouseDown.bind(this) as EventListener
    this.boundHandlers.mouseup = this.onMouseUp.bind(this) as EventListener
    this.boundHandlers.wheel = this.onWheel.bind(this) as EventListener

    this.element.addEventListener('mousemove', this.boundHandlers.mousemove)
    this.element.addEventListener('mousedown', this.boundHandlers.mousedown)
    this.element.addEventListener('mouseup', this.boundHandlers.mouseup)
    this.element.addEventListener('wheel', this.boundHandlers.wheel, { passive: false })

    this.element.tabIndex = 0
    this.element.style.outline = 'none'

    this.boundHandlers.contextmenu = ((e: Event) => e.preventDefault()) as EventListener
    this.element.addEventListener('contextmenu', this.boundHandlers.contextmenu)

    // 始终绑定触摸处理器（原生触摸 → mouse事件转换）
    this.attachTouchHandlers()

    // 应用当前触摸模拟模式的visual状态
    if (this._touchSimulation) {
      this.element.classList.add('touch-simulation')
    }

    // 创建触摸光标元素
    this._touchCursorEl = document.createElement('div')
    this._touchCursorEl.className = 'touch-cursor'
    this._touchCursorEl.style.cssText = `
      position: fixed; pointer-events: none; z-index: 99999;
      width: 28px; height: 28px; border-radius: 50%;
      border: 2px solid rgba(66,184,131,0.7);
      background: rgba(66,184,131,0.15);
      transform: translate(-50%, -50%);
      opacity: 0; transition: opacity 0.15s;
      display: none;
    `
    document.body.appendChild(this._touchCursorEl)
  }

  detach(): void {
    if (!this.attached) return
    this.attached = false

    if (this.imeInput) {
      this.imeInput.removeEventListener('keydown', this.boundHandlers.keydown)
      this.imeInput.removeEventListener('keyup', this.boundHandlers.keyup)
      this.imeInput.removeEventListener('compositionstart', this.boundHandlers.compositionstart)
      this.imeInput.removeEventListener('compositionend', this.boundHandlers.compositionend)
      this.imeInput.remove()
    }

    this.element.removeEventListener('mousemove', this.boundHandlers.mousemove)
    this.element.removeEventListener('mousedown', this.boundHandlers.mousedown)
    this.element.removeEventListener('mouseup', this.boundHandlers.mouseup)
    this.element.removeEventListener('wheel', this.boundHandlers.wheel)

    if (this.boundHandlers.contextmenu) {
      this.element.removeEventListener('contextmenu', this.boundHandlers.contextmenu)
    }

    this.detachTouchHandlers()

    if (this._touchCursorEl) {
      this._touchCursorEl.remove()
      this._touchCursorEl = null
    }

    this.boundHandlers = {}
  }

  private attachTouchHandlers(): void {
    this.boundHandlers.touchstart = this.onTouchStart.bind(this) as EventListener
    this.boundHandlers.touchmove = this.onTouchMove.bind(this) as EventListener
    this.boundHandlers.touchend = this.onTouchEnd.bind(this) as EventListener
    this.element.addEventListener('touchstart', this.boundHandlers.touchstart, { passive: false })
    this.element.addEventListener('touchmove', this.boundHandlers.touchmove, { passive: false })
    this.element.addEventListener('touchend', this.boundHandlers.touchend, { passive: false })
  }

  private detachTouchHandlers(): void {
    if (this.boundHandlers.touchstart) this.element.removeEventListener('touchstart', this.boundHandlers.touchstart)
    if (this.boundHandlers.touchmove) this.element.removeEventListener('touchmove', this.boundHandlers.touchmove)
    if (this.boundHandlers.touchend) this.element.removeEventListener('touchend', this.boundHandlers.touchend)
  }

  private clientToServerCoords(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.element.getBoundingClientRect()
    const relX = clientX - rect.left
    const relY = clientY - rect.top
    const scaleX = this.serverWidth / this.element.clientWidth
    const scaleY = this.serverHeight / this.element.clientHeight
    return {
      x: Math.round(relX * scaleX),
      y: Math.round(relY * scaleY),
    }
  }

  private getModifiers(e: KeyboardEvent | MouseEvent): string[] {
    const mods: string[] = []
    if (e.shiftKey) mods.push('shift')
    if (e.ctrlKey) mods.push('control')
    if (e.altKey) mods.push('alt')
    if (e.metaKey) mods.push('meta')
    return mods
  }

  // ─── 鼠标事件 ─────────────────────────────────────────────────

  private showTouchCursor(x: number, y: number): void {
    if (!this._touchCursorEl || !this._touchSimulation) return
    this._touchCursorEl.style.display = ''
    this._touchCursorEl.style.left = `${x}px`
    this._touchCursorEl.style.top = `${y}px`
    this._touchCursorEl.style.opacity = '1'
  }

  private showTouchCursorActive(x: number, y: number): void {
    if (!this._touchCursorEl || !this._touchSimulation) return
    this._touchCursorEl.style.display = ''
    this._touchCursorEl.style.left = `${x}px`
    this._touchCursorEl.style.top = `${y}px`
    this._touchCursorEl.style.opacity = '1'
    this._touchCursorEl.style.transform = 'translate(-50%, -50%) scale(1.3)'
    setTimeout(() => {
      if (this._touchCursorEl) this._touchCursorEl.style.transform = 'translate(-50%, -50%) scale(1)'
    }, 150)
  }

  // 所有输入统一发送mouse事件，实际的mouse→touch转换由服务端CDP Emulation API完成
  private onMouseMove(e: MouseEvent): void {
    const now = performance.now()
    if (now - this.lastMoveTime < this.MOVE_INTERVAL) return
    this.lastMoveTime = now

    const { x, y } = this.clientToServerCoords(e.clientX, e.clientY)
    this.sendCallback({ type: InputEventType.MouseMove, x, y, button: e.button })

    if (this._touchSimulation) {
      this.showTouchCursor(e.clientX, e.clientY)
    }
  }

  private onMouseDown(e: MouseEvent): void {
    e.preventDefault()
    this.imeInput.focus()
    const { x, y } = this.clientToServerCoords(e.clientX, e.clientY)
    this.sendCallback({ type: InputEventType.MouseDown, x, y, button: e.button })

    if (this._touchSimulation) {
      this.showTouchCursorActive(e.clientX, e.clientY)
    }
  }

  private onMouseUp(e: MouseEvent): void {
    const { x, y } = this.clientToServerCoords(e.clientX, e.clientY)
    this.sendCallback({ type: InputEventType.MouseUp, x, y, button: e.button })
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault()
    const { x, y } = this.clientToServerCoords(e.clientX, e.clientY)
    this.sendCallback({ type: InputEventType.MouseWheel, deltaX: e.deltaX, deltaY: e.deltaY, x, y })
  }

  // ─── 键盘事件 (来自隐藏textarea) ──────────────────────────────

  private onKeyDown(e: KeyboardEvent): void {
    if (this.isComposing) return
    e.preventDefault()
    const event: KeyInputEvent = {
      type: InputEventType.KeyDown,
      code: e.code,
      key: e.key,
      modifiers: this.getModifiers(e),
    }
    this.sendCallback(event)
  }

  private onKeyUp(e: KeyboardEvent): void {
    if (this.isComposing) return
    e.preventDefault()
    const event: KeyInputEvent = {
      type: InputEventType.KeyUp,
      code: e.code,
      key: e.key,
      modifiers: this.getModifiers(e),
    }
    this.sendCallback(event)
  }

  // ─── 触摸事件（原生）→ mouse事件转换 ──────────────────────────

  private onTouchStart(e: TouchEvent): void {
    e.preventDefault()
    this.imeInput.focus()
    if (e.touches.length === 1) {
      const t = e.touches[0]
      const { x, y } = this.clientToServerCoords(t.clientX, t.clientY)
      this.sendCallback({ type: InputEventType.MouseDown, x, y, button: 0 })
    }
  }

  private onTouchMove(e: TouchEvent): void {
    e.preventDefault()
    if (e.touches.length === 1) {
      const t = e.touches[0]
      const { x, y } = this.clientToServerCoords(t.clientX, t.clientY)
      this.sendCallback({ type: InputEventType.MouseMove, x, y, button: 0 })
    } else if (e.touches.length === 2) {
      const t0 = e.touches[0], t1 = e.touches[1]
      const { x, y } = this.clientToServerCoords((t0.clientX + t1.clientX) / 2, (t0.clientY + t1.clientY) / 2)
      this.sendCallback({
        type: InputEventType.MouseWheel,
        deltaX: (t1.clientX - t0.clientX) * 0.5,
        deltaY: (t1.clientY - t0.clientY) * 0.5,
        x, y,
      })
    }
  }

  private onTouchEnd(e: TouchEvent): void {
    e.preventDefault()
    if (e.touches.length === 0) {
      const ct = e.changedTouches[0]
      const { x, y } = this.clientToServerCoords(ct.clientX, ct.clientY)
      this.sendCallback({ type: InputEventType.MouseUp, x, y, button: 0 })
    }
  }
}
