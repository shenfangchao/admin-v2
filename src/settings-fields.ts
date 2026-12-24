import type { Prisma } from '@prisma/client'
import type { Tx } from './accounts.js'
import { FormError } from './catalog.js'

// 后台事务已锁定应用。表单仅拥有提交的字段，数组按字段整体替换。
export async function saveSettingFields(
  tx: Tx, appId: string, key: string, fields: Prisma.InputJsonObject, version?: string,
) {
  const where = { appId_key: { appId, key } }
  const row = await tx.appSetting.findUnique({ where })
  const old = row?.value
  if (row && (!old || typeof old !== 'object' || Array.isArray(old)))
    throw new FormError(422, '原配置不是对象，请核对配置后再保存')
  const previous = old && typeof old === 'object' && !Array.isArray(old) ? old : {}
  const value = { ...previous, ...fields }
  if (version !== undefined && version !== (row?.updatedAt.toISOString() ?? 'new'))
    throw new FormError(409, '配置已变化，请刷新后重试')
  if (row) {
    const updatedAt = new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1))
    const saved = await tx.appSetting.updateMany({
      where: { appId, key, updatedAt: row.updatedAt },
      data: { value, updatedAt },
    })
    if (saved.count) return
  } else {
    const created = await tx.appSetting.createMany({ data: [{ appId, key, value }], skipDuplicates: true })
    if (created.count) return
  }
  throw new FormError(409, '配置已变化，请刷新后重试')
}
