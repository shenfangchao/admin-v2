export function serialize<T>(value: T): T {
  return JSON.parse(
    JSON.stringify(value, (_key, item: unknown) => {
      if (typeof item === 'bigint') return item.toString()
      if (typeof item === 'string') return item
      if (item && typeof item === 'object' && 'toNumber' in item && typeof item.toNumber === 'function') {
        return item.toNumber()
      }
      return item
    }),
  ) as T
}
