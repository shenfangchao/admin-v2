# Admin V2 · 从空库实现多应用服务端

**技术实现规格与验收手册**　基线 2026-12-18 · 面向独立开发团队

目标是让一个没有原工程的团队交付一套可使用的系统。先让两个独立应用共用一台服务，再让同一批账号走通登录、互关、会话、群聊和扣费。每完成一步，都能在 HTTP 响应、数据库和后台找到相互印证的结果。

本文把**现有行为**作为兼容目标。标有**重建建议**的部分是对实现方式的建议，允许使用不同语言、ORM 或框架。接口样本来自一次性测试环境，样本中的 ID 不能在新环境复用。

## 如何使用这份手册

解压后先打开 Admin-V2-实现手册.html，可离线检索目录中的表名、章节和接口。建库与验收文件都在 build-guide 目录。阅读单独的 HTML 时，交付清单中的 SQL、模型、脚本与覆盖清单链接可直接下载，完整迁移目录随 ZIP 提供。

建议先阅读第一个平台章节并实现 bootstrap 和注册，随后打开 acceptance.mjs，对照每条请求逐步实现剩余处理器。遇到数据结构问题查字段字典，遇到响应差异查样本。最后在隔离库运行验收章节中的普通和并发命令。

## 交付清单

| 开发任务 | 直接使用的材料 | 完成标准 |
|---|---|---|
| 建立数据层 | [建表 SQL](build-guide/schema.sql) · [Prisma 模型](build-guide/schema.prisma) · [字段字典](build-guide/dictionary.md) | 空库生成 87 张业务表，796 个物理列、342 个索引和 188 条外键 |
| 确定系统边界 | [功能键与规则](build-guide/features.md) · [HTTP 路由](routes.md) | 两个应用可独立切换规则，跨应用凭证和资源访问失败 |
| 实现第一条纵向流程 | [基础平台与后台](build-guide/platform.md) · [测试初始化脚本](build-guide/seed.mjs) | 能从浏览器管理应用，客户端得到正确配置并注册及轮换令牌 |
| 实现社交通信 | [关系、消息与实时通信](build-guide/communication.md) | 单向不能发信、互关可发、重试不重复、离群不可读 |
| 实现扩展模块 | [媒体、内容、地点与互动](build-guide/resources.md) | 上传、引用、阅读、协作、撤权、回收形成闭环 |
| 实现资金相关写入 | [计费、钱包、商城与验单](build-guide/commerce.md) | 并发请求不重复扣款或发币，失败有记录可核对 |
| 联调及交付 | [验收与故障演练](build-guide/verification.md) · [可执行验收](build-guide/acceptance.mjs) | 默认 30 次 HTTP 请求，并发模式 33 次。另做故障演练 |
| 比对接口 | [实测往返样本](build-guide/examples.md) · [方法与状态覆盖清单](build-guide/coverage.json) | 299 个 HTTP 方法与路径组合均有索引，105 个组合有实测样本，共 143 组状态示例 |

**覆盖范围**　包含完整业务表结构和迁移、关键算法、接口样本、测试数据生成器及黑盒验收程序。未给出所有 271 个客户端接口的每个可选字段，也没有提供第三方密钥、客户端项目或完整服务端源码。若需要与已有客户端逐字段兼容，优先核对清单中 exampleStatuses 为空的接口，并补录对应客户端请求。WebSocket 升级另按通信章节实现。

## 1. 第一周先交付哪条链路

从下面的单机进程开始。使用 Node.js 时可选择 Node 24、TypeScript、Fastify、Prisma、MySQL、EJS 和 ws。其他技术栈需保留事务、条件更新、日期精度和协议语义。

```text
进程启动
 ├─ 读取配置 → 确认环境、数据库名、域名、存储前缀
 ├─ 加载模型、模板、静态文件与功能目录
 ├─ HTTP Server
 │   ├─ /health/live、/health/ready
 │   ├─ /admin/* → 管理员 Cookie → 应用授权 → HTML / 表单
 │   ├─ /api/v2/* → App Key → 用户令牌 → 模块及业务权限 → JSON / 字节
 │   └─ Upgrade /api/v2/realtime → 一次性票据 → 在线连接表
 └─ 后台任务 → 推送租约消费、媒体孤立对象回收
```

第一步只实现上述进程的就绪检查和 bootstrap。随后实现注册、刷新、个人信息，再实现关系和消息。两个人同时开发时，先共同约定 RequestContext 和错误格式。前端使用同一个端口的后台页面，移动端单独运行。无需把任何具体应用的 H5 目录放入服务端。

### 1.1 空项目的最小模块划分

以下名称是重建建议。每一行记录该模块必须向下一层提供的能力。

| 模块 | 接口与职责 | 不能遗漏的边界 |
|---|---|---|
| config | loadEnv() → 环境、数据库、监听地址、后台来源、服务开关 | 启动时拒绝测试配置指向生产库 |
| persistence | transaction(work)、lockUsers(ids)、now()、UUID 生成 | 同一事务内所有仓储必须用传入连接 |
| tenant | resolveApp(publicId,key) → appId、revision、features、rules | 未验明应用时不可查询用户业务 |
| identity | authenticate(appId,access)、issue、rotate、revoke | 返回 userId 和 sessionId，后台会话走另一套中间件 |
| console | loadContext、authorize、parseGrid、publish、audit | 既检查模块范围，也检查动作权限 |
| domain | createGroup(ctx,input)、sendMessage(ctx,input) 等 | 输入只描述业务意图，金额、发送人和所有权从服务端确认 |
| storage | putPrivate、readRange、release、retryCleanup | 客户端只持有媒体 ID 和代理地址 |
| delivery | stage、persist、publish、ack、resync | 回滚不通知，漏掉事件可通过 HTTP 补查 |
| adapters | Apple 登录、购买校验、APNs、Agora | 在测试环境替换为可控实现，业务代码不可接收客户端自报的验证结果 |

### 1.2 同进程启动与配置

| 配置 | 行为 |
|---|---|
| NODE_ENV | development、test、production，缺省 development。先确定运行环境，再载入对应文件 |
| DATABASE_URL | MySQL，开发、测试、生产库依次为 admin_v2_dev、admin_v2_test、admin_v2_prod。账号与库同名，本机和测试仅连 127.0.0.1 |
| HOST / PORT / PUBLIC_ORIGIN | 缺省 127.0.0.1 和 3200。后台按实际来源校验，生产要求 HTTPS |
| DEV_CLIENT_ORIGINS | 非生产客户端 API 跨域来源，逗号分隔，精确匹配。预检允许 Content-Type、Authorization、X-App-Id、X-App-Key、Range |
| DEV_OSS_ 或 OSS_ | 各自拼接 ENDPOINT、BUCKET、ACCESS_KEY_ID、ACCESS_KEY_SECRET。测试使用临时文件目录 |
| APPLE_CLIENT_IDS | JSON 对象，用公开应用编号映射到允许的 Apple 客户端 ID 数组 |
| AGORA_VIDEO_APP_ID / AGORA_VIDEO_CERTIFICATE | RTC 凭证，仅保存在服务端 |
| PUSH_TRANSPORT / PUSH_ENCRYPTION_KEY | off、mock 或 apns。启用加密能力时密钥为 Base64 编码的 32 字节 |

应用启动需检查资源、初始化数据库客户端及存储、完成路由和任务注册，最后监听一次。SIGTERM 和 SIGINT 按停止接入、关闭 WebSocket、停止定时器、等待正在执行的工作、释放连接池的顺序处理。数据库迁移单独运行。启动不应自动建账号、发测试通知或补跑种子数据。

```sh
# 下列命令是重建项目应提供的启动约定，需先实现服务。
npm run dev
# 局域网调试时将示例 IP 换成开发机当前地址。
HOST=0.0.0.0 PORT=3200 PUBLIC_ORIGIN=http://192.168.1.20:3200 npm run dev
```

GET /health/live 返回 200 和 {"status":"ok"}。GET /health/ready 校验静态资源、数据库连接、库名与迁移版本，成功返回 200 和 {"status":"ready"}，失败返回 503。不要让支付或推送供应商短暂不可用导致整个服务重启。

## 2. 建库与初始化

### 2.1 两种方式任选一种

**方式 A，直接导入 SQL。** 下例假设 mysql 客户端已配置指向一次性实例的账号。使用全新的空库，先确认当前连接目标。指定 UTF-8，保持表名大小写，时间精度使用迁移定义。SQL 包含建表、后续变更和约束，不能在已有业务表上重复执行。

```sh
cd build-guide
mysql -e 'CREATE DATABASE admin_v2_test CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci'
mysql admin_v2_test < schema.sql
mysql admin_v2_test -e 'SHOW TABLES'
```

**方式 B，使用 Prisma。** 将 schema.prisma 和同级 migrations 放在同一个 prisma 目录。使用 Prisma 6.19 系列时，提供指向空库的 DATABASE_URL，执行以下命令。数据库账号须具备初始化目标库所需的建表权限。

```sh
npx prisma generate --schema prisma/schema.prisma
npx prisma migrate deploy --schema prisma/schema.prisma
```

直接导入 SQL 生成 87 张业务表，Prisma 还会写入 _prisma_migrations。当前就绪探针检查的最后一条迁移为 202612180001_notification_dismissal。直接导入方式自行使用 schema 版本表或结构检查，不能假设 ORM 的迁移历史存在。需要复用现有就绪逻辑时选择方式 B。不要手工伪造迁移记录。

### 2.2 生成一套可用的验收起点

在 build-guide 目录中执行。脚本只使用 Node 内置库，生成一个平台管理员、两个独立应用及随机凭证。运行脚本本身不会访问数据库。SQL 需由你在目标测试库导入一次。

```sh
node seed.mjs local-demo
mysql admin_v2_test < local-demo/seed.sql
```

脚本会拒绝覆盖已有输出目录。local-demo/demo.env 只保存在本机，含 ADMIN_EMAIL、ADMIN_PASSWORD、APP_ID_A、APP_KEY_A、APP_ID_B、APP_KEY_B。初始化的 A 是混合关系，B 是好友验证。两者均开启用户、关系、私信、群聊、媒体、实时、钱包和地点；脚本只创建启用的配置行，正式后台创建应用时则生成完整目录。不要分发生成目录或向正式库导入示例。

**首个可验证交付**　启动你实现的服务，然后使用以下命令验证应用识别。后续完成通信模块后再执行 30 步脚本。

```sh
set -a
. ./local-demo/demo.env
set +a
curl -sS http://127.0.0.1:33990/api/v2/bootstrap \
  -H "X-App-Id: $APP_ID_A" -H "X-App-Key: $APP_KEY_A"
```

应看到 data.publicId 为 APP_ID_A、revision 为 1、rules.social 为 hybrid。仅替换 App ID 为 B，仍用 A 的 Key，必须得到 403。完整换成 B 的凭证应得到 request。一个空数组或 200 加错误文案会掩盖权限缺陷。

### 2.3 数据层实现要点

1. **先决定谁拥有数据。** 多数业务行带 appId；群成员、清单明细等子表可通过父表限定应用。对外部传入的 ID 始终附加当前应用范围。两条各自合法的外键并不自动保证同属一个应用。
2. **分清 ORM 默认和数据库默认。** 标有 uuid() 或 @updatedAt 的字段使用原生 SQL 时要自行补值。DATETIME(3) 保留毫秒，示例以 UTC ISO 字符串传输。大整数要避免在 JS 中丢精度。
3. **金额统一定点计算。** 依字段 DECIMAL 精度处理，接口返回字符串时保持字符串。收费的 actualPrice 和 expectedPrice 按当前报价接口使用数字。禁止从表单金额直接给钱包加币。
4. **唯一约束负责并发最后一道检查。** 例如 Identity 的应用、渠道、主体唯一；UserFollow 的应用、发起人、接收人唯一；好友申请 pendingKey 完成后设 NULL 使历史可重复。详细列名和索引见字段字典。
5. **写事务要短。** 社交写入用 READ COMMITTED，同一对用户按 ID 升序锁定；读应用配置用 REPEATABLE READ。死锁或锁等待超时最多追加两次重试。重复执行回调不可重复发推送或通知第三方扣款。App 行锁用于后台配置与授权写入，不要让每个普通 GET 都排队获取它。

## 3. 怎样判断已完成

| 阶段 | 验收动作 | 必须看见的证据 |
|---|---|---|
| 0 环境 | 从空库完整初始化、重启 | 表数、约束、就绪探针正确，应用密钥不变 |
| 1 身份 | 同邮箱分别在 A 和 B 注册，轮换令牌 | 两个 User，独立 Identity，跨应用访问和旧令牌均失败 |
| 2 后台 | 两个标签页同时发布，运营账号被撤权后重提 | 一次成功一次冲突，撤权后不能写，审计能区分操作人 |
| 3 通信 | 双向关注、私信重试、建群重试、取消关注 | 同一消息只落一次，群 ID 不变，旧会话可读不可发 |
| 4 内容 | 上传相同文件两次，给不同用户试读，移除最后引用 | 逻辑文件与物理对象数量正确，越权不可读，最后才回收 |
| 5 交易 | 竞争最后一次免费名额、余额不足、重复充值回调 | 可解释每一笔成功和失败，余额与流水相符 |
| 6 交付 | 断开数据库、断开 WebSocket、重启任务消费 | 存活与就绪不同，重连可补查，旧租约不能覆盖新结果 |

每一阶段的具体数据、请求与失败分支见交付清单中的专题章节。实现团队应将新增业务的未覆盖分支加入回归集，再评估是否能与已有客户端互换。
