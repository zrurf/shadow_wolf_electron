/**
 * 渲染器工厂
 * 按优先级自动选择最佳渲染器：WebGL2 > WebGL1 > Canvas2D
 */

import type { VideoRenderer } from './types.js'
import { WebGL2Renderer } from './webgl2.js'
import { WebGLRenderer } from './webgl.js'
import { Canvas2DRenderer } from './canvas2d.js'

/// 创建最佳可用渲染器
/// 按优先级尝试：WebGL2 > WebGL1 > Canvas2D
export function createRenderer(): VideoRenderer {
  const canvas = document.createElement('canvas')

  if (canvas.getContext('webgl2')) {
    return new WebGL2Renderer()
  }

  if (canvas.getContext('webgl')) {
    return new WebGLRenderer()
  }

  return new Canvas2DRenderer()
}

export type { VideoRenderer } from './types.js'
export { WebGL2Renderer } from './webgl2.js'
export { WebGLRenderer } from './webgl.js'
export { Canvas2DRenderer } from './canvas2d.js'
