/**
 * WebGL2 视频渲染器
 * 使用 WebGL2 上下文和着色器程序高效渲染视频帧
 */

import type { VideoRenderer } from './types.js'

/// WebGL2 视频渲染器
export class WebGL2Renderer implements VideoRenderer {
  readonly type = 'webgl2'

  private gl: WebGL2RenderingContext | null = null
  private program: WebGLProgram | null = null
  private texture: WebGLTexture | null = null
  private vao: WebGLVertexArrayObject | null = null
  private canvas: HTMLCanvasElement | null = null
  private width = 0
  private height = 0

  /// 初始化渲染器
  init(canvas: HTMLCanvasElement, width: number, height: number): void {
    this.canvas = canvas
    this.width = width
    this.height = height

    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      premultipliedAlpha: false,
    })
    if (!gl) {
      throw new Error('无法获取WebGL2上下文')
    }
    this.gl = gl

    // 编译着色器
    const vertexShader = this.compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE)
    const fragmentShader = this.compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SOURCE)

    // 链接着色器程序
    const program = gl.createProgram()
    if (!program) throw new Error('创建着色器程序失败')
    gl.attachShader(program, vertexShader)
    gl.attachShader(program, fragmentShader)
    gl.linkProgram(program)

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const info = gl.getProgramInfoLog(program)
      gl.deleteProgram(program)
      throw new Error(`着色器程序链接失败: ${info}`)
    }
    this.program = program

    // 创建纹理
    const texture = gl.createTexture()
    if (!texture) throw new Error('创建纹理失败')
    this.texture = texture
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)

    // 创建VAO和顶点数据（全屏四边形）
    const vao = gl.createVertexArray()
    if (!vao) throw new Error('创建VAO失败')
    this.vao = vao
    gl.bindVertexArray(vao)

    // 顶点数据：位置(x,y) + 纹理坐标(u,v)
    const vertices = new Float32Array([
      // 位置       纹理坐标
      -1, -1,      0, 0,
       1, -1,      1, 0,
      -1,  1,      0, 1,
       1,  1,      1, 1,
    ])

    const vbo = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW)

    const aPosition = gl.getAttribLocation(program, 'a_position')
    const aTexCoord = gl.getAttribLocation(program, 'a_texCoord')

    gl.enableVertexAttribArray(aPosition)
    gl.vertexAttribPointer(aPosition, 2, gl.FLOAT, false, 16, 0)

    gl.enableVertexAttribArray(aTexCoord)
    gl.vertexAttribPointer(aTexCoord, 2, gl.FLOAT, false, 16, 8)

    gl.bindVertexArray(null)

    // 设置canvas和视口大小
    canvas.width = width
    canvas.height = height
    gl.viewport(0, 0, width, height)
  }

  /// 编译着色器
  private compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
    const shader = gl.createShader(type)
    if (!shader) throw new Error(`创建着色器失败 (type: ${type})`)

    gl.shaderSource(shader, source)
    gl.compileShader(shader)

    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const info = gl.getShaderInfoLog(shader)
      gl.deleteShader(shader)
      throw new Error(`着色器编译失败: ${info}`)
    }

    return shader
  }

  /// 渲染视频帧
  renderFrame(frame: VideoFrame | HTMLVideoElement): void {
    if (!this.gl || !this.program || !this.texture || !this.vao) return

    const gl = this.gl
    gl.useProgram(this.program)

    // 更新纹理
    // UNPACK_FLIP_Y_WEBGL: 视频帧数据原点在左上角，WebGL纹理原点在左下角，需要翻转Y轴
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, frame as TexImageSource)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)

    // 如果是VideoFrame，渲染后关闭以释放资源
    if (frame instanceof VideoFrame) {
      frame.close()
    }

    // 绘制
    gl.bindVertexArray(this.vao)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    gl.bindVertexArray(null)
  }

  /// 调整大小
  resize(width: number, height: number): void {
    this.width = width
    this.height = height
    if (this.canvas) {
      this.canvas.width = width
      this.canvas.height = height
    }
    if (this.gl) {
      this.gl.viewport(0, 0, width, height)
    }
  }

  /// 清理资源
  dispose(): void {
    if (this.gl) {
      if (this.vao) this.gl.deleteVertexArray(this.vao)
      if (this.texture) this.gl.deleteTexture(this.texture)
      if (this.program) this.gl.deleteProgram(this.program)
    }
    this.vao = null
    this.texture = null
    this.program = null
    this.gl = null
    this.canvas = null
  }
}

/// 顶点着色器源码
const VERTEX_SHADER_SOURCE = `#version 300 es
in vec2 a_position;
in vec2 a_texCoord;
out vec2 v_texCoord;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
  v_texCoord = a_texCoord;
}
`

/// 片段着色器源码
const FRAGMENT_SHADER_SOURCE = `#version 300 es
precision mediump float;
in vec2 v_texCoord;
uniform sampler2D u_texture;
out vec4 fragColor;
void main() {
  fragColor = texture(u_texture, v_texCoord);
}
`
