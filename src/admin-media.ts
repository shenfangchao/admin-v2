import { type Tx, type Body } from './accounts.js'
import { FormError } from './catalog.js'
import { upload } from './media.js'

export type Attachment = { id: string; mime: string; publicUrl: string }

// 业务事务回滚后，由清理队列回收已上传的对象。
export async function attachments(
  tx: Tx,
  appId: string,
  body: Body,
  ownerId: string | null,
  rule: string,
  multiple = false,
  video = false,
) {
  const files = Array.isArray(body.pictures) ? body.pictures : [body.pictures]
  const result: Attachment[] = []
  let size = 0
  for (const file of files) {
    if (file == null || file === '' || (Buffer.isBuffer(file) && !file.length)) continue
    if (!Buffer.isBuffer(file) || result.length >= (multiple ? 6 : 1))
      throw new FormError(422, '上传数量或文件格式无效')
    size += file.length
    if (size > 30 * 1024 * 1024) throw new FormError(413, '附件合计不能超过 30 MiB')
    const item = await upload(tx, appId, ownerId, file, video ? rule : 'image')
    if (!item.mime.startsWith('image/') && item.mime !== 'video/mp4')
      throw new FormError(422, '请选择图片或 MP4 视频')
    result.push(item)
  }
  return result
}
