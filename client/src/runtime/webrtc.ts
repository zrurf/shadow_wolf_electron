/**
 * WebRTC 客户端
 * 处理与服务端之间的WebRTC信令流程和媒体传输
 *
 * 信令流程（服务器作为caller）：
 * 1. 客户端通过WS发送 SignalOffer（请求连接）
 * 2. 服务器创建WebrtcSession，生成Offer SDP
 * 3. 服务器通过WS发送 SignalAnswer（包含服务器的Offer SDP + ICE candidates）
 * 4. 客户端收到后，创建RTCPeerConnection，设置remote description（offer），创建answer
 * 5. 客户端通过WS发送 SignalClientAnswer（包含answer SDP + ICE candidates）
 * 6. 服务器设置remote description（answer）
 * 7. 连接建立
 */

import type { InputEvent, IceServerConfig } from './types.js'

/// ICE候选收集结果
export interface IceGatherResult {
  answer: RTCSessionDescriptionInit
  iceCandidates: RTCIceCandidateInit[]
}

/// ShadowWolf WebRTC 客户端
export class ShadowWolfRTC {
  private _peerConnection: RTCPeerConnection | null = null
  private _videoTrack: MediaStreamTrack | null = null
  private _inputChannel: RTCDataChannel | null = null
  private _trackCallbacks: Set<(track: MediaStreamTrack) => void> = new Set()
  private _dataChannelCallbacks: Set<(channel: RTCDataChannel) => void> = new Set()

  /// 获取PeerConnection实例
  get peerConnection(): RTCPeerConnection | null {
    return this._peerConnection
  }

  /// 获取视频轨道
  get videoTrack(): MediaStreamTrack | null {
    return this._videoTrack
  }

  /// 获取输入DataChannel
  get inputChannel(): RTCDataChannel | null {
    return this._inputChannel
  }

  /// 处理服务器的Offer SDP，创建Answer
  async handleServerOffer(
    offerSdp: string,
    iceCandidates: RTCIceCandidateInit[],
    iceServers: IceServerConfig[],
  ): Promise<IceGatherResult> {
    // 如果已有连接，先关闭
    if (this._peerConnection) {
      this.close()
    }

    // 创建RTCPeerConnection
    const config: RTCConfiguration = {
      iceServers: iceServers.map((server) => ({
        urls: server.urls,
        username: server.username,
        credential: server.credential,
      })),
    }

    this._peerConnection = new RTCPeerConnection(config)

    // 添加视频接收Transceiver
    this._peerConnection.addTransceiver('video', { direction: 'recvonly' })

    // 监听DataChannel事件（服务端创建的input通道）
    this._peerConnection.ondatachannel = (event) => {
      const channel = event.channel
      if (channel.label === 'input') {
        this._inputChannel = channel
        for (const callback of this._dataChannelCallbacks) {
          callback(channel)
        }
      }
    }

    // 监听track事件获取视频轨道
    this._peerConnection.ontrack = (event) => {
      console.log('[ShadowWolfRTC] ontrack事件触发, kind=' + event.track.kind)
      if (event.track.kind === 'video') {
        this._videoTrack = event.track
        for (const callback of this._trackCallbacks) {
          callback(event.track)
        }
      }
    }

    // 设置远端描述（服务器的Offer）
    const offer = new RTCSessionDescription({
      type: 'offer',
      sdp: offerSdp,
    })
    await this._peerConnection.setRemoteDescription(offer)
    console.log('[ShadowWolfRTC] 远端描述已设置')

    // 添加服务器的ICE候选
    for (const candidate of iceCandidates) {
      try {
        await this._peerConnection.addIceCandidate(new RTCIceCandidate(candidate))
      } catch (err) {
        console.warn('[ShadowWolfRTC] 添加ICE候选失败:', err)
      }
    }

    // 创建Answer
    const answer = await this._peerConnection.createAnswer()
    await this._peerConnection.setLocalDescription(answer)
    console.log('[ShadowWolfRTC] 本地描述已设置')

    // 监听连接状态
    this._peerConnection.addEventListener('iceconnectionstatechange', () => {
      console.log('[ShadowWolfRTC] ICE状态:', this._peerConnection?.iceConnectionState)
    })
    this._peerConnection.addEventListener('connectionstatechange', () => {
      console.log('[ShadowWolfRTC] 连接状态:', this._peerConnection?.connectionState)
    })

    // 收集本地ICE候选
    const localIceCandidates = await this.gatherIceCandidates()

    return {
      answer: this._peerConnection.localDescription ?? answer,
      iceCandidates: localIceCandidates,
    }
  }

  /// 收集本地ICE候选（5秒超时）
  private gatherIceCandidates(): Promise<RTCIceCandidateInit[]> {
    return new Promise((resolve) => {
      if (!this._peerConnection) {
        resolve([])
        return
      }

      const candidates: RTCIceCandidateInit[] = []

      const onIceCandidate = (event: RTCPeerConnectionIceEvent) => {
        if (event.candidate) {
          candidates.push(event.candidate.toJSON())
        }
      }

      this._peerConnection.addEventListener('icecandidate', onIceCandidate)

      // ICE收集完成
      const onGatheringComplete = () => {
        cleanup()
        resolve(candidates)
      }

      this._peerConnection.addEventListener('icegatheringstatechange', () => {
        if (this._peerConnection?.iceGatheringState === 'complete') {
          onGatheringComplete()
        }
      })

      // 5秒超时
      const timeout = setTimeout(() => {
        cleanup()
        resolve(candidates)
      }, 5000)

      const cleanup = () => {
        clearTimeout(timeout)
        this._peerConnection?.removeEventListener('icecandidate', onIceCandidate)
      }
    })
  }

  /// 添加远端ICE候选
  async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    if (!this._peerConnection) {
      throw new Error('PeerConnection未创建')
    }
    await this._peerConnection.addIceCandidate(new RTCIceCandidate(candidate))
  }

  /// 通过DataChannel发送输入事件
  sendInput(event: InputEvent): void {
    if (!this._inputChannel || this._inputChannel.readyState !== 'open') {
      console.warn('[ShadowWolfRTC] input DataChannel未就绪，无法发送输入事件')
      return
    }
    this._inputChannel.send(JSON.stringify(event))
  }

  /// 注册视频轨道回调
  onTrack(callback: (track: MediaStreamTrack) => void): () => void {
    this._trackCallbacks.add(callback)
    return () => {
      this._trackCallbacks.delete(callback)
    }
  }

  /// 注册DataChannel回调
  onDataChannel(callback: (channel: RTCDataChannel) => void): () => void {
    this._dataChannelCallbacks.add(callback)
    return () => {
      this._dataChannelCallbacks.delete(callback)
    }
  }

  /// 关闭WebRTC连接
  close(): void {
    if (this._inputChannel) {
      this._inputChannel.close()
      this._inputChannel = null
    }
    if (this._peerConnection) {
      this._peerConnection.close()
      this._peerConnection = null
    }
    this._videoTrack = null
    this._trackCallbacks.clear()
    this._dataChannelCallbacks.clear()
  }
}
