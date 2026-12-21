import { createHash } from 'node:crypto'
import { Environment, SignedDataVerifier, Type, VerificationException, VerificationStatus } from '@apple/app-store-server-library'
import { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma.js'
import { jsonObject } from '../lib/http.js'
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js'
import { lockActiveUsers, socialTransaction } from './social-common.js'

export async function appleIAPSettings(appId: string) {
  const row = await prisma.appSetting.findUnique({ where: { appId_key: { appId, key: 'apple_iap' } } })
  const value = jsonObject(row?.value)
  return {
    enabled: value.enabled === true,
    bundleId: typeof value.bundleId === 'string' ? value.bundleId : '',
    allowSandbox: value.allowSandbox === true,
  }
}

async function appleReceiptRequest(receiptData: string, sandbox: boolean) {
  try {
    const response = await fetch(
      sandbox
        ? 'https://sandbox.itunes.apple.com/verifyReceipt'
        : 'https://buy.itunes.apple.com/verifyReceipt',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ 'receipt-data': receiptData, 'exclude-old-transactions': false }),
        signal: AbortSignal.timeout(8000),
      },
    )
    if (!response.ok) throw Error('Apple unavailable')
    return jsonObject(await response.json())
  } catch {
    throw new AppError(503, 'APPLE_VERIFICATION_UNAVAILABLE', 'Apple 校验服务暂时不可用，请稍后补单')
  }
}

export async function verifyAppleReceipt(
  receiptData: string,
  transactionId: string,
  productId: string,
  userId: string,
  settings: { bundleId: string; allowSandbox: boolean },
) {
  let result = await appleReceiptRequest(receiptData, false)
  if (result.status === 21007) {
    if (!settings.allowSandbox) forbidden('此 App 未启用沙盒交易')
    result = await appleReceiptRequest(receiptData, true)
  }
  if ([21005, 21009].includes(Number(result.status)) || Number(result.status) >= 21100)
    throw new AppError(503, 'APPLE_VERIFICATION_UNAVAILABLE', 'Apple 校验服务暂时不可用，请稍后补单')
  if (result.status !== 0) throw new AppError(400, 'APPLE_RECEIPT_INVALID', 'Apple 收据校验失败')
  if (!['Production', 'Sandbox'].includes(String(result.environment))) badRequest('Apple 收据环境不正确')
  if (result.environment === 'Sandbox' && !settings.allowSandbox) forbidden('此 App 未启用沙盒交易')
  const receipt = jsonObject(result.receipt)
  if (!settings.bundleId || receipt.bundle_id !== settings.bundleId) forbidden('收据不属于此 App')
  const items = Array.isArray(receipt.in_app) ? receipt.in_app : []
  const latestItems = Array.isArray(result.latest_receipt_info) ? result.latest_receipt_info : []
  const matches = [...items, ...latestItems]
    .map(jsonObject)
    .filter((row) => row.transaction_id === transactionId && row.product_id === productId)
  const item = matches.find((row) => String(row.quantity) === '1')
  if (
    !item ||
    matches.some(
      (row) =>
        row.cancellation_date ||
        row.cancellation_date_ms ||
        row.expires_date_ms ||
        (row.quantity != null && String(row.quantity) !== '1'),
    )
  )
    throw new AppError(400, 'APPLE_TRANSACTION_INVALID', '收据中没有有效的对应充值交易')
  // Apple 可在 latest_receipt_info 中返回账号凭证，只接受同一笔交易的凭证。
  const accountTokens = matches
    .map((row) => row.app_account_token)
    .filter((token) => token != null && token !== '')
  if (!accountTokens.length)
    throw new AppError(403, 'APPLE_ACCOUNT_TOKEN_MISSING', 'Apple 未返回对应充值交易的账号凭证')
  if (
    accountTokens.some((token) => typeof token !== 'string' || token.toLowerCase() !== userId.toLowerCase())
  )
    throw new AppError(403, 'APPLE_ACCOUNT_TOKEN_MISMATCH', '此充值交易不属于当前账号')
  return {
    environment: String(result.environment),
    bundleId: settings.bundleId,
    originalTransactionId: String(item.original_transaction_id || transactionId),
    purchasedAt: String(item.purchase_date_ms || ''),
    receiptHash: createHash('sha256').update(receiptData).digest('hex'),
  }
}

// Apple Root CA - G3，指纹见 Apple 公布的系统根证书清单。
const appleRoot = Buffer.from('MIICQzCCAcmgAwIBAgIILcX8iNLFS5UwCgYIKoZIzj0EAwMwZzEbMBkGA1UEAwwSQXBwbGUgUm9vdCBDQSAtIEczMSYwJAYDVQQLDB1BcHBsZSBDZXJ0aWZpY2F0aW9uIEF1dGhvcml0eTETMBEGA1UECgwKQXBwbGUgSW5jLjELMAkGA1UEBhMCVVMwHhcNMTQwNDMwMTgxOTA2WhcNMzkwNDMwMTgxOTA2WjBnMRswGQYDVQQDDBJBcHBsZSBSb290IENBIC0gRzMxJjAkBgNVBAsMHUFwcGxlIENlcnRpZmljYXRpb24gQXV0aG9yaXR5MRMwEQYDVQQKDApBcHBsZSBJbmMuMQswCQYDVQQGEwJVUzB2MBAGByqGSM49AgEGBSuBBAAiA2IABJjpLz1AcqTtkyJygRMc3RCV8cWjTnHcFBbZDuWmBSp3ZHtfTjjTuxxEtX/1H7YyYl3J6YRbTzBPEVoA/VhYDKX1DyxNB0cTddqXl5dvMVztK517IDvYuVTZXpmkOlEKMaNCMEAwHQYDVR0OBBYEFLuw3qFYM4iapIqZ3r6966/ayySrMA8GA1UdEwEB/wQFMAMBAf8wDgYDVR0PAQH/BAQDAgEGMAoGCCqGSM49BAMDA2gAMGUCMQCD6cHEFl4aXTQY2e3v9GwOAEZLuN+yRhHFD/3meoyhpmvOwgPUnPWTxnS4at+qIxUCMG1mihDK1A3UT82NQz60imOlM27jbdoXt2QfyFMm+YhidDkLF1vLUagM6BgD56KyKA==', 'base64')

async function verifySandboxTransaction(
  signedTransaction: string,
  transactionId: string,
  productId: string,
  userId: string,
  settings: { bundleId: string; allowSandbox: boolean },
) {
  if (!settings.allowSandbox) forbidden('此 App 未启用沙盒交易')
  const verifier = new SignedDataVerifier([appleRoot], true, Environment.SANDBOX, settings.bundleId)
  let order
  try {
    order = await verifier.verifyAndDecodeTransaction(signedTransaction)
  } catch (error) {
    if (error instanceof VerificationException && error.status === VerificationStatus.RETRYABLE_VERIFICATION_FAILURE)
      throw new AppError(503, 'APPLE_VERIFICATION_UNAVAILABLE', 'Apple 签名校验暂时不可用，请稍后补单')
    throw new AppError(400, 'APPLE_SIGNATURE_INVALID', 'Apple 签名交易校验失败')
  }
  if (order.transactionId !== transactionId || order.productId !== productId ||
      order.type !== Type.CONSUMABLE || order.quantity !== 1 || order.revocationDate != null ||
      order.revocationReason != null || order.expiresDate != null)
    throw new AppError(400, 'APPLE_TRANSACTION_INVALID', '签名交易与充值订单不匹配')
  if (!order.appAccountToken)
    throw new AppError(403, 'APPLE_ACCOUNT_TOKEN_MISSING', 'Apple 未返回对应充值交易的账号凭证')
  if (order.appAccountToken.toLowerCase() !== userId.toLowerCase())
    throw new AppError(403, 'APPLE_ACCOUNT_TOKEN_MISMATCH', '此充值交易不属于当前账号')
  return {
    environment: Environment.SANDBOX,
    bundleId: settings.bundleId,
    originalTransactionId: order.originalTransactionId ?? transactionId,
    purchasedAt: String(order.purchaseDate ?? ''),
    receiptHash: createHash('sha256').update(signedTransaction).digest('hex'),
  }
}

export async function grantApplePurchase(
  appId: string,
  userId: string,
  input: { transactionId?: unknown; productId?: unknown; receiptData?: unknown; signedTransaction?: unknown },
) {
  const { transactionId, productId, receiptData, signedTransaction } = input
  if (typeof transactionId !== 'string' || !/^\d{1,191}$/.test(transactionId))
    badRequest('Apple transactionId 格式不正确')
  if (typeof productId !== 'string' || !productId.trim() || productId.length > 191)
    badRequest('productId 格式不正确')
  if (signedTransaction !== undefined) {
    if (typeof signedTransaction !== 'string' || signedTransaction.length > 30000 ||
        !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(signedTransaction))
      badRequest('signedTransaction 格式不正确')
  } else if (typeof receiptData !== 'string' || receiptData.length < 4 || receiptData.length > 700000 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(receiptData)) {
    badRequest('receiptData 格式不正确')
  }
  const validationMode = typeof signedTransaction === 'string' ? 'apple_signed_transaction' : 'apple_receipt'
  const settings = await appleIAPSettings(appId)
  if (!settings.enabled || !settings.bundleId) forbidden('此 App 尚未启用 Apple 充值')
  const where = { appId_transactionId: { appId, transactionId } }
  let validation
  try {
    if (typeof signedTransaction === 'string') {
      validation = await verifySandboxTransaction(signedTransaction, transactionId, productId, userId, settings)
    } else {
      if (typeof receiptData !== 'string') badRequest('receiptData 格式不正确')
      validation = await verifyAppleReceipt(receiptData, transactionId, productId, userId, settings)
    }
  } catch (error) {
    // 超时只记录待重试，不允许未验证的请求抢占交易归属。
    if (error instanceof AppError && error.statusCode === 503)
      await prisma.paymentAttempt.upsert({
        where,
        create: { appId, transactionId, userId, productId },
        update: {},
      })
    throw error
  }
  return socialTransaction(async (tx) => {
    await lockActiveUsers(tx, appId, [userId])
    const redeemed = 'redeemed:' + createHash('sha256').update(transactionId).digest('hex')
    if (await tx.appSetting.findUnique({ where: { appId_key: { appId, key: redeemed } } }))
      throw new AppError(409, 'APPLE_TRANSACTION_CONFLICT', '该交易已经发放')
    const existing = await tx.purchaseTransaction.findUnique({
      where: { appId_transactionId: { appId, transactionId } },
    })
    if (
      existing &&
      (existing.userId !== userId ||
        existing.productId !== productId ||
        !['apple_receipt', 'apple_signed_transaction'].includes(String(jsonObject(existing.metadata).validationMode)))
    )
      throw new AppError(409, 'APPLE_TRANSACTION_CONFLICT', '交易已被其他账号或充值记录使用')
    if (existing?.status === 'refunded') throw new AppError(409, 'REFUNDED', '订单已冲正')
    await tx.paymentAttempt.upsert({
      where,
      create: { appId, userId, productId, transactionId, status: 'completed' },
      update: { userId, productId, status: 'completed' },
    })
    // 后台删除充值记录后，保留的账本仍是防重依据，补单可以正常结束队列。
    const ledger = await tx.walletTransaction.findFirst({
      where: { appId, type: 'purchase', metadata: { path: '$.transactionId', equals: transactionId } },
    })
    if (ledger) {
      if (ledger.userId !== userId || jsonObject(ledger.metadata).productId !== productId)
        forbidden('交易已被其他账号或商品使用')
      const wallet = await tx.wallet.findUniqueOrThrow({
        where: { appId_userId_currency: { appId, userId, currency: ledger.currency } },
      })
      return { wallet, purchase: existing, transactionId, productId, idempotent: true }
    }
    if (existing) throw new AppError(409, 'APPLE_LEDGER_MISSING', '充值记录与账本不一致，请联系客服')
    const product = await tx.storeProduct.findUnique({ where: { appId_productId: { appId, productId } } })
    // 已付款的排队交易允许在商品下架后完成交付；新购买由商品列表控制。
    if (!product) notFound('充值商品不存在，请联系客服完成补单')
    if (!product.grantAmount.isPositive() || product.grantCurrency !== 'COIN')
      badRequest('充值商品配置不正确')
    const purchase = await tx.purchaseTransaction.create({
      data: {
        appId,
        userId,
        transactionId,
        productId,
        amountGranted: product.grantAmount,
        receipt: null,
        metadata: {
          validationMode,
          ...validation,
          productSnapshot: {
            productId,
            name: product.name,
            price: product.price.toString(),
            priceCurrency: product.priceCurrency,
            grantCurrency: product.grantCurrency,
          },
        } as Prisma.InputJsonValue,
      },
    })
    const wallet = await tx.wallet.upsert({
      where: { appId_userId_currency: { appId, userId, currency: product.grantCurrency } },
      create: { appId, userId, currency: product.grantCurrency, balance: product.grantAmount },
      update: { balance: { increment: product.grantAmount } },
    })
    await tx.walletTransaction.create({
      data: {
        appId,
        userId,
        type: 'purchase',
        amount: product.grantAmount,
        balanceAfter: wallet.balance,
        currency: product.grantCurrency,
        referenceType: 'purchase',
        referenceId: purchase.id,
        metadata: {
          transactionId,
          productId,
          validationMode,
          environment: validation.environment,
        },
      },
    })
    return { wallet, purchase, transactionId, productId, idempotent: false }
  })
}
