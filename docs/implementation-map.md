# Admin V2 服务端技术实现文档

适用版本 `admin-v2 0.2.0` · 源码核对日期 2026-12-18 · 数据库迁移基线 `202612180001_notification_dismissal`

Admin V2 用一个 Node.js 进程同时提供管理后台、客户端 API 和 WebSocket。多个应用共用服务，按应用分别配置功能、账号、权限、媒体和业务数据。本文描述当前代码。规划和历史迁移对照分别见 [V2 技术设计](v2-design.md) 和 [V1 功能盘点](v1-inventory.md)。

| 想做的事 | 从这里开始 |
| --- | --- |
| 本地启动、真机连接、排查报错 | [运行环境](#运行环境) · [故障定位](#故障定位) |
| 接入一个客户端 | [客户端请求链路](#客户端请求链路) · [接口索引](routes.md) |
| 改后台表格、权限或菜单 | [后台请求链路](#后台请求链路) · [数据维护手册](admin-data.md) |
| 查一条业务数据为什么能读、不能改 | [数据与模块定位](#数据与模块定位) · [关系与通信](#关系与通信) |
| 添加功能或收费项目 | [扩展与回归](#扩展与回归) · [收费与钱包](#收费与钱包) |

## 进程与代码结构

```mermaid
flowchart TB
  B[管理浏览器] -->|Cookie 与表单| A[Fastify]
  C[独立客户端] -->|应用凭证与用户令牌| A
  C -->|一次性票据| W[WebSocket]
  A --> M[后台权限与 EJS 页面]
  A --> R[客户端身份与功能校验]
  R --> S[业务路由与服务]
  M --> D[Prisma 与参数化 SQL]
  S --> D
  D --> DB[(MySQL)]
  M --> F[媒体读写与鉴权]
  R --> F
  F --> O[(阿里云 OSS)]
  S -->|提交后发布| W
  DB -->|PushJob| P[推送任务]
  P --> AP[APNs]
```

1. [main.ts](../src/main.ts) 调用 [settings()](../src/config.ts) 解析环境，创建应用并监听一个端口。收到 SIGINT 或 SIGTERM 后调用 `app.close()`。
2. [buildApp()](../src/app.ts) 检查模板和静态资源、初始化存储、注册 Cookie、表单、multipart、EJS、限流和错误处理，启动媒体清理定时器。默认请求体上限为 16 KiB，上传另设限制。
3. 后台由 [app.ts](../src/app.ts) 处理登录、应用创建和切换等入口，[console.ts](../src/console.ts) 负责应用内管理。模板在 [views](../src/views/)，样式和浏览器行为在 [public](../src/public/)。无需单独启动前端开发服务器。
4. [client.ts](../src/client.ts) 在 `/api/v2` 下处理应用识别、账号及基础资源。[business/index.ts](../src/business/index.ts) 给业务路由追加用户和功能校验，再由 [routes/public.ts](../src/business/routes/public.ts) 注册各模块。WebSocket 使用同一个 HTTP Server 的 upgrade 事件。
5. 业务代码经 [Prisma Client](../src/business/lib/prisma.ts) 访问同一数据库。部分列表联表查询、行锁和原子更新使用参数化 SQL。业务模块的 Prisma 引用在进程内绑定，测试时应避免在同一进程同时绑定多个不同数据库。

## 运行环境

依赖见 [package.json](../package.json)。Node.js 最低版本为 22.12，项目使用 TypeScript、Fastify、EJS、Prisma 与 MySQL。首次建库、迁移和管理员初始化按 [README](../README.md#新环境初始化) 执行。已有环境通常只需在项目根目录运行 `npm run dev`。

| NODE_ENV | 配置来源 | 数据库和同名账号 | 文件存储 |
| --- | --- | --- | --- |
| development | .env | admin_v2_dev | DEV_OSS_ 配置，admin-v2/dev/ |
| test | .env.test | admin_v2_test | 本机 .local/admin-v2/test/ |
| production | 运行环境或 .env | admin_v2_prod | OSS_ 配置，admin-v2/prod/ |

- 启动前指定 `NODE_ENV=test` 才会选择测试配置文件。开发和测试库只允许连接 `127.0.0.1`。生产环境要求 `PUBLIC_ORIGIN` 使用 HTTPS。
- 默认监听 `127.0.0.1:3200`。当前启动脚本虽然带有 `--host` 参数，但 [config.ts](../src/config.ts) 实际读取环境变量 `HOST`、`PORT` 和 `PUBLIC_ORIGIN`。真机调试时将下例的 IP 换成本机当前局域网地址，手机和电脑需网络互通。
- `PUBLIC_ORIGIN` 应与浏览器实际访问的协议、主机及端口一致，不带尾斜杠。开发 H5 跨域时可用 `DEV_CLIENT_ORIGINS` 设置逗号分隔的来源白名单，仅对非生产环境的 `/api/v2/` 生效。不要把后台 Cookie 用作客户端凭证。

```sh
HOST=0.0.0.0 PORT=3200 PUBLIC_ORIGIN=http://192.168.1.20:3200 npm run dev
```

| 地址 | 应观察到的结果 |
| --- | --- |
| `/admin/` | 登录页或已登录的应用列表 |
| `/health/live` | 进程能响应，status 为 ok |
| `/health/ready` | 资源检查通过、数据库名和指定迁移完成记录匹配时返回 ready，失败返回 503 |
| `/api/v2/bootstrap` | 带应用凭证返回配置，直接在浏览器打开通常返回 401 |

就绪探针不会验证 OSS 上传、Apple 验单、APNs 投递或 RTC 接通。服务启动也不会自动执行迁移。客户端项目独立运行，服务端不托管 Ploci H5 副本。

## 客户端请求链路

### 应用与用户是两层身份

| 输入 | 解析位置 | 结果 |
| --- | --- | --- |
| X-App-Id | [platform.ts](../src/platform.ts) | 对应 App.publicId，服务内部查询使用 App.id |
| X-App-Key | 同上 | 按摘要匹配当前应用有效、未撤销的 AppKey |
| Authorization | [client.ts](../src/client.ts) | Bearer 令牌按摘要、所属应用、有效期和用户状态匹配 UserSession |
| 功能与策略 | [catalog.ts](../src/catalog.ts)、[business/index.ts](../src/business/index.ts) | features 决定模块可用性，rules 约束具体操作，资源所属及成员关系继续由业务层检查 |

每个普通 API 请求在 onRequest 阶段读取应用。bootstrap 在可重复读事务中取得应用版本和已开启功能，避免读到混合版本。服务端通过 `req.tenant.id` 确定内部应用范围。客户端传来的资源 ID、用户 ID 均不能代替应用校验。

**首次接入示例**　把应用标识和密钥放在当前终端的环境变量中。示例不含真实凭证。

```sh
BASE=http://127.0.0.1:3200/api/v2
curl -sS "$BASE/bootstrap" \
  -H "X-App-Id: $APP_ID" -H "X-App-Key: $APP_KEY"

curl -sS "$BASE/users/me" \
  -H "X-App-Id: $APP_ID" -H "X-App-Key: $APP_KEY" \
  -H "Authorization: Bearer $ACCESS_TOKEN"
```

先检查 `data.publicId`、`revision`、`features` 和 `rules`。启用 profile 后还会返回 `loginMethods`、`registration` 和当前用户信息。客户端依据返回值展示入口。后台菜单的隐藏和排序只影响管理页面。

普通 JSON 成功响应常见字段为 `data` 和 `meta`，个别业务保留 code、message 等兼容字段。失败时优先记录 HTTP 状态、`error.code` 和 `meta.requestId`。媒体内容直接返回字节。完整的方法与路径见 [路由索引](routes.md)。

### 注册、登录与会话

1. 邮箱或手机通过 `POST /auth/register`、`POST /auth/login` 进入。Identity 按应用、provider 和 subject 识别登录身份，关联业务 User。密码经 [auth.ts](../src/auth.ts) 使用随机盐和 scrypt 派生。
2. 手机密码和短信验证码分别由 phoneLogin 规则控制。当前模拟验证码仅限非生产、本机回环监听及回环请求，有效期 300 秒。局域网真机可使用已启用的密码登录。
3. Apple 登录先请求 `POST /auth/apple/nonce`，再提交 `POST /auth/apple`。按公开应用编号读取 `APPLE_CLIENT_IDS`，验证身份令牌并在事务内消费一次性挑战。新用户还须满足应用注册开关和 Apple 首次登录策略。
4. [issue()](../src/accounts.ts) 锁定有效用户，创建 UserSession 和 LoginLog。访问令牌有效 1,800 秒，登录会话上限 30 天。数据库保存令牌摘要。刷新时以旧 refreshToken 摘要做条件更新，同时轮换两个令牌，原会话到期时间保持不变。客户端应合并并发刷新请求，原子替换令牌对。
5. `POST /auth/logout` 撤销当前会话并通知实时模块。删除登录日志只清理历史记录。注册引导经 `/onboarding/config`、`/onboarding/me`、`/onboarding/draft`、`/onboarding/complete` 读写，草稿按 revision 控制并发。字段约束见 [账号接口说明](accounts-api.md)。

## 后台请求链路

### 会话、成员与应用切换

后台使用作用于 `/admin` 的 HttpOnly、SameSite=Strict Cookie，生产环境加 Secure。登录表单校验 loginNonce，登录后 sid 摘要对应 AdminSession，初始会话期限为 8 小时。后台写请求检查来源、表单类型和 CSRF 字段。

| 角色 | 主要边界 |
| --- | --- |
| 平台管理员 PLATFORM | 跨应用管理、成员授权及应用永久删除等平台操作 |
| 应用管理员 owner | 管理授权应用的配置、导航、数据、审计及敏感维护 |
| 运营 operator | 在授权模块内执行页面允许的操作，敏感写入另查 manager 权限 |
| 只读 viewer | 浏览获授权页面，受字段脱敏和媒体访问限制 |

[context() 和 authorize()](../src/console.ts) 结合角色、应用启用功能和成员模块范围生成可访问集合。成员管理页仅平台管理员可用。直接输入管理地址也会重新校验权限。

### 一次后台保存如何生效

以更改用户关系模式为例，浏览器提交 `POST /admin/modules/social`，携带 [fields.ejs](../src/views/fields.ejs) 中的公共字段及 value。

1. 会话的 version 防止旧标签页在切换应用后误写。后台还检查当前 appId。表单中的 revision 是应用配置版本，和会话版本用途不同。
2. 写事务锁定 App 行，重新确认管理员会话仍有效、角色未变化，并重新读取成员授权。配置版本冲突返回 409，刷新并复核后再提交。
3. 发布校验功能目录和规则选项，更新 App、AppFeature、AppConfigRevision，写 AuditLog。成员授权另有 memberVersion。普通业务数据维护通常不增加应用配置版本。
4. 新请求通过 bootstrap 读到新规则。已打开的客户端需要重新获取配置才能更新页面，服务端权限校验对新请求生效。

### 表格和动态导航

- [console.ts](../src/console.ts) 分发页面，[management.ts](../src/management.ts) 和 [business/management.ts](../src/business/management.ts) 组织数据，EJS 输出 HTML，[console.js](../src/public/console.js) 处理弹窗、用户选择器及媒体预览。
- [Grid](../src/grid.ts) 统一解析 q、status、page、pageSize 等参数，默认每页 20 条，可选 10、20、50、100。数据库列表用同一过滤条件统计和取页，先筛选再分页。子表通过 table、subQ、subStatus、subPage、subSize 保留独立状态。服务端选人接口为 `GET /admin/user-options`。
- 登录管理合并 phoneLogin 和 appleLogin，业务收费合并 groupFee 和 listFee。站内通知入口随实时模块的后台可见权限生成。以上组合入口保留各自底层功能标识。
- 主表新增见 [admin-create.ts](../src/admin-create.ts)，明细见 [admin-related.ts](../src/admin-related.ts)，敏感资料见 [admin-profile.ts](../src/admin-profile.ts)，删除见 [admin-delete.ts](../src/admin-delete.ts)。增加表单字段时同步核对服务端白名单、候选项和提交时的业务校验。

## 数据与模块定位

[Prisma 模型](../prisma/schema.prisma) 定义 87 个模型，[功能目录](../src/catalog.ts) 定义 24 个功能键。下表列出主要数据归属。目录中存在映射表名和字段名，写原生 SQL 前应核对 `@@map` 和 `@map`。

| 业务 | 主要模型 | 实现入口 |
| --- | --- | --- |
| 应用与授权 | App、AppKey、AppFeature、AppSetting、Membership、AuditLog | [平台](../src/platform.ts)、[控制台](../src/console.ts) |
| 账号与引导 | User、Identity、Challenge、UserSession、SignupConfig、SignupProfile | [账号服务](../src/accounts.ts) |
| 协议、举报与反馈 | LegalDocument、Acceptance、Ticket | [客户端基础路由](../src/client.ts) |
| 用户关系 | UserFollow、UserBlock、ConnectionRequest、UserInteraction | [社交路由](../src/business/routes/social.ts)、[后台关系](../src/admin-social.ts) |
| 私信与群聊 | Conversation、ConversationMember、ConversationState、DirectMessage、ChatGroup、ChatGroupMember、ChatGroupMessage | [私信](../src/business/services/direct-messages.ts)、[群聊](../src/business/routes/groups.ts) |
| 语聊与视频 | Room、RoomMember、RoomReservation、RoomMessage、VideoCall、VideoPresence | [房间](../src/business/routes/rooms.ts)、[通话](../src/business/routes/video-calls.ts) |
| 漂流瓶 | DriftBottle、DriftBottleReply、DriftBottleUsage、DriftBottleCatch | [漂流瓶服务](../src/business/services/bottles.ts) |
| 动态、活动、视频 | DiscoverItem、Content、Comment、ContentMedia、ContentUnlock | [发现](../src/business/routes/discover.ts)、[内容](../src/business/routes/contents.ts) |
| 地点、笔记与清单 | DiscoverItem、UserPlace、PlaceNote、PlaceList、PlaceListItem、PlaceListMember | [地点入口](../src/business/routes/places.ts)、[地点后台](../src/admin-places.ts) |
| 游戏与排行 | Leaderboard、PoolMatch、User.gameScores、房间对局状态 | [排行](../src/business/routes/games.ts)、[台球](../src/business/services/pool-master.ts)、[扫雷](../src/business/services/mine-party.ts) |
| 记录与预算 | ResourceSchema、UserRecord、Budget、Expense | [记录](../src/business/routes/records.ts)、[预算](../src/business/routes/budgets.ts) |
| 金币与充值 | Wallet、WalletTransaction、PaymentAttempt、PurchaseTransaction、StoreProduct | [钱包](../src/business/routes/wallet.ts)、[验单](../src/business/services/apple-iap.ts) |
| 商城与收费 | CatalogProduct、ShopOrder、InventoryItem、UserEquipment、BusinessFee、BusinessUsage | [商城](../src/business/services/shop.ts)、[收费](../src/business/services/business-fees.ts) |
| 通知与推送 | Notification、PushConfig、PushDevice、PushPreference、PushJob | [站内通知](../src/admin-inbox.ts)、[推送任务](../src/business/services/push-worker.ts) |
| 文件 | Media、MediaBlob、MediaCleanup | [鉴权与引用](../src/media.ts)、[OSS](../src/oss.ts) |

### 写事务、并发与重试

应用配置读取使用可重复读，后台业务表单和 [socialTransaction](../src/business/services/social-common.ts) 则使用读已提交。社交事务等待连接上限为 5 秒，单次事务上限为 15 秒。遇到 Prisma P2034 或封装为 P2010 的 MySQL 1213、1205 时，最多追加两次尝试。这套重试只覆盖调用该函数的路径。

例如 A 和 B 同时互关时，按用户编号排序后依次加锁，使两次写入按一致顺序完成。后执行的一方可以看到先提交的关注并完成待处理申请。开发时不要把不可重复的外部调用直接放进可重试回调。请求追踪号用于查日志，业务防重还要使用对应模块的 requestId、externalId 或交易号。

## 关系与通信

### 好友如何形成

A 关注 B 时只新增一条 `UserFollow(A,B)`，它同时属于 A 的关注列表和 B 的粉丝列表。存在反向记录 `UserFollow(B,A)` 时构成好友。好友申请记录保留处理历史，删除已同意的申请不会解除好友关系。

| rules.social | 客户端可用操作 | 取消关注的影响 |
| --- | --- | --- |
| request | 发送申请，对方同意后创建双向关注 | 解除双向关注 |
| follow | 直接关注，互关后成为好友，不允许发起或同意申请 | 只移除当前方向 |
| hybrid | 可直接关注，也可发申请，互关时完成待处理申请 | 只移除当前方向 |

旧配置 open 兼容为 hybrid。切换模式保留已存在的关注。管理员在「用户关系」中可主动维护关注、粉丝、好友、申请和黑名单。后台的“取消关注”和“移除粉丝”只移除一个方向，“解除好友”删除两个方向。拉黑会撤销待处理申请、清理双方关注和冲突的房间成员关系，并结束两人之间未结束的通话。解除拉黑不会恢复此前的关系。

[权限公共逻辑](../src/business/services/social-common.ts) 要求双方属于同一应用、账号有效、互关且不存在拉黑。普通私信和视频通话均使用这条规则。旧 direct、calls 的 all 配置会按 friends 处理。候选人下拉框只是输入辅助，写入时仍须校验。

### 追踪一条私信

以下接口均省略 `/api/v2`。假设 Alice 和 Bob 已是好友。

1. Alice 调用 `POST /conversations`，提交 Bob 的 userId。[rooms.ts](../src/business/routes/rooms.ts) 处理会话创建，优先复用双方已有会话。新增路径按固定顺序锁定用户，复查互关，再按双方排序后的标识构造会话键。
2. 调用 `POST /conversations/:id/messages`。客户端应为一条逻辑消息生成稳定的 externalId。网络超时重发时保留该值和原始内容。
3. [sendDirectMessage()](../src/business/services/direct-messages.ts) 核对会话成员、对端、拉黑和好友关系，再处理消息。相同应用内重复使用 externalId 时校验会话和发送方。显式传 type 才会核对内容摘要，省略时可能直接返回原消息。内容冲突可能返回 `MESSAGE_REQUEST_REUSED`。
4. 消息写入 DirectMessage 并推进会话最近消息时间。服务按会话锁维护可排序的消息时间，避免清空会话和新消息发生在同一毫秒时误隐藏新消息。
5. 事务提交后向相关用户发布变更。Bob 收到事件后通过 `GET /conversations/:id/messages` 获取内容，再调用已读接口。ConversationState 维护个人隐藏、清空等状态。
6. 任一方取消互关后，历史记录按会话可见规则保留。新发消息、私信礼物和私信分享重新检查权限。后台新增私信也只允许选择当前会话双方。漂流瓶专用回复另走 [bottles.ts](../src/business/services/bottles.ts) 的参与者和轮次校验。

### 群聊、语聊房和视频通话

| 场景 | 状态和并发处理 | 调试重点 |
| --- | --- | --- |
| 普通群聊 | 成员记录保存加入时的 joinedSeq，消息有群内 seq。按群、发送者和 externalId 防重，并检查内容摘要 | 查询成员资格、加入边界和已读进度。管理端可增删成员并维护群消息 |
| 语聊房 | 房主、成员、预约和消息分别管理。预约与实际入房是不同状态，离房记录有 leftAt | 后台发送者须有当前房间资格，新增成员和预约候选项排除已加入或已预约用户 |
| 视频通话 | VideoPresence 记录设备会话在线情况，VideoCall 保存呼叫双方、会话和通话状态。创建时对双方按序加锁，状态变更锁定通话行 | 依次查功能开关、双方互关、视频策略、在线心跳、呼叫和接听会话 |

视频通话由 [video-calls.ts](../src/business/routes/video-calls.ts) 处理信令和签发 RTC 凭证。需要 `AGORA_VIDEO_APP_ID` 和 `AGORA_VIDEO_CERTIFICATE`，再按 [video-settings.ts](../src/business/services/video-settings.ts) 中的 video_calls 策略检查用户范围。客户端应维护 `POST /calls/heartbeat`，发起通话使用 calleeId 和 UUID 格式的 requestId。在线判断使用 12 秒窗口，响铃期限 60 秒，接通后断连判断使用 20 秒窗口，状态在服务检查通话时更新。RTC 凭证有效期 300 秒。结束服务端通话会阻止后续签发，已发凭证仍有剩余有效期。

声网项目凭证只放在服务端环境变量中。每个应用独立使用 AppSetting 的 video_calls 记录授权，未配置、格式无效或 mode 为 off 时关闭。mode 为 selected 时 userIds 必须包含双方在该应用的用户 ID，mode 为 all 时仍需满足互关和在线条件。原先仅开启 calls 模块的应用如需通话，应显式设置策略。策略不影响普通私信。接听后双方各自请求 POST /api/v2/calls/:id/token，续期使用相同接口。

## 实时消息、站内通知和推送

这三条链路分别解决在线同步、可回查的消息记录和离线设备投递。收到 WebSocket 事件不能证明 APNs 已送达，通知已读也不能代替原业务的处理结果。

### 在线同步

1. 登录后请求 `POST /realtime/ticket`，提交稳定的 deviceId。返回 ticket、expiresIn、path 和 channels。票据有效期为 30 秒，用一次即失效。同一会话和设备重复申请会替换旧票据。
2. 按返回的 path 建立 WebSocket，子协议传 `rt.<ticket>`。服务在升级时重新核对会话与应用功能。当前通道包括 direct、groups、friends、places 和 notifications，实际集合随应用功能变化。
3. 事件包含 eventId、type、timestamp 和 data。客户端确认示例为 `{"type":"ack","eventId":"收到的事件编号","foreground":true}`。foreground 只在实际前台时传 true。业务消息通过 HTTP 发送。
4. 连接断开后重新取票，再拉取业务列表和 `GET /realtime/unread`。发送缓冲过大或积压 128 条未确认事件可能触发 1013 关闭。票据、在线连接和进程内订阅都在内存中，重启后需要重连。扩展至多个实例前需要解决票据归属和跨实例事件分发。

[realtime-events.ts](../src/business/services/realtime-events.ts) 的 stage 暂存事务事件。使用 socialTransaction 的路径会在提交前处理待持久化推送，提交成功后再 flush。回滚的业务变更不会从该事务向在线用户发布。

### 站内通知

- 后台 `/admin/manage/inbox` 提供通知记录和阅读统计，管理员还可管理模板、开关及发送通知。选定用户一次最多 1,000 人，全员发送需明确确认，提交时复核有效人数。每批按 500 条写入 Notification。batchId 同时用作审计记录主键，防止同一表单重复投递。
- 客户端 `GET /notifications` 按当前应用和接收人分页，排除 dismissedAt 有值的记录。开启签到时，该请求还可能生成当天的签到提醒。通知列表入口归属 profile，在线更新另受 realtime 控制。
- `POST /notifications/batch` 支持 read 和 delete，一次 1 至 200 个去重后的通知编号。前者写 readAt，后者写 dismissedAt。用户从列表移除提醒后，后台统计、邀请原始记录及签到防重依据仍保留。相关实现见 [misc.ts](../src/business/routes/misc.ts) 和 [数据库迁移](../prisma/migrations/202612180001_notification_dismissal/migration.sql)。

### 设备推送

[push.ts](../src/business/routes/push.ts) 提供设备注册、注销、偏好和未读数量接口。PushJob 持久化待投递任务。环境变量 `PUSH_TRANSPORT` 支持 mock 或 apns，其他情况默认关闭。启用时还需核对应用 PushConfig、设备环境和偏好。加密配置使用 `PUSH_ENCRYPTION_KEY`，Base64 解码后应为 32 字节。服务监听后每 1.5 秒检查任务，测试环境不自动启动投递循环。

## 内容、地点与清单

动态、活动和地点复用 DiscoverItem，通过 kind 区分。地点使用 geo_place。地点笔记的正文和媒体依附于 kind 为 geo_note 的 Content，PlaceNote 保存地点、清单、到访状态及评分等关联。扩展公共内容查询时必须保留应用和内容类型过滤，防止笔记混入普通内容列表。

| 数据 | 所表达的关系 | 维护位置 |
| --- | --- | --- |
| UserPlace | 某用户和某地点的收藏、到访等个人状态 | 地点用户 |
| PlaceList、PlaceListItem | 清单归属、可见范围和地点组织 | 地点清单 |
| PlaceListMember | 清单邀请和协作关系 | 清单详情 |
| Content、PlaceNote | 用户撰写的地点笔记及结构化信息 | 地点笔记 |

清单与笔记可见性还要结合分享策略、参与资格、拉黑和发布状态。定位“列表能看到但图片打不开”时，应同时查看 [笔记查询](../src/business/routes/place-notes.ts) 和 [媒体读取](../src/media.ts)。

**地点重置**先请求 `GET /places/reset/preview` 查看影响范围，随后在 5 分钟内用 `POST /places/reset` 提交 confirm 为 true 和预览 token。服务端锁定相关用户、配置、收费规则及清单，重新计算计划。若数据或有效期发生变化，返回 409 RESET_CHANGED，必须重新预览。处理细节见 [place-actions.ts](../src/business/routes/place-actions.ts)。

## 游戏、记录与预算

- **台球**　创建对局按应用和 requestId 查找已有 PoolMatch。结算校验获胜者必须是本局参与者。首次结算更新获胜者的游戏分数并记录 settledAt，当前每局增加 100 分。已结算对局重复提交同一结果不会再次加分，更换获胜者会被拒绝。
- **扫雷**　对局状态保存在 Room.settings 的 _mineParty 字段。更新前按应用和房间锁定记录，[对局引擎](../src/business/services/mine-party-engine.ts) 负责恢复和推进状态，[积分服务](../src/business/services/mine-party-points.ts) 处理积分。通用房间响应应剔除私有对局状态。
- **自定义记录**　客户端创建或更新记录时，按应用、record 资源组、recordType 和 schemaVersion 查找启用的 ResourceSchema。[校验器](../src/business/services/schema-validator.ts) 用 Ajv 校验 payload。没有匹配定义时跳过这一步，校验失败返回 ATTRIBUTE_SCHEMA_INVALID。新增记录类型时应同步检查目标应用是否已经配置对应版本。
- **预算**　PUT /budgets 按应用、用户和名称新增或更新，默认名 Default，创建时默认币种 USD。查账时按币种核对支出，避免把不同币种或 COIN 钱包流水混入同一预算。

## 收费与钱包

### 一次建群扣费如何防止重复

1. `GET /business-fees/create_group` 计算当前用户的报价，检查 actualPrice、余额和 canAfford。创建地点清单对应 create_place_list。业务收费后台统一管理两种类型，各应用分别配置。
2. 提交建群请求时带稳定的 requestId 和已确认的 expectedPrice。[groups.ts](../src/business/routes/groups.ts) 在业务事务中调用 [applyFee()](../src/business/services/business-fees.ts)。创建清单在 [place-lists.ts](../src/business/routes/place-lists.ts) 调用同一服务。
3. 成功键由应用、用户、业务类型和 requestId 生成。已成功且请求摘要一致时复用 resultId。复用请求编号提交不同内容返回 409 REQUEST_REUSED。
4. 服务端重算价格。quota 模式可按北京时间的自然日、自然月或永久周期计算免费次数。价格变化返回 409 PRICE_CHANGED 并要求重新确认。余额不足返回 400 INSUFFICIENT_BALANCE。失败记录不占用成功键。
5. 实扣时按应用、用户、COIN 和余额下限做条件更新，写 WalletTransaction 和 BusinessUsage，与业务记录在同一事务中提交。排查重复扣款时应关联 requestId、resultId、transactionId 和余额流水，不能只看请求次数。

### 充值与资产

- StoreProduct 管理充值商品，CatalogProduct 管理商城商品。充值结果、商城订单、用户持有物及装备分别由 PurchaseTransaction、ShopOrder、InventoryItem 和 UserEquipment 表达。
- `POST /wallet/apple/purchases` 接收 transactionId、productId 和 signedTransaction 或 receiptData。服务读取应用的 apple_iap 配置，优先验证签名交易（当前仅沙盒）。使用收据时先请求生产验单地址，遇到 21007 且允许沙盒时再请求沙盒。校验应用包名、商品、交易、数量和 appAccountToken 与当前用户的归属，随后执行入账。外部校验暂不可用时保留原交易信息补单。
- 后台修改余额需提交原余额、目标余额和原因。通过 [admin-profile.ts](../src/admin-profile.ts) 写入差额流水，原值变化时拒绝覆盖。排查金额问题时同步核对 Wallet.balance 和 WalletTransaction，不直接改数据库余额。

## 文件存储与删除语义

### 上传、读取和回收

客户端 multipart 的 file 字段和后台上传最终都调用 [upload()](../src/media.ts)。先按文件头验证格式、大小及应用上传策略，再按应用与 SHA-256 去重。单文件最大 8 MiB。图片支持 JPEG、PNG、WebP，开启音视频后支持代码识别的 MP4、M4A、WAV。

```text
业务表 → Media（媒体编号、所属用户、可见范围、类型）
           └─ appId + hash → MediaBlob（objectKey 或历史 data）
                                  └─ OSS 私有对象
```

- [storeObject()](../src/oss.ts) 先锁定应用内的内容记录。相同内容可有多条 Media 引用。新对象按 `admin-v2/{dev或prod}/{公开应用编号}/{内部应用编号}/{类型}/{随机文件名}` 存放。测试用本地测试目录。
- 数据库和云端文件无法共用一个事务。上传前在业务事务外登记一小时后到期的 MediaCleanup，业务事务成功时撤销任务。若事务回滚或进程中断，清理任务仍在。
- 客户端读取 `/api/v2/media/:id/content`，后台读取 `/admin/files/:appId/:id`。先校验应用、身份和可见业务引用，再读取字节。支持单段 Range，合法部分返回 206，越界返回 416。历史记录无 objectKey 时可读取 MediaBlob.data。
- 删除最后一个引用时，在数据库事务内登记回收任务。提交后清理，定时器每分钟扫描一次，失败后约五分钟重试。历史迁移、配置和备份要求见 [OSS 文档](oss.md)。

### 哪些操作会真正删除数据

| 操作 | 实际影响 |
| --- | --- |
| 用户隐藏或清空私信会话 | 维护个人会话状态，另一方仍有自己的可见范围 |
| 用户批量删除通知 | 设置 dismissedAt，保留后台记录 |
| 用户自行注销 | 清理账号和关联数据。存在钱包流水或作为受邀者的邀请关联时，保留脱敏用户主键等必要关系 |
| 管理员永久删除用户 | 经过权限、确认及密码校验后执行 eraseUserData，再调用带 permanent 标记的 deleteUser。与自行注销路径不同 |
| 删除头像引用或内容 | 可解除业务引用，媒体库文件可能继续保留。永久删除媒体时另查剩余引用 |
| 删除应用 | 平台管理员操作，校验应用标识和版本。数据库清理与后续 OSS 回收分开进行 |

## 扩展与回归

**新增一个应用级模块**建议按以下顺序检查。

1. 在 [catalog.ts](../src/catalog.ts) 注册功能键、规则、默认选项和依赖。核对旧应用缺失该配置时的行为。只有数据结构发生变化时才新增 Prisma 迁移，并核对 config.ts 的就绪版本。
2. 在 routes/public.ts 注册路由，更新 business/index.ts 的模块映射和跨模块条件。用内部 appId 约束查询、写入、关联对象和唯一键。涉及多人状态变更时按固定顺序锁定用户。
3. 后台补充页面、查询、表单处理、操作审计和权限。静态模板加入 checkAssets 检查。列表按完整筛选条件统计并分页，写入端独立校验候选资格。
4. 若新增收费行为，登记 feeItems 及功能依赖，补充报价和业务访问校验，在创建业务对象的事务内调用 applyFee。新增收费配置本身不会触发扣款。
5. 覆盖未登录、错误应用凭证、跨应用资源、模块关闭、角色降级、重复提交和并发冲突。提交后更新接口索引和验收说明。

| 验证方式 | 核对范围 |
| --- | --- |
| `npm test` | [测试目录](../tests/) 中的账号、授权、业务、存储与异常路径。会在独立测试库写入测试数据 |
| `npm run build` | 生成 Prisma Client、编译 TypeScript、复制并检查 EJS 和静态资源 |
| `npm run smoke` | 构建运行包，在测试端口依次启动源码和解压包，检查后台登录、会话、静态资源与 bootstrap |
| `npm run package` | [打包脚本](../tools/package.mjs) 输出 .local/admin-v2.tar.gz，排除 .env 和开发源目录 |

以上验证不能代替真实设备音视频、APNs、真实商店交易和生产容量验收。业务场景见 [本地验收](business.md)。

## 故障定位

| 现象 | 优先核对 |
| --- | --- |
| 启动时报存储配置错误 | NODE_ENV 和对应 OSS 配置前缀。initStorage 在监听端口前执行 |
| live 正常，ready 返回 503 | 数据库连接、库名、迁移表及 config.ts 的 migration 常量。检查测试库和开发库是否分别完成迁移 |
| 手机访问不了后台 | HOST 是否绑定可达接口、端口是否监听、手机与电脑网络、系统防火墙。提交 403 时再看 PUBLIC_ORIGIN |
| bootstrap 401 或 403 | 缺少应用头会返回 401。密钥不匹配、被撤销或应用停用会返回 403。再查用户令牌是否过期 |
| 后台有菜单但提交失败 | 检查成员模块、动作级权限、CSRF、会话 version、当前 appId、配置 revision 及记录更新时间 |
| 能查看旧会话但不能发送 | 检查双方是否仍互关、有无拉黑、账号是否有效，以及发送者是否属于该会话 |
| 有通知记录但设备没收到提醒 | 分别检查 Notification、实时通道及会话、PushDevice、PushPreference、PushJob 和投递配置 |
| 上传成功但图片无法加载 | 检查请求头或后台会话、所属应用、可见引用、objectKey 环境前缀和 OSS 读取权限 |
| 重试收费接口出现 409 | 区分请求编号复用与价格变化。前者核对请求内容，后者重新报价并让用户确认 |

排查时保留时间、环境、公开应用编号、路由、状态码和请求编号。不要把 App Key、用户令牌、Cookie、验单收据或 OSS 密钥贴进文档及日志。
