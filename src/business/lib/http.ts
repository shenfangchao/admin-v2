import { AppError } from './errors.js'

export interface Pagination {
  page: number
  pageSize: number
  skip: number
}

export function pagination(query: Record<string, unknown>): Pagination {
  const page = Math.max(1, Number(query.page ?? 1) || 1)
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize ?? 20) || 20))
  return { page, pageSize, skip: (page - 1) * pageSize }
}

export const pageMeta = (page: number, pageSize: number, total: number) => ({
  page,
  pageSize,
  total,
  totalPages: Math.ceil(total / pageSize),
})

export function stringArray(value: unknown): string[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new AppError(400, 'VALIDATION_ERROR', '必须是字符串数组')
  }
  return value
}

export function jsonObject(value: unknown): Record<string, unknown> {
  if (value === undefined || value === null) return {}
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new AppError(400, 'VALIDATION_ERROR', '扩展字段必须是 JSON 对象')
  }
  return value as Record<string, unknown>
}
