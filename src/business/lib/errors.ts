export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details: unknown[] = [],
  ) {
    super(message)
  }
}

export function notFound(message = '资源不存在'): never {
  throw new AppError(404, 'NOT_FOUND', message)
}

export function forbidden(message = '无权执行此操作'): never {
  throw new AppError(403, 'FORBIDDEN', message)
}

export function badRequest(message: string, details: unknown[] = []): never {
  throw new AppError(400, 'VALIDATION_ERROR', message, details)
}

export function insufficientBalance(message = '余额不足'): never {
  throw new AppError(400, 'INSUFFICIENT_BALANCE', message)
}
