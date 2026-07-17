import {
    RTCPeerConnection,
    MediaStreamTrack,
    RtpPacket,
    RtpHeader,
    useH264,
    useVP9,
} from 'werift'
import type { RTCIceCandidateInit, RTCIceCandidate } from 'werift'
import { config } from '../config/index.js'
import { EncoderPipeline, type EncodedVideoPacket } from '../encoder/index.js'
import type { WebviewInstance, PaintEventData } from '../webview/webview.js'

// ─── 输入事件类型 ───────────────────────────────────────────────

/// 输入事件类型
export enum InputEventType {
    MouseMove = 0,
    MouseDown = 1,
    MouseUp = 2,
    MouseWheel = 3,
    KeyDown = 4,
    KeyUp = 5,
    /// IME组合输入完成
    CompositionEnd = 6,
    TouchStart = 7,
    TouchMove = 8,
    TouchEnd = 9,
}

/// 鼠标事件
export interface MouseEvent {
    type: InputEventType.MouseMove | InputEventType.MouseDown | InputEventType.MouseUp
    x: number
    y: number
    button: number
}

/// 滚轮事件
export interface WheelEvent {
    type: InputEventType.MouseWheel
    deltaX: number
    deltaY: number
    x: number
    y: number
}

/// 键盘事件
export interface KeyEvent {
    type: InputEventType.KeyDown | InputEventType.KeyUp
    code: string    // 物理按键 (e.code)
    key: string     // 逻辑字符 (e.key)
    modifiers: string[]
}

/// IME组合输入完成事件
export interface CompositionEvent {
    type: InputEventType.CompositionEnd
    text: string
}

/// 触摸事件
export interface TouchEvent {
    type: InputEventType.TouchStart | InputEventType.TouchMove | InputEventType.TouchEnd
    touchPoints: Array<{ id: number; x: number; y: number; pressure?: number }>
}

export type InputEvent = MouseEvent | WheelEvent | KeyEvent | CompositionEvent | TouchEvent

// ─── H.264 RTP 打包 (RFC 6184) ─────────────────────────────────

/// RTP最大载荷大小 (避免IP分片)
const MAX_RTP_PAYLOAD = 1200

/// H.264 NAL单元类型
const NAL_TYPE_FU_A = 28

/// 从Annex B流中提取独立的NAL单元（去除start code 00 00 00 01 / 00 00 01）
function extractNaluUnits(data: Buffer): Buffer[] {
    const units: Buffer[] = []
    let i = 0
    const len = data.length

    while (i < len) {
        // 查找start code (00 00 01 或 00 00 00 01)
        let startCodeLen = 0
        if (i + 3 <= len && data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 1) {
            startCodeLen = 3
        } else if (i + 4 <= len && data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 0 && data[i + 3] === 1) {
            startCodeLen = 4
        } else {
            i++
            continue
        }

        const nalStart = i + startCodeLen

        // 查找下一个start code或数据末尾
        let j = nalStart + 1
        while (j < len) {
            if (j + 3 <= len && data[j] === 0 && data[j + 1] === 0 && data[j + 2] === 1) {
                break
            }
            if (j + 4 <= len && data[j] === 0 && data[j + 1] === 0 && data[j + 2] === 0 && data[j + 3] === 1) {
                break
            }
            j++
        }

        units.push(data.subarray(nalStart, j))
        i = j
    }

    return units
}

/// 将单个H.264 NAL单元打包为RTP包序列
function packetizeNaluToRtp(
    nalu: Buffer,
    seqNum: number,
    timestamp: number,
    ssrc: number,
    payloadType: number,
): RtpPacket[] {
    const packets: RtpPacket[] = []

    if (nalu.length <= MAX_RTP_PAYLOAD) {
        // 单NAL单元模式 - 一个NAL一个RTP包
        const header = new RtpHeader()
        header.sequenceNumber = seqNum
        header.timestamp = timestamp
        header.ssrc = ssrc
        header.payloadType = payloadType
        header.marker = true
        packets.push(new RtpPacket(header, nalu))
    } else {
        // FU-A分片模式 - 大NAL拆分为多个RTP包
        const naluType = nalu[0] & 0x1f
        const nri = (nalu[0] & 0x60) >> 5

        let offset = 1 // 跳过原始NAL头
        let first = true
        let pktIndex = 0

        while (offset < nalu.length) {
            const remaining = nalu.length - offset
            const chunkSize = Math.min(MAX_RTP_PAYLOAD - 2, remaining) // 2字节FU头
            const isLast = offset + chunkSize >= nalu.length

            // FU indicator: F(1) + NRI(2) + Type(5) = 28 (FU-A)
            const fuIndicator = Buffer.alloc(2)
            fuIndicator[0] = (nri << 5) | NAL_TYPE_FU_A
            // FU header: S(1) + E(1) + R(1) + Type(5)
            fuIndicator[1] = (first ? 0x80 : 0x00) | (isLast ? 0x40 : 0x00) | naluType

            const payload = Buffer.concat([fuIndicator, nalu.subarray(offset, offset + chunkSize)])

            const header = new RtpHeader()
            header.sequenceNumber = seqNum + pktIndex
            header.timestamp = timestamp
            header.ssrc = ssrc
            header.payloadType = payloadType
            header.marker = isLast
            packets.push(new RtpPacket(header, payload))

            offset += chunkSize
            first = false
            pktIndex++
        }
    }

    return packets
}

/// 将H.264 Annex B流打包为RTP包序列
function packetizeH264ToRtp(
    data: Buffer,
    seqNum: number,
    timestamp: number,
    ssrc: number,
    payloadType: number,
): RtpPacket[] {
    // 拆分Annex B流为独立NAL单元
    const naluUnits = extractNaluUnits(data)
    if (naluUnits.length === 0) return []

    const allPackets: RtpPacket[] = []
    let currentSeq = seqNum

    for (let i = 0; i < naluUnits.length; i++) {
        const isLastNalu = i === naluUnits.length - 1
        const pkts = packetizeNaluToRtp(
            naluUnits[i],
            currentSeq,
            timestamp,
            ssrc,
            payloadType,
        )

        // 只有最后一个NAL的最后一个RTP包设置marker=true
        if (!isLastNalu && pkts.length > 0) {
            pkts[pkts.length - 1].header.marker = false
        }

        allPackets.push(...pkts)
        currentSeq += pkts.length
    }

    return allPackets
}

// ─── WebRTC会话 ────────────────────────────────────────────────

/// WebRTC会话 - 管理单个客户端的WebRTC连接
export class WebrtcSession {
    readonly sessionId: string

    private pc: RTCPeerConnection
    private videoTrack: MediaStreamTrack
    private encoderPipeline: EncoderPipeline
    private webview: WebviewInstance
    private inputCallback: ((event: InputEvent) => void) | null = null

    private seqNum = 0
    private timestampOffset = 0
    private ssrc: number
    private payloadType: number

    private iceCandidateResolve: ((candidates: RTCIceCandidateInit[]) => void) | null = null
    private collectedIceCandidates: RTCIceCandidateInit[] = []

    constructor(sessionId: string, webview: WebviewInstance) {
        this.sessionId = sessionId
        this.webview = webview

        // 随机SSRC和初始时间戳
        this.ssrc = (Math.random() * 0xffffffff) >>> 0
        this.timestampOffset = (Math.random() * 0xffffffff) >>> 0
        this.payloadType = 96 // 动态payload type

        // 选择视频编解码器
        const videoCodec = config.codec.video_codec === 'vp9' ? useVP9() : useH264()

        // 创建PeerConnection
        // werift的RTCIceServer.urls是string类型，需要展开配置中的string[]
        const iceServers = config.webrtc.ice_servers.flatMap((s) =>
            s.urls.map((url) => ({
                urls: url,
                username: s.username,
                credential: s.credential,
            })),
        )
        this.pc = new RTCPeerConnection({
            iceServers,
            codecs: {
                video: [videoCodec],
            },
        })

        // 创建视频轨道
        this.videoTrack = new MediaStreamTrack({
            kind: 'video',
            codec: videoCodec,
        })
        this.pc.addTrack(this.videoTrack)

        // 创建编码管线
        this.encoderPipeline = new EncoderPipeline()
        this.encoderPipeline.onPacket((packet) => this.handleEncodedPacket(packet))

        // 创建DataChannel用于输入事件
        const dc = this.pc.createDataChannel('input', { ordered: true })
        dc.onmessage = (event: { data: string | Buffer }) => {
            try {
                const inputEvent = JSON.parse(
                    typeof event.data === 'string' ? event.data : event.data.toString('utf-8'),
                ) as InputEvent
                this.inputCallback?.(inputEvent)
            } catch {
                // 忽略解析错误
            }
        }

        // ICE候选收集
        this.pc.onicecandidate = (event: { candidate?: RTCIceCandidate | undefined }) => {
            if (event.candidate) {
                // RTCIceCandidate.toJSON() 返回与RTCIceCandidateInit兼容的对象
                this.collectedIceCandidates.push(event.candidate.toJSON() as RTCIceCandidateInit)
            } else {
                // ICE收集完成
                this.iceCandidateResolve?.(this.collectedIceCandidates)
                this.iceCandidateResolve = null
            }
        }

        // 连接webview的paint事件到编码管线
        this.webview.onPaint((data: PaintEventData) => {
            if (this.encoderPipeline.started) {
                this.encoderPipeline.processBitmap(data.data, data.width, data.height)
            }
        })
    }

    /// 处理编码后的视频包，打包为RTP并发送
    private handleEncodedPacket(packet: EncodedVideoPacket): void {
        // 计算RTP时间戳 (90kHz时钟)
        // packet.timestamp为微秒，90kHz = 90 ticks/ms = 90000 ticks/s
        const rtpTimestamp = this.timestampOffset + Math.floor(packet.timestamp * 90 / 1000)

        // 将编码数据作为NAL单元打包为RTP
        const nalu = Buffer.from(packet.data)
        const rtpPackets = packetizeH264ToRtp(
            nalu,
            this.seqNum,
            rtpTimestamp,
            this.ssrc,
            this.payloadType,
        )

        // 更新序列号
        this.seqNum += rtpPackets.length

        // 发送RTP包
        for (const rtp of rtpPackets) {
            this.videoTrack.writeRtp(rtp)
        }
    }

    /// 设置输入事件回调
    onInput(callback: (event: InputEvent) => void): void {
        this.inputCallback = callback
    }

    /// 启动编码管线
    async startEncoder(width: number, height: number): Promise<void> {
        await this.encoderPipeline.start(width, height)
    }

    /// 创建Offer SDP
    async createOffer(): Promise<{ sdp: string; type: string; iceCandidates: RTCIceCandidateInit[] }> {
        const offer = await this.pc.createOffer()
        await this.pc.setLocalDescription(offer)

        // 等待ICE候选收集完成
        const iceCandidates = await this.waitForIceGathering()

        const localDesc = this.pc.localDescription!
        return {
            sdp: localDesc.sdp,
            type: localDesc.type,
            iceCandidates,
        }
    }

    /// 处理Answer SDP
    async handleAnswer(sdp: string): Promise<void> {
        await this.pc.setRemoteDescription({ type: 'answer', sdp })
    }

    /// 添加远程ICE候选
    async addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
        await this.pc.addIceCandidate(candidate)
    }

    /// 等待ICE候选收集完成
    private waitForIceGathering(): Promise<RTCIceCandidateInit[]> {
        if (this.pc.iceGatheringState === 'complete') {
            return Promise.resolve(this.collectedIceCandidates)
        }
        return new Promise((resolve) => {
            this.iceCandidateResolve = resolve
        })
    }

    /// 关闭会话，释放资源
    async close(): Promise<void> {
        // 先停止paint回调，防止编码器继续处理帧
        this.webview.onPaint(() => {})
        await this.encoderPipeline.stop()
        this.pc.close()
    }

    /// 获取底层PeerConnection
    get peerConnection(): RTCPeerConnection {
        return this.pc
    }
}
