export type Query = Record<string, string | undefined>
export const pageSizes = [10, 20, 50, 100]
export const newest = [{ createdAt: 'desc' as const }, { id: 'desc' as const }]
export const statusNames: Record<string, string> = {
  active: '正常',
  published: '已发布',
  pending: '待处理',
  hidden: '已隐藏',
  disabled: '已停用',
  ended: '已结束',
  sent: '已发送',
  failed: '失败',
  accepted: '已接受',
  rejected: '已拒绝',
  resolved: '已解决',
  dismissed: '已驳回',
  suspended: '已停用',
}
export function contains(term: string) {
  return { contains: term.replace(/[\\%_]/g, '\\$&') }
}
export function matchingKeys(labels: Record<string, string>, term: string) {
  return Object.keys(labels).filter((key) =>
    [key, labels[key]].some((value) => value.toLowerCase().includes(term.toLowerCase())),
  )
}

function read(value: unknown) {
  return typeof value === 'string' ? value.trim().slice(0, 190) : ''
}
export class Grid {
  readonly sizes = pageSizes
  facet: string
  resource: string
  parentId: string
  q: string
  status: string
  size: number
  page: number
  total = 0
  pages = 1
  placeholder = '关键词或记录编号'
  label = '状态'
  options: Record<string, string> = {}
  children: Record<string, Grid> = {}
  constructor(
    private query: Query,
    readonly name = '',
    readonly parent?: Grid,
  ) {
    const params = name
      ? query.table === name
        ? { q: query.subQ, status: query.subStatus, page: query.subPage, pageSize: query.subSize }
        : {}
      : query
    this.facet = read(query.facet)
    this.resource = read(query.resource)
    this.parentId = read(query.parentId)
    this.q = read(params.q)
    this.status = read(params.status)
    this.page = Number(read(params.page))
    if (!Number.isSafeInteger(this.page) || this.page < 1) this.page = 1
    const size = Number(read(params.pageSize))
    this.size = pageSizes.includes(size) ? size : 20
  }
  child(name: string, placeholder: string) {
    const grid = new Grid(this.query, name, this)
    grid.placeholder = placeholder
    this.children[name] = grid
    return grid
  }
  get open() {
    return this.name !== '' && this.query.table === this.name
  }
  filter(options: Record<string, string>, label = '状态') {
    this.options = options
    this.label = label
    if (!Object.hasOwn(options, this.status)) this.status = ''
    return this.status || undefined
  }
  states(values: { status: string }[]) {
    // 最后一条记录改状态后，原筛选结果应为空，不能悄悄返回所有数据。
    if (this.status && !values.some((row) => row.status === this.status)) values.push({ status: this.status })
    return this.filter(
      Object.fromEntries(
        values.map(({ status }) => [
          status,
          Object.hasOwn(statusNames, status) ? statusNames[status] : status,
        ]),
      ),
    )
  }
  // 先统计匹配总数，删除末页最后一条后自动回到有效页。
  range(total: number) {
    this.total = total
    this.pages = Math.max(1, Math.ceil(total / this.size))
    this.page = Math.min(this.page, this.pages)
    return { skip: (this.page - 1) * this.size, take: this.size }
  }
  slice<T>(rows: T[]) {
    const { skip, take } = this.range(rows.length)
    return rows.slice(skip, skip + take)
  }
  // 弹窗链接携带主表条件，两个表独立翻页。
  params(page = this.page) {
    const params: URLSearchParams = this.parent?.params() ?? new URLSearchParams()
    if (this.facet) params.set('facet', this.facet)
    if (this.resource) params.set('resource', this.resource)
    if (this.parentId) params.set('parentId', this.parentId)
    if (this.name) params.set('table', this.name)
    if (this.q) params.set(this.name ? 'subQ' : 'q', this.q)
    if (this.status) params.set(this.name ? 'subStatus' : 'status', this.status)
    params.set(this.name ? 'subSize' : 'pageSize', String(this.size))
    params.set(this.name ? 'subPage' : 'page', String(page))
    return params
  }
}

// 只保留后台列表参数，回跳路径由路由固定。
export function savedQuery(query: Query) {
  const params = new URLSearchParams({ saved: '1' })
  for (const key of [
    'facet',
    'resource',
    'parentId',
    'q',
    'status',
    'page',
    'pageSize',
    'table',
    'subQ',
    'subStatus',
    'subPage',
    'subSize',
  ]) {
    const value = read(query[key])
    if (value) params.set(key, value)
  }
  return '?' + params.toString()
}
