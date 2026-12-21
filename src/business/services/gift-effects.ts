import { jsonObject } from '../lib/http.js'

export function giftEffectSnapshot(attributes: unknown) {
  const value = jsonObject(jsonObject(attributes).giftEffect)
  if (value.format !== 'vap' || typeof value.videoUrl !== 'string') return undefined
  if (!/^(https?:\/\/|\/upload\/)/.test(value.videoUrl)) return undefined
  const info = jsonObject(jsonObject(value.config).info)
  if (info.v !== 2 || info.isVapx !== 0) return undefined
  for (const key of ['w', 'h', 'videoW', 'videoH', 'f', 'fps']) {
    if (
      !Number.isInteger(info[key]) ||
      Number(info[key]) <= 0 ||
      Number(info[key]) > (key === 'fps' ? 60 : 8192)
    )
      return undefined
  }
  for (const key of ['aFrame', 'rgbFrame']) {
    const frame = info[key]
    if (!Array.isArray(frame) || frame.length !== 4 || frame.some((n) => !Number.isInteger(n) || n < 0))
      return undefined
    if (
      frame[2] <= 0 ||
      frame[3] <= 0 ||
      frame[0] + frame[2] > Number(info.videoW) ||
      frame[1] + frame[3] > Number(info.videoH)
    )
      return undefined
  }
  // 仅保存当前支持的普通 VAP 配置，历史消息不依赖商品之后的编辑。
  return {
    format: 'vap' as const,
    videoUrl: value.videoUrl,
    ...(typeof value.mediaId === 'string' ? { mediaId: value.mediaId } : {}),
    config: {
      info: {
        v: 2,
        w: Number(info.w),
        h: Number(info.h),
        videoW: Number(info.videoW),
        videoH: Number(info.videoH),
        f: Number(info.f),
        fps: Number(info.fps),
        aFrame: info.aFrame as number[],
        rgbFrame: info.rgbFrame as number[],
        isVapx: 0,
        orien: 0,
      },
    },
  }
}
