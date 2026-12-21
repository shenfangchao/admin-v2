# 01　基础平台、身份和管理后台

## 1. 固定 HTTP 契约

后台采用服务端渲染和表单提交，移动端用 JSON，两者共用数据库和领域规则。路径以 /api/v2 为客户端前缀。除非另有说明，后文的业务路径均省略此前缀。

| 场景 | 必需输入 | 失败结果 |
|---|---|---|
| 应用识别 | X-App-Id 为公开编号、X-App-Key 为原始应用密钥 | 缺失 401 APP_CREDENTIALS_REQUIRED，无效或应用停用 403 INVALID_APP |
| 用户接口 | 应用头加 Authorization，值为 Bearer 和访问令牌，中间一个空格 | 无会话、过期、已撤销或跨应用为 401 |
| 基础接口 | bootstrap 允许没有用户令牌。带了令牌就必须有效 | 刷新接口例外，凭 refreshToken 更新 |
| 业务接口 | 再检查模块开关、模块规则、资源所属、用户与资源的关系 | 403 拒绝操作，404 资源不存在或对当前身份不可见 |
| 类型和业务校验 | JSON 类型、长度、范围、枚举、状态 | 基础表单常用 422，业务路由常用 400 VALIDATION_ERROR |
| 并发冲突 | 版本、摘要或状态不一致 | 409，重新读取状态，不能一律自动重发 |

普通成功响应使用 data 和 meta，部分领域保留 code=0 与 message=ok。基础接口的 meta 常含 requestId，业务列表常含 page、pageSize、total、totalPages。空结果时通用 API 的 totalPages 可以为 0。管理页即使没有数据也保留第 1 页。图片、语音、视频的内容接口返回二进制。错误响应举例：

```json
{"error":{"code":"INVALID_APP","message":"应用凭证无效"},"meta":{"requestId":"trace-001"}}
```

默认请求体 16 KiB，普通全局限流配置为每分钟 300 次，认证相关节流配置为每分钟 20 次。具体路由可以覆盖默认值。路由不应将数据库异常、密钥和外部收据原文回显给调用方。

### 应用解析算法

```text
接收请求
  要求公开编号和密钥均为非空字符串
  在同一可重复读快照中
    按 publicId 找 active 应用，关联有效 AppKey
    条件为 keyHash = SHA256(原始密钥)、未撤销、未过期
    读取已启用的 AppFeature，剔除不在功能目录的键
  复核 publicId 的字符串大小写，不能完全依赖数据库的比较规则
  context = {appId: App.id, publicId, revision, features, rules}
  如果带 Authorization 且非刷新请求
    按内部 appId 与令牌摘要取未撤销会话，检查两项期限和用户状态
    加载 context.userId 和 sessionId
  对业务路由要求用户，再检查模块与附加依赖
  最后在同一应用下检查资源权限和业务状态
```

下列查询片段中的问号使用参数绑定。密钥摘要在应用进程计算。应用登录、成员授权和管理会话各有一套生命周期。

```sql
SELECT a.id, a.publicId, a.revision
FROM App a JOIN AppKey k ON k.appId=a.id
WHERE a.publicId=? AND a.active=1 AND k.keyHash=?
  AND k.revokedAt IS NULL AND (k.expiresAt IS NULL OR k.expiresAt>UTC_TIMESTAMP(3));

SELECT s.id, s.userId
FROM UserSession s JOIN User u ON u.appId=s.appId AND u.id=s.userId
WHERE s.appId=? AND s.accessHash=? AND s.revokedAt IS NULL
  AND s.accessUntil>UTC_TIMESTAMP(3) AND s.expiresAt>UTC_TIMESTAMP(3)
  AND u.status='active';
```

**新模块映射要点**　普通业务路由按首段映射功能，再处理例外。例如 conversations 对应 direct，notes、lists、friends/discover 对应 places，notifications 和 search 对应 profile，业务收费报价依赖 wallet。users/me 是账号基础路由，users/:id/follow 属于 social，users/:id/place-profile 属于 places。不能只按 users 前缀统一授权。送礼、付费解锁、媒体上传、房间游戏等操作同时检查其他依赖。未知业务前缀建议默认拒绝。

## 2. 身份实现

### 标识与验证

| 输入 | 处理规则 |
|---|---|
| email | 去首尾空格，最长 190，校验邮箱结构，转小写。与 phoneNumber 二选一 |
| phoneNumber | 移除空白、圆括号、连字符，剥离 00 或 + 前缀，要求非零开头的 7～15 位数字，最终保存 + 和国家码号码 |
| password | 注册时去边界空格后的长度至少 8，原文长度最多 128。散列使用原始密码，不将修剪后的密码作为散列输入 |
| displayName | 默认“新用户”，最多 80 字符，不能只含空白 |
| deviceId | 会话设备标识，可选，最长 128 |
| 身份唯一键 | Identity(appId,provider,subject)。同一邮箱可在 A 与 B 分别注册，不能在 A 两次注册 |

与当前散列格式互通的 Node 核心代码如下。令牌为随机 32 字节的无填充 Base64URL。数据库的访问令牌、刷新令牌和 sid 仅存 SHA-256 小写十六进制摘要。密码使用独立随机盐，不能直接套用令牌摘要算法。

```js
import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
const derive = promisify(scrypt)
const token = () => randomBytes(32).toString('base64url')
const digest = value => createHash('sha256').update(value).digest('hex')
async function encodePassword(raw, salt = token()) {
  const bytes = await derive(raw, salt, 64)
  return salt + ':' + bytes.toString('hex')
}
async function verifyPassword(raw, stored) {
  const salt = stored?.split(':')[0] || token()
  const expected = Buffer.from(stored || '')
  const provided = Buffer.from(await encodePassword(raw, salt))
  return expected.length === provided.length && timingSafeEqual(expected, provided)
}
```

### 注册和登录

```http
POST /api/v2/auth/register
Content-Type: application/json
X-App-Id: <公开编号>
X-App-Key: <应用密钥>

{"email":"alice@example.test","password":"<测试密码>","displayName":"Alice","deviceId":"ios-1"}
```

```json
{
  "data": {
    "accessToken":"<原始访问令牌>",
    "refreshToken":"<原始刷新令牌>",
    "expiresIn":1800,
    "user":{"id":"<用户UUID>","displayName":"Alice","bio":null,"avatarId":null,"avatarUrl":null,"createdAt":"2026-12-18T01:00:00.000Z"}
  },
  "meta":{"requestId":"trace-002"}
}
```

1. 加载 SignupConfig。缺省允许注册和邮箱，兴趣最少 0 项。手机入口还要求 phoneLogin。注册开关关闭只阻止新注册。
2. POST /auth/register 在事务中创建 User 和 Identity。有 inviteCode 时校验 wallet、邀请人和防重约束，再执行邀请奖励。任一失败必须回滚相关用户、邀请和流水。返回 201。
3. POST /auth/login 按同一身份键查找。验证通过后锁 User 行，再读取 Identity 对比 userId 和 passwordHash，避免校验密码期间管理员已重置密码。失败统一返回未授权，成功返回 200。
4. 签发前验证账号 active。每次新登录新增 UserSession 和 LoginLog。accessUntil 为当前时间加 1,800 秒，expiresAt 为当前时间加 30 天。返回原始令牌一次。
5. GET /users/me 提供当前资料及引导完成状态；PATCH /users/me 只允许白名单字段。修改 avatarId 要核对 media 功能及文件归属。unreadBadges 是布尔值，更新 JSON 属性时不能覆盖其他属性。

### 刷新、短信与 Apple

**刷新竞争**　POST /auth/refresh 提交 {"refreshToken":"旧值"}。先生成新令牌对，执行下面的一次条件更新。影响行数必须为 1，然后才把新令牌返回。第二个并发请求使用相同旧值时匹配不到记录，返回 401。原始 expiresAt 不变。客户端应把并发刷新合并为一个请求。

```sql
UPDATE UserSession s JOIN User u ON u.appId=s.appId AND u.id=s.userId
SET s.accessHash=?, s.refreshHash=?, s.accessUntil=?
WHERE s.appId=? AND s.refreshHash=? AND s.revokedAt IS NULL
  AND s.expiresAt>UTC_TIMESTAMP(3) AND u.status='active';
```

POST /auth/logout 标记 revokedAt，关闭相关实时会话。后台重置密码或身份变更也要撤销旧会话。删除 LoginLog 本身不影响已签发令牌。

**短信模拟**　POST /auth/phone/send-code 以规范化号码为 subject，覆盖 Challenge 的验证码摘要、尝试数和 5 分钟有效期。同一挑战在验证时按摘要匹配、attempts 小于 5、未过期的条件原子删除。失败时累加尝试，不能只读后无条件删。现有模拟服务要求非生产环境、监听回环且来源也是本机，局域网真机不能使用该模拟通道。真实短信网关需独立接入。

**Apple**　POST /auth/apple/nonce 生成原始 nonce，保存 apple: 加摘要，五分钟有效。客户端授权请求使用 nonce 的 SHA-256；POST /auth/apple 提交原始 nonce 和 identityToken。按公开应用编号取允许的 audience，核对签名、发行方、时效、sub、iat 和 nonce。事务内消费挑战并以 apple 与 sub 查 Identity。首次创建同时要求 appleLogin=register 和允许注册，existing 模式不得自动开户。不要用可变邮箱替代 Apple sub。

### 引导写入

GET /onboarding/config 读取配置，GET /onboarding/me 读取个人草稿。首次草稿 revision 为 0。POST /onboarding/draft 仅合并出现的字段，POST /onboarding/complete 在同一事务中写用户资料和用户地点并设置 completedAt。placeIds 最多 100，去重后逐一核对当前应用中已发布的 geo_place。资料版本落后返回 409。重复完成已完成的引导返回原结果，完成后不能再覆盖为草稿。

```json
{"revision":0,"displayName":"Alice","interestIds":[],"placeIds":[]}
```

应用配置 revision、个人草稿 revision、管理员会话 version 是三个域，不能相互替代。

## 3. 管理后台实现

### 入口与页面骨架

GET /admin/login 下发 loginNonce Cookie，10 分钟有效。POST 登录表单提交 csrf、email、password；校验来源、nonce 和密码，设置 HttpOnly、SameSite=Strict、Path=/admin 的 sid，生产开启 Secure。AdminSession 初始有效期八小时。后续 POST 只接受允许的表单类型，核对来源和 SHA256("csrf:"+sid)。后台使用服务端模板转义用户输入。成功写入通常 303 跳回带筛选参数的 GET。

```text
顶栏    当前应用 | 管理员 | 角色 | 退出
侧栏    应用管理 / 配置 / 导航 / 成员 / 审计 / 分组业务模块
内容区  面包屑 → 资源 Tab → 筛选表单 → 工具栏 → 列表 → 分页
弹窗    重新使用服务端表单；提交后刷新列表，错误不得显示已成功
```

| 角色 | 进入应用 | 管理动作 |
|---|---|---|
| PLATFORM | 可选有效应用 | 创建和删除应用、成员授权、应用配置及业务管理 |
| owner | 有 Membership 的应用 | 应用配置、导航、审计、敏感业务操作。成员授权仍由平台管理员处理 |
| operator | 受 modules 限制 | 授权模块允许的普通编辑、共享媒体上传、工单处理和部分规则发布 |
| viewer | 受 modules 限制 | 只读，隐藏身份敏感信息和受限媒体内容 |

权限计算按当前成员实时生成。管理员取已启用集合，普通成员再与 modules 取交集；null 表示未限定，空数组表示没有模块。hidden 只影响侧栏显示。访问 URL 还要检查模块和角色。合并登录管理时只展示有权访问的手机或 Apple Tab。收费聚合页同理。站内通知管理入口沿用 realtime 的后台授权，不能推导出用户端的通知读取权限。

### 创建与发布

```text
创建应用(name, publicId, locale, features)
  要求 PLATFORM，名称 1..80，公开编号匹配 ^[a-zA-Z0-9_-]{3,48}$
  验证语言及功能依赖，目录中所有键均生成开关和规则
  生成 key = "v2_" + 随机令牌，展示一次
  BEGIN
    写 App、AppKey(摘要和前10字符)、AppFeature、Membership(owner)
    写 AppConfigRevision(1, 名称/语言/功能/导航完整快照)
    更新 AdminSession.appId，version 加一，写 app.create 审计
  COMMIT
```

发布配置时先锁定当前 App，再检查会话版本、有效期、账号状态和当前成员授权。要求 body.appId 等于会话内部编号，body.revision 与数据库一致。对目标模块校验 value 在 choices 内，写入新版本快照和审计。两个标签页提交同一 revision 时只有一个成功。角色变更另以 memberVersion 保护；旧表单不能在权限收回后继续写。

### 一张关系表从查询到删除

以 GET /admin/manage/social?resource=friends 为例。全局好友列表只展示每对一次。若带 parentId，固定当前用户为左侧并移除大小比较，否则一半用户会漏好友。以下为全局分页查询，用同一 FROM 和 WHERE 计算 COUNT(*)，非空关键词才追加昵称条件。

```sql
SELECT f.id, r.id AS reverseId, a.displayName AS firstName, b.displayName AS secondName,
       GREATEST(f.created_at,r.created_at) AS friendsAt
FROM user_follows f
JOIN user_follows r ON r.app_id=f.app_id
  AND r.follower_id=f.following_id AND r.following_id=f.follower_id
JOIN User a ON a.appId=f.app_id AND a.id=f.follower_id
JOIN User b ON b.appId=f.app_id AND b.id=f.following_id
WHERE f.app_id=? AND f.follower_id<f.following_id
  AND (LOCATE(?,a.displayName)>0 OR LOCATE(?,b.displayName)>0)
ORDER BY friendsAt DESC,f.id DESC LIMIT ? OFFSET ?;
```

- q、status、facet、page、pageSize 都从服务端解析。每页仅接受 10、20、50、100，缺省 20。先统计，再把页号约束在 1 到 max(1,ceil(total/size))，最后计算 offset。排序增加稳定主键。动态排序列通过白名单映射。
- 用户详情跳转附带 parentId。弹窗子表另用 table、subQ、subStatus、subPage、subSize。资源切换或新搜索回第一页。删除末页最后一条回上一个有效页。
- GET /admin/user-options 按应用、当前作用域及搜索词查询有效用户。群成员排除已加入者，预约排除已预约者，私信发送者限定当前参与双方，房间消息限定有效成员。改变主用户后清空旧候选项，并丢弃迟到的检索结果。
- 公共表单字段 csrf、version、appId、revision 后附 resource、action、目标 id。解除好友附 reverseId，防止用户取消又重新关注时误删新关系。申请删除附 updatedAt。危险操作还需 confirm=yes 和当前管理员密码。表单校验不能替代事务内复查。

| 页面 | 表单动作及字段示意 | 事务效果 |
|---|---|---|
| 用户关系 | action=relation，resource=followers，userId=A，otherId=B | 创建 B→A；若反向边存在，完成待处理申请 |
| 用户关系 | resource=requests，action=accept，id=申请编号 | 只允许 pending 变更，补齐双向关注 |
| 用户资料 | action=balance，id、previousBalance、balance、note | 比较原额，写目标额及差额流水 |
| 业务新增 | action=addRecord，按类型提交 userId、title、text、pictures | 校验发布者、媒体和模块规则，写主表及关联 |
| 子表 | action=addRelated，resource、parentId、userId | 父资源与目标必须属于当前应用，复核资格 |
| 站内通知 | action=send，batchId、scope、recipients、title、text | 确认名单和数量，写通知、批次审计，提交后发布事件 |

对于 delete、refund、balance、resetPassword、identity、score 等动作，服务端核对勾选确认和当前操作人的密码。审计只保存操作人、应用、请求编号、动作、目标标识以及必要的变更摘要。不得记录密码、原始密钥或文件内容。

## 4. 删除、注销与数据隔离

资源硬删除先锁定并核对版本，再按业务归属清理子项。评论树须覆盖后代；群消息清理不能复用旧序号；移除成员不能删除账号。应用删除前核对平台管理员、公开编号、revision 和密码，处理管理会话指向、配置、关系及媒体回收。外键拒绝时回滚，不能临时关外键强行继续。

| 请求 | 删除范围 | 保留内容 |
|---|---|---|
| DELETE /users/me，confirm=true | 当前用户身份、会话和个人数据 | 已有钱包流水或作为受邀者存在邀请归属时保留脱敏用户主键等必要关系 |
| 后台永久删除用户 | 经敏感校验后清理关联业务并执行永久路径 | 不将自助注销的保留分支直接套用到后台。应单独验收交易防重与共享对象 |
| 移除个人会话或清空 | 仅影响该成员可见范围 | 对方历史、其他业务引用 |
| 用户删除通知 | 设置 dismissedAt | 通知原始行、邀请、统计及签到防重 |
| 删除媒体 | 删除无业务引用的 Media | 其他逻辑文件仍引用同一摘要时保留物理对象 |

每个删除场景至少准备 A 与 B 两个应用、同应用内两个用户，再检查另一个应用的记录计数和目标对象是否未变。删除执行一半时模拟异常，确认整笔回滚。
