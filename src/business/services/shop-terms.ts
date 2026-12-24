import type { Prisma } from '@prisma/client'
import { FormError } from '../../catalog.js'
import { jsonObject } from '../lib/http.js'
import { badRequest } from '../lib/errors.js'

const termPattern = /^[a-zA-Z0-9_-]{1,48}$/
type Term = { termId: string; durationSeconds: number; price: number }

export function shopTerms(attributes: unknown) {
  const { terms = [], renewable, autoEquip } = jsonObject(jsonObject(attributes).shopPricing)
  if (!Array.isArray(terms) || terms.length > 20) badRequest('商品规格配置无效')
  const result: Term[] = []
  for (const term of terms) {
    if (!term || !Number.isSafeInteger(term.durationSeconds) || term.durationSeconds <= 0 ||
        term.durationSeconds > 2147483647 || !Number.isSafeInteger(term.price) ||
        term.price < 1 || term.price > 100000000 ||
        (term.termId !== undefined && (typeof term.termId !== 'string' || !termPattern.test(term.termId))))
      badRequest('商品规格时长或价格无效')
    const termId = term.termId ?? 'legacy-' + term.durationSeconds
    if (result.some(item => item.termId === termId)) badRequest('商品规格编号重复')
    result.push({ termId, durationSeconds: term.durationSeconds, price: term.price })
  }
  return { terms: result, renewable: renewable === true, autoEquip: autoEquip === true }
}

// 旧表单仍可提交天数和价格，保留同一时长已有的规格编号。
export function framePricing(body: Record<string, unknown>, attributes: Prisma.JsonValue, durationSeconds: number | null) {
  const terms: Term[] = []
  const input = String(body.frameTerms ?? '').trim()
  const previousTerms = shopTerms(attributes).terms
  if (body.termRows === '1') {
    for (let i = 0; i < 20; i++) {
      const termId = String(body['termId' + i] ?? '').trim()
      const days = String(body['days' + i] ?? '').trim()
      const price = String(body['termPrice' + i] ?? '').trim()
      if (!days && !price && !termId) continue
      const seconds = Number(days) * 86400
      if (!/^\d+$/.test(days) || !/^\d+$/.test(price) || seconds < 1 || seconds > 2147483647 ||
          Number(price) < 1 || Number(price) > 100000000 || (termId && !termPattern.test(termId)))
        throw new FormError(422, '请检查规格编号、天数和价格')
      const id = termId || 'legacy-' + seconds
      if (terms.some(term => term.termId === id)) throw new FormError(422, '规格编号不能重复')
      terms.push({ termId: id, durationSeconds: seconds, price: Number(price) })
    }
    terms.sort((a, b) => a.durationSeconds - b.durationSeconds)
  } else if (input) {
    if (new Set(previousTerms.map(t => t.durationSeconds)).size !== previousTerms.length)
      throw new FormError(422, '请刷新后使用规格表格')
    for (const pair of input.split(/[,，\n]+/)) {
      const match = /^(\d+)\s*=\s*(\d+)$/.exec(pair.trim())
      if (!match) throw new FormError(422, '请按 天数=价格 填写头像框规格')
      const seconds = Number(match[1]) * 86400
      const price = Number(match[2])
      if (seconds < 1 || seconds > 2147483647 || price < 1 || price > 100000000 ||
          terms.length >= 20 || terms.some((term) => term.durationSeconds === seconds))
        throw new FormError(422, '规格最多 20 项，天数须为正整数且不可重复，价格须为 1 至 1 亿')
      const termId = previousTerms.find(t => t.durationSeconds === seconds)?.termId ?? 'legacy-' + seconds
      if (terms.some(t => t.termId === termId)) throw new FormError(422, '规格编号重复')
      terms.push({ termId, durationSeconds: seconds, price })
    }
    terms.sort((a, b) => a.durationSeconds - b.durationSeconds)
  }
  const price = terms[0]?.price ?? Number(body.price)
  if (!terms.length && (typeof body.price !== 'string' || !body.price.trim() ||
      !Number.isSafeInteger(price) || price < 0 || price > 100000000))
    throw new FormError(422, '请填写单价，免费永久领取填 0')
  const previous = (attributes ?? {}) as Prisma.JsonObject
  const hadTerms = previousTerms.length > 0
  if (hadTerms && body.termRows !== '1' && body.frameTerms === undefined) throw new FormError(422, '请刷新并确认商品规格')
  const duration = terms[0]?.durationSeconds ?? (hadTerms ? null : durationSeconds)
  const renewable = body.renewable === 'on'
  if (renewable && (!duration || !price)) throw new FormError(422, '仅限付费限时商品开启续费')
  if (!price && duration) throw new FormError(422, '免费头像框须为永久商品')
  return {
    price,
    durationSeconds: duration,
    attributes: { ...previous, shopPricing: { ...jsonObject(previous.shopPricing), terms, renewable, autoEquip: body.autoEquip === 'on' } },
  }
}
