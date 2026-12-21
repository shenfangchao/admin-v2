import { Ajv } from 'ajv'
import { prisma } from '../lib/prisma.js'
import { AppError } from '../lib/errors.js'

const ajv = new Ajv({ allErrors: true, strict: false })

export async function validateAttributes(
  appId: string,
  resourceGroup: string,
  kind: string,
  version: number,
  value: Record<string, unknown>,
): Promise<void> {
  const definition = await prisma.resourceSchema.findFirst({
    where: { appId, resourceGroup, kind, version, active: true },
  })
  if (!definition) return
  const validate = ajv.compile(definition.schema as object)
  if (!validate(value)) {
    throw new AppError(
      400,
      'ATTRIBUTE_SCHEMA_INVALID',
      '扩展字段不符合当前 App Schema',
      validate.errors ?? [],
    )
  }
}
