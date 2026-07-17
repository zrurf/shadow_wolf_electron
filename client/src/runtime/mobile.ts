/**
 * 移动设备适配工具
 * 提供移动设备检测、viewport设置、触摸行为控制等工具函数
 */

/// 检测是否为移动设备
export function isMobileDevice(): boolean {
  const ua = navigator.userAgent
  // 检查userAgent中的移动设备标识
  const isMobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua)
  // 同时检查触摸支持（部分平板可能UA不包含移动标识但支持触摸）
  const hasTouchSupport = 'ontouchstart' in window && navigator.maxTouchPoints > 0
  // 排除带触摸屏的桌面设备（如触屏笔记本）——如果UA不含移动标识且屏幕较大则认为不是移动设备
  if (!isMobileUA && hasTouchSupport && window.screen.width >= 1024) {
    return false
  }
  return isMobileUA || (hasTouchSupport && window.screen.width < 1024)
}

/// 设置viewport meta标签
/// 禁止缩放，适配安全区域
export function setupMobileViewport(): void {
  let viewport = document.querySelector('meta[name="viewport"]') as HTMLMetaElement | null
  if (!viewport) {
    viewport = document.createElement('meta')
    viewport.name = 'viewport'
    document.head.appendChild(viewport)
  }
  viewport.content = 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover'
}

/// 防止页面滚动和弹性效果
/// 在指定元素上阻止默认触摸行为
export function preventDefaultTouchBehavior(element: HTMLElement): void {
  const prevent = (e: TouchEvent) => {
    e.preventDefault()
  }

  element.addEventListener('touchmove', prevent, { passive: false })
  element.addEventListener('touchstart', prevent, { passive: false })

  // 返回清理函数
  return
}

/// 获取安全区域内边距
/// 适配刘海屏等异形屏幕
export function getSafeAreaInsets(): { top: number; right: number; bottom: number; left: number } {
  // 尝试从CSS环境变量读取安全区域内边距
  const getEnvValue = (name: string): number => {
    // 通过临时元素获取CSS环境变量值
    const div = document.createElement('div')
    div.style.position = 'fixed'
    div.style.top = '0'
    div.style.left = '0'
    div.style.visibility = 'hidden'
    div.style.width = `env(${name})`
    document.body.appendChild(div)

    // 解析像素值
    const computed = getComputedStyle(div).width
    document.body.removeChild(div)

    const match = computed.match(/^(\d+(?:\.\d+)?)px$/)
    return match ? parseFloat(match[1]) : 0
  }

  return {
    top: getEnvValue('safe-area-inset-top'),
    right: getEnvValue('safe-area-inset-right'),
    bottom: getEnvValue('safe-area-inset-bottom'),
    left: getEnvValue('safe-area-inset-left'),
  }
}
