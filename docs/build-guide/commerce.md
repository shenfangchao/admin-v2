# 计费、钱包、商城与验单

以「创建群聊」为例。Alice 有 15 COIN，今天首群免费，之后每群 10 COIN。她在两台设备上同时看到首群免费。需要保证第一台成功后，第二台不会在用户不知情的情况下扣 10，也不能创建两个免费群。

## 1. 先把报价、业务结果和账本分开

| 对象 | 唯一性或查询键 | 能回答的问题 |
|---|---|---|
| AppFeature、BusinessFee | 应用、功能键或业务类型 | 是否收费、按多少钱、有没有免费次数 |
| BusinessUsage | successKey 唯一，可有多行 NULL | 哪次尝试因改价失败，哪次已生成资源 |
| Wallet | 应用、用户、currency | 此刻能花多少 |
| WalletTransaction | 业务引用、metadata 和行 ID | 余额为何发生变化，变化后是多少 |
| StoreProduct、PurchaseTransaction | 应用内 productId、transactionId | 外部购买该发多少、是否已发 |
| CatalogProduct、ShopOrder | 应用下商品、用户请求编号 | 虚拟商品用内部余额买到了什么 |

Wallet.balance 为 DECIMAL(18,2)。流水 amount 使用有符号增量，balanceAfter 保存变更后余额。内部全程定点，用户端金额字符串按原精度解析。运营改余额时重读旧值，检查表单 previousBalance，按差额写明原因和审计。对账只在起始余额与历史流水都完整时使用「起始值 + 增量总和」。

### 读报价

GET /business-fees/create_group 或 /business-fees/create_place_list。分别映射 groupFee 和 listFee，共用业务收费页面。未知业务 404。功能停用或无规则按免费且未开启处理。仅 quota 模式保留 freeLimit。

```text
period = lifetime → 不设起点
period = monthly  → 北京时间本月一日 00:00 对应的 UTC 时刻
其他按日周期      → 北京时间当天 00:00 对应的 UTC 时刻
used = COUNT(当前应用、用户、业务、outcome='free' 且落在周期内)
freeRemaining = enabled ? max(0, freeLimit - used) : 0
actualPrice = enabled 且 freeRemaining 为 0 时取 price，否则 0
canAfford = actualPrice 为 0 或 COIN 余额 >= actualPrice
```

示例报价的数据部分如下。报价不占用名额，不锁定价格。

```json
{"businessType":"create_group","enabled":true,"price":10,"name":"创建聊天群组","description":"","freeLimit":1,"freeRemaining":1,"period":"daily","actualPrice":0,"currency":"COIN","balance":"15","canAfford":true}
```

POST /groups 传入业务字段、请求编号和用户确认的数字价格。示例须替换为合格成员的真实 ID。

```json
{"name":"周末徒步","memberIds":["Bob的ID","Carol的ID"],"requestId":"hiking-00001","expectedPrice":0}
```

### 写事务

```text
预生成新资源 UUID，规范化名称、成员或地点列表
digest = SHA256(JSON.stringify({...规范化业务字段,ids}))
successKey = SHA256(JSON.stringify([appId,userId,businessType,trim(requestId)]))
result = transaction(tx =>
  按固定次序锁活跃用户，检查业务关系和对象归属
  读当前规则，查 successKey
  若已有成功且 digest 不同，抛 409 REQUEST_REUSED
  若相同，返回原 resultId，不创建资源
  在锁内重新计算实际价格
  若开通收费或显式传价，且 expectedPrice 与实际价格不严格相同
    写失败 BusinessUsage(price_changed, successKey=NULL)
    返回 error(409, PRICE_CHANGED)
  若价格 > 0
    条件扣减，影响 0 行时写失败 BusinessUsage(insufficient, successKey=NULL)
    如扣减失败，返回 error(400, INSUFFICIENT_BALANCE)
    读最新余额，写 type=business_fee 的负流水
  写成功 BusinessUsage，保存摘要、成功键、资源 ID 和可选流水 ID
  创建群及成员，或清单及明细
  返回新资源 ID
)
若 result.error 存在，在事务提交之后转成 HTTP 错误
```

关掉规则且没有传 requestId 时，通用收费函数可直接放行，具体接口仍可要求编号。建群要求 requestId 或兼容字段 id。收费函数接收非空、原长不超过 128 的字符串，摘要不包含报价。成功结果分 disabled、free、paid。失败记录不占成功键，允许调价后原编号重新确认。**业务创建失败必须抛出异常并回滚整笔扣款**，这与主动保留一次报价失败的处理不同。

```sql
UPDATE wallets
   SET balance = balance - ?, updated_at = UTC_TIMESTAMP(3)
 WHERE app_id = ? AND user_id = ? AND currency = 'COIN' AND balance >= ?;
-- 参数依次为锁内计算的正价格、应用内部 ID、用户 ID、同一价格。
-- 仅影响一行才可继续，使用同一个事务连接读取结果。
SELECT balance FROM wallets
 WHERE app_id = ? AND user_id = ? AND currency = 'COIN';
```

| 顺序 | 操作 | 应看到的结果 | 余额 |
|---|---|---|---|
| 1 | A 编号确认 0，先获锁 | 新群 G1，free，无扣款流水 | 15 |
| 2 | B 编号确认 0，后获锁 | 409 PRICE_CHANGED，写失败记录，无群 | 15 |
| 3 | B 重新报价并确认 10 | 新群 G2，paid，流水 -10 引用 G2 | 5 |
| 4 | B 同内容重发 | 返回 G2，无新流水 | 5 |
| 5 | B 换名字再发 | 409 REQUEST_REUSED | 5 |
| 6 | C 编号确认 10 | 400 INSUFFICIENT_BALANCE，无群 | 5 |

**新增一种收费业务的做法**　注册稳定业务名及功能键，绑定后台规则和依赖，定义哪些规范化字段代表同一次操作，把收费与创建放进同一事务，补充报价、重放、资源被删后重放和并发测试。只新增后台配置行无法让新业务自动产生扣费。

## 2. 签到、解锁、商城和赠礼

- **签到**　GET /wallet/rewards/daily-check-in 计算预览，POST 执行。取 UTC 零时作为 rewardDate。昨天签到则连续天数加一，断签从 1 开始，当天已领不再加。wallet_rewards 可提供正数数组，取 (streak-1) 对数组长度求余。没有有效数组时用单日配置，默认 80。邀请奖励默认 500，单独配置。签到记录、钱包和流水同时提交。北京时间 07:59 到 08:00 跨越签到日，免费名额在当地午夜刷新。
- **解锁**　POST /wallet/unlock/:contentId 校验本应用内容、正价格、COIN 及已有权益。用条件扣款、解锁记录和负流水组成一个事务。测试在同一用户并发点击后只得到一次权益，详情重新拉取。
- **商城**　POST /shop/orders 接收 productId、8 至 64 位字母数字下划线或连字符组成的 requestId、可选字符串 expectedPrice。锁内查同一用户订单和旧 shop_purchase 流水，检查商品、币种、有效期与价格，写 ShopOrder、InventoryItem 和负流水。重放时返回原订单及物品和当前余额。装备时按用户、物品类型、槽位和有效期核对，过期物品不再渲染。
- **赠礼**　私信 /conversations/:id/gifts 与房间 /rooms/:id/gifts 分别绑定会话和房间。房间请求要求 productId、UUID requestId 和字符串 expectedPrice。检查成员身份、可用商品类型和报价。订单与流水保留目标及商品快照信息。客户端只能展示已提交结果，不能用普通消息伪造支付成功状态。

## 3. Apple 购买与补单

以下描述此版本的服务端行为。外部适配器可替换为测试实现。测试实现只能在隔离环境启用，不从 HTTP 请求接收「验证通过」标记。

### 入口校验

POST /wallet/apple/purchases。transactionId 为 1–191 位数字字符串，productId 为 1–191 字符。先读应用的 apple_iap 设置中的 enabled、bundleId 和 allowSandbox。客户端购买时将当前用户 UUID 绑定为 appAccountToken，切换账号后不得把旧账号交易交给新用户。下例只说明字段形状，签名占位值不能通过验证。

```json
{"transactionId":"123456789","productId":"example.coins.100","signedTransaction":"header.payload.signature"}
```

| 分支 | 处理 |
|---|---|
| 有 signedTransaction | 优先使用，最多 30000 字符，三段 JWS。当前 SignedDataVerifier 走 SANDBOX，需许可沙盒并提供受信根证书，验证签名、证书链、应用和交易。检查消耗品、数量 1、未撤销、未失效、商品和交易号匹配 |
| 无签名字段 | receiptData 为 4–700000 字符的 Base64。先请求生产收据校验，21007 且允许沙盒才走沙盒，检查 bundle、交易明细、商品和数量 |
| 用户归属不符 | appAccountToken 缺失或与当前 UUID 不符，403，不发放 |
| 外部暂不可用 | 503 APPLE_VERIFICATION_UNAVAILABLE，记录 pending 尝试，未验证的尝试不构成交易所有权凭据 |

签名交易的沙盒路径不能推断为已支持生产签名交易。签名错误不回退到另一个凭证。外部请求在入账事务之前完成，避免持有数据库锁等待网络。

### 验证通过后的决策顺序

1. 锁活跃用户，查应用设置 `redeemed:SHA256(transactionId)` 防重标记和应用内原交易。拦截冲突归属和已冲正订单。将本次 PaymentAttempt 更新为 completed，与后续写入共同提交。
2. 用应用、type=purchase、metadata.transactionId 查账本。存在时核对 userId 与 metadata.productId，相符则返回当前钱包、可空原订单和 idempotent=true。即使后台删除过订单，也不能重复发放。
3. 有原订单但无匹配账本时返回 409 APPLE_LEDGER_MISSING，转人工核对。不能直接补发。
4. 取本应用 StoreProduct。商品下架仍允许处理已付款排队交易，商品不存在则中断。grantAmount 必须为正、grantCurrency 为 COIN。创建 PurchaseTransaction，保存验证模式、环境和商品快照，receipt 置空。
5. upsert 钱包并增加发放额，写 purchase 正流水、balanceAfter、订单引用、transactionId、productId 和验证环境。提交后返回 idempotent=false。若 HTTP 响应丢失，客户端使用同一交易补单。

**重建建议**　用可控验证器模拟「第一次超时、第二次成功、第三次成功」，结果应为一次入账。再将第三次 token 改为另一用户、或制造订单存在但账本缺失，均不得增加余额。客户端仅在服务端确认交付或幂等成功后结束对应队列项。日志仅记录脱敏交易标识与状态。
