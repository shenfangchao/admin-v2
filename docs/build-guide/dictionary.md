# 数据字典与物理约束

在空白 MySQL 实例按顺序执行六份迁移后，从 information_schema 读取了 87 张业务表、796 个物理列、342 个索引（含主键）和 188 条外键。表名大小写与 SQL 一致。索引括号内为真实列顺序。

∅ 表示数据库未提供非空默认值。UUID、更新时间等可能由 ORM 或应用填写。可空唯一键允许多个 NULL，不能当作无条件防重。列的 JSON 结构、可见性和跨应用归属要按业务层规则另外验证。

直接建库见 [schema.sql](schema.sql)，ORM 类型见 [schema.prisma](schema.prisma)。

## App · 应用根与当前配置版本

物理表 `App`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| publicId | `publicId` | varchar(48) | 否 | `∅` | — |
| name | `name` | varchar(80) | 否 | `∅` | — |
| locale | `locale` | varchar(24) | 否 | `∅` | — |
| active | `active` | tinyint(1) | 否 | `1` | — |
| revision | `revision` | int | 否 | `1` | — |
| createdAt | `createdAt` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| navigation | `navigation` | json | 是 | `∅` | — |

- 唯一 `(publicId)`
- 主键 `(id)`

## AppKey · 应用密钥摘要与撤销

物理表 `AppKey`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | varchar(191) | 否 | `∅` | uuid() |
| appId | `appId` | char(36) | 否 | `∅` | — |
| keyHash | `keyHash` | char(64) | 否 | `∅` | — |
| prefix | `prefix` | varchar(12) | 否 | `∅` | — |
| expiresAt | `expiresAt` | datetime(3) | 是 | `∅` | — |
| revokedAt | `revokedAt` | datetime(3) | 是 | `∅` | — |
| createdAt | `createdAt` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 唯一 `(keyHash)`
- 主键 `(id)`
- 索引 `(appId)`
- 外键 `(appId) → App(id)`，删除 RESTRICT，更新 CASCADE

## AppFeature · 按应用的功能开关与规则

物理表 `AppFeature`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| appId | `appId` | char(36) | 否 | `∅` | — |
| key | `key` | varchar(48) | 否 | `∅` | — |
| enabled | `enabled` | tinyint(1) | 否 | `∅` | — |
| config | `config` | json | 否 | `∅` | — |

- 主键 `(appId,key)`
- 外键 `(appId) → App(id)`，删除 RESTRICT，更新 CASCADE

## AppConfigRevision · 每次发布的配置快照

物理表 `AppConfigRevision`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| appId | `appId` | char(36) | 否 | `∅` | — |
| revision | `revision` | int | 否 | `∅` | — |
| snapshot | `snapshot` | json | 否 | `∅` | — |
| adminId | `adminId` | char(36) | 否 | `∅` | — |
| createdAt | `createdAt` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 主键 `(appId,revision)`
- 外键 `(appId) → App(id)`，删除 RESTRICT，更新 CASCADE

## Admin · 后台登录主体

物理表 `Admin`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| email | `email` | varchar(191) | 否 | `∅` | — |
| passwordHash | `passwordHash` | varchar(191) | 否 | `∅` | — |
| role | `role` | enum('PLATFORM','MEMBER') | 否 | `MEMBER` | — |
| active | `active` | tinyint(1) | 否 | `1` | — |
| createdAt | `createdAt` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 唯一 `(email)`
- 主键 `(id)`

## Membership · 后台角色与模块授权

物理表 `Membership`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| appId | `appId` | char(36) | 否 | `∅` | — |
| adminId | `adminId` | char(36) | 否 | `∅` | — |
| role | `role` | varchar(191) | 否 | `viewer` | — |
| modules | `modules` | json | 是 | `∅` | — |

- 主键 `(adminId,appId)`
- 索引 `(appId)`
- 外键 `(adminId) → Admin(id)`，删除 RESTRICT，更新 CASCADE
- 外键 `(appId) → App(id)`，删除 RESTRICT，更新 CASCADE

## AdminSession · 后台应用选择与会话版本

物理表 `AdminSession`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| hash | `hash` | char(64) | 否 | `∅` | — |
| adminId | `adminId` | char(36) | 否 | `∅` | — |
| appId | `appId` | char(36) | 是 | `∅` | — |
| version | `version` | int | 否 | `1` | — |
| expiresAt | `expiresAt` | datetime(3) | 否 | `∅` | — |
| revokedAt | `revokedAt` | datetime(3) | 是 | `∅` | — |
| createdAt | `createdAt` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 主键 `(hash)`
- 索引 `(adminId)`
- 索引 `(appId)`
- 索引 `(expiresAt)`
- 外键 `(adminId) → Admin(id)`，删除 RESTRICT，更新 CASCADE
- 外键 `(appId) → App(id)`，删除 SET NULL，更新 CASCADE

## AuditLog · 可追踪的后台操作

物理表 `AuditLog`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | varchar(191) | 否 | `∅` | uuid() |
| adminId | `adminId` | char(36) | 否 | `∅` | — |
| appId | `appId` | char(36) | 是 | `∅` | — |
| action | `action` | varchar(191) | 否 | `∅` | — |
| requestId | `requestId` | varchar(191) | 否 | `∅` | — |
| createdAt | `createdAt` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| detail | `detail` | json | 是 | `∅` | — |

- 主键 `(id)`
- 索引 `(appId,createdAt,id)`
- 索引 `(requestId)`

## User · 用户主档、资料与积分

物理表 `User`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `appId` | char(36) | 否 | `∅` | — |
| status | `status` | varchar(191) | 否 | `active` | — |
| displayName | `displayName` | varchar(80) | 否 | `∅` | — |
| bio | `bio` | varchar(500) | 否 | `` | — |
| avatarId | `avatarId` | char(36) | 是 | `∅` | — |
| createdAt | `createdAt` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| updatedAt | `updatedAt` | datetime(3) | 否 | `∅` | 写入时更新时间 |
| attributes | `attributes` | json | 否 | `∅` | — |
| avatarUrl | `avatar_url` | varchar(1000) | 是 | `∅` | — |
| birthDate | `birthDate` | datetime(3) | 是 | `∅` | — |
| deletedAt | `deleted_at` | datetime(3) | 是 | `∅` | — |
| externalId | `externalId` | varchar(191) | 是 | `∅` | — |
| gameScores | `game_scores` | json | 是 | `∅` | — |
| gender | `gender` | varchar(191) | 是 | `∅` | — |
| inviteCode | `inviteCode` | varchar(32) | 是 | `∅` | — |
| locale | `locale` | varchar(191) | 是 | `∅` | — |
| sortOrder | `sortOrder` | int | 是 | `∅` | — |

- 主键 `(id)`
- 唯一 `(appId,externalId)`
- 唯一 `(appId,id)`
- 唯一 `(appId,inviteCode)`
- 索引 `(appId,avatarId)`
- 索引 `(appId,status,createdAt)`
- 外键 `(appId,avatarId) → Media(appId,id)`，删除 RESTRICT，更新 CASCADE
- 外键 `(appId) → App(id)`，删除 RESTRICT，更新 CASCADE

## Identity · 同一用户的多种登录标识

物理表 `Identity`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| appId | `appId` | char(36) | 否 | `∅` | — |
| userId | `userId` | char(36) | 否 | `∅` | — |
| provider | `provider` | varchar(16) | 否 | `∅` | — |
| subject | `subject` | varchar(190) | 否 | `∅` | — |
| passwordHash | `passwordHash` | varchar(191) | 是 | `∅` | — |

- 唯一 `(appId,userId,provider)`
- 主键 `(appId,provider,subject)`
- 外键 `(appId,userId) → User(appId,id)`，删除 CASCADE，更新 CASCADE

## Challenge · 短信验证码和 Apple 挑战

物理表 `Challenge`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| appId | `appId` | char(36) | 否 | `∅` | — |
| subject | `subject` | varchar(191) | 否 | `∅` | — |
| hash | `hash` | varchar(191) | 否 | `∅` | — |
| expiresAt | `expiresAt` | datetime(3) | 否 | `∅` | — |
| attempts | `attempts` | int | 否 | `0` | — |

- 主键 `(appId,subject)`
- 外键 `(appId) → App(id)`，删除 RESTRICT，更新 CASCADE

## UserSession · 客户端令牌轮换与撤销

物理表 `UserSession`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | varchar(191) | 否 | `∅` | uuid() |
| appId | `appId` | char(36) | 否 | `∅` | — |
| userId | `userId` | char(36) | 否 | `∅` | — |
| accessHash | `accessHash` | char(64) | 否 | `∅` | — |
| refreshHash | `refreshHash` | char(64) | 否 | `∅` | — |
| accessUntil | `accessUntil` | datetime(3) | 否 | `∅` | — |
| expiresAt | `expiresAt` | datetime(3) | 否 | `∅` | — |
| revokedAt | `revokedAt` | datetime(3) | 是 | `∅` | — |
| deviceId | `deviceId` | varchar(191) | 是 | `∅` | — |

- 主键 `(id)`
- 唯一 `(accessHash)`
- 唯一 `(refreshHash)`
- 索引 `(appId,userId)`
- 外键 `(appId,userId) → User(appId,id)`，删除 CASCADE，更新 CASCADE

## LoginLog · 登录历史

物理表 `LoginLog`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | varchar(191) | 否 | `∅` | uuid() |
| appId | `appId` | char(36) | 否 | `∅` | — |
| userId | `userId` | char(36) | 否 | `∅` | — |
| provider | `provider` | varchar(191) | 否 | `∅` | — |
| createdAt | `createdAt` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 主键 `(id)`
- 索引 `(appId,createdAt)`
- 索引 `(appId,userId)`
- 外键 `(appId,userId) → User(appId,id)`，删除 CASCADE，更新 CASCADE

## SignupConfig · 应用注册引导规则

物理表 `SignupConfig`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| appId | `appId` | char(36) | 否 | `∅` | — |
| revision | `revision` | int | 否 | `∅` | — |
| registration | `registration` | tinyint(1) | 否 | `∅` | — |
| email | `email` | tinyint(1) | 否 | `∅` | — |
| steps | `steps` | json | 否 | `∅` | — |
| tags | `tags` | json | 否 | `∅` | — |
| minInterests | `minInterests` | int | 否 | `∅` | — |

- 主键 `(appId)`
- 外键 `(appId) → App(id)`，删除 RESTRICT，更新 CASCADE

## SignupProfile · 用户注册草稿与完成状态

物理表 `SignupProfile`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| appId | `appId` | char(36) | 否 | `∅` | — |
| userId | `userId` | char(36) | 否 | `∅` | — |
| revision | `revision` | int | 否 | `∅` | — |
| draft | `draft` | json | 否 | `∅` | — |
| completedAt | `completedAt` | datetime(3) | 是 | `∅` | — |

- 主键 `(appId,userId)`
- 外键 `(appId,userId) → User(appId,id)`，删除 CASCADE，更新 CASCADE

## LegalDocument · 按语言发布的协议版本

物理表 `LegalDocument`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| appId | `appId` | char(36) | 否 | `∅` | — |
| locale | `locale` | varchar(24) | 否 | `∅` | — |
| revision | `revision` | int | 否 | `∅` | — |
| userAgreement | `userAgreement` | longtext | 否 | `∅` | — |
| privacyPolicy | `privacyPolicy` | longtext | 否 | `∅` | — |
| createdAt | `createdAt` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 主键 `(appId,locale,revision)`
- 外键 `(appId) → App(id)`，删除 RESTRICT，更新 CASCADE

## Acceptance · 用户对协议版本的确认

物理表 `Acceptance`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| appId | `appId` | char(36) | 否 | `∅` | — |
| userId | `userId` | char(36) | 否 | `∅` | — |
| locale | `locale` | varchar(24) | 否 | `∅` | — |
| revision | `revision` | int | 否 | `∅` | — |
| createdAt | `createdAt` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 主键 `(appId,userId,locale,revision)`
- 外键 `(appId,userId) → User(appId,id)`，删除 CASCADE，更新 CASCADE

## MediaCleanup · 孤立文件与待删对象的清理任务

物理表 `MediaCleanup`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| objectKey | `objectKey` | varchar(255) | 否 | `∅` | — |
| appId | `appId` | char(36) | 否 | `∅` | — |
| dueAt | `dueAt` | datetime(3) | 否 | `∅` | — |

- 主键 `(objectKey)`
- 索引 `(dueAt)`

## MediaBlob · 同一应用内按摘要去重的文件实体

物理表 `MediaBlob`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| appId | `appId` | char(36) | 否 | `∅` | — |
| hash | `hash` | char(64) | 否 | `∅` | — |
| data | `data` | longblob | 是 | `∅` | — |
| objectKey | `objectKey` | varchar(255) | 是 | `∅` | — |

- 唯一 `(objectKey)`
- 主键 `(appId,hash)`
- 外键 `(appId) → App(id)`，删除 RESTRICT，更新 CASCADE

## Media · 带所有者和权限的逻辑文件

物理表 `Media`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `appId` | char(36) | 否 | `∅` | — |
| ownerId | `ownerId` | char(36) | 是 | `∅` | — |
| shared | `shared` | tinyint(1) | 否 | `0` | — |
| hash | `hash` | char(64) | 否 | `∅` | — |
| mime | `mime` | varchar(191) | 否 | `∅` | — |
| size | `size` | int | 否 | `∅` | — |
| createdAt | `createdAt` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| attributes | `attributes` | json | 否 | `∅` | — |
| category | `category` | varchar(191) | 否 | `image` | — |
| deletedAt | `deletedAt` | datetime(3) | 是 | `∅` | — |
| durationMs | `durationMs` | int | 是 | `∅` | — |
| height | `height` | int | 是 | `∅` | — |
| publicUrl | `publicUrl` | varchar(1000) | 否 | `` | — |
| status | `status` | varchar(191) | 否 | `active` | — |
| width | `width` | int | 是 | `∅` | — |

- 唯一 `(appId,id)`
- 主键 `(id)`
- 索引 `(appId,createdAt)`
- 索引 `(appId,hash)`
- 索引 `(appId,ownerId)`
- 外键 `(appId,hash) → MediaBlob(appId,hash)`，删除 RESTRICT，更新 CASCADE
- 外键 `(appId,ownerId) → User(appId,id)`，删除 RESTRICT，更新 CASCADE

## Ticket · 举报或反馈工单

物理表 `Ticket`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | varchar(191) | 否 | `∅` | uuid() |
| appId | `appId` | char(36) | 否 | `∅` | — |
| kind | `kind` | varchar(191) | 否 | `∅` | — |
| reporterId | `reporterId` | varchar(191) | 是 | `∅` | — |
| targetType | `targetType` | varchar(191) | 是 | `∅` | — |
| targetId | `targetId` | varchar(191) | 是 | `∅` | — |
| reason | `reason` | varchar(191) | 否 | `∅` | — |
| detail | `detail` | text | 否 | `∅` | — |
| contact | `contact` | varchar(191) | 是 | `∅` | — |
| status | `status` | varchar(191) | 否 | `pending` | — |
| result | `result` | varchar(191) | 是 | `∅` | — |
| createdAt | `createdAt` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| updatedAt | `updatedAt` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 主键 `(id)`
- 索引 `(appId,kind,createdAt)`
- 索引 `(appId,reporterId)`
- 外键 `(appId) → App(id)`，删除 RESTRICT，更新 CASCADE

## AppSetting · 按应用保存的扩展业务配置

物理表 `app_settings`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| key | `key` | varchar(128) | 否 | `∅` | — |
| value | `value` | json | 否 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 唯一 `(app_id,key)`
- 主键 `(id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE

## ResourceSchema · 扩展字段 JSON Schema 版本

物理表 `resource_schemas`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| resourceGroup | `resource_group` | varchar(64) | 否 | `∅` | — |
| kind | `kind` | varchar(64) | 否 | `∅` | — |
| version | `version` | int | 否 | `1` | — |
| schema | `schema` | json | 否 | `∅` | — |
| active | `active` | tinyint(1) | 否 | `1` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 主键 `(id)`
- 唯一 `(app_id,resource_group,kind,version)`
- 索引 `(app_id,resource_group,kind,active)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE

## UserFollow · 单向关注边

物理表 `user_follows`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| followerId | `follower_id` | char(36) | 否 | `∅` | — |
| followingId | `following_id` | char(36) | 否 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 主键 `(id)`
- 唯一 `(app_id,follower_id,following_id)`
- 索引 `(app_id,following_id)`
- 索引 `(follower_id)`
- 索引 `(following_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(follower_id) → User(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(following_id) → User(id)`，删除 CASCADE，更新 CASCADE

## UserBlock · 单向拉黑边

物理表 `user_blocks`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| blockerId | `blocker_id` | char(36) | 否 | `∅` | — |
| blockedId | `blocked_id` | char(36) | 否 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 主键 `(id)`
- 唯一 `(app_id,blocker_id,blocked_id)`
- 索引 `(app_id,blocked_id)`
- 索引 `(blocked_id)`
- 索引 `(blocker_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(blocked_id) → User(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(blocker_id) → User(id)`，删除 CASCADE，更新 CASCADE

## Notification · 接收人独立的通知与阅读状态

物理表 `notifications`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| type | `type` | varchar(64) | 否 | `∅` | — |
| title | `title` | varchar(255) | 否 | `∅` | — |
| body | `body` | text | 否 | `∅` | — |
| targetType | `target_type` | varchar(64) | 是 | `∅` | — |
| targetId | `target_id` | varchar(191) | 是 | `∅` | — |
| data | `data` | json | 否 | `∅` | — |
| readAt | `read_at` | datetime(3) | 是 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| dismissedAt | `dismissed_at` | datetime(3) | 是 | `∅` | — |

- 主键 `(id)`
- 索引 `(app_id,user_id,read_at,created_at)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## DiscoverItem · 动态、活动、地点等发现条目

物理表 `discover_items`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| externalId | `external_id` | varchar(191) | 是 | `∅` | — |
| ownerId | `owner_id` | char(36) | 是 | `∅` | — |
| kind | `kind` | varchar(64) | 否 | `∅` | — |
| section | `section` | varchar(64) | 是 | `∅` | — |
| title | `title` | varchar(255) | 否 | `∅` | — |
| subtitle | `subtitle` | varchar(500) | 是 | `∅` | — |
| description | `description` | longtext | 是 | `∅` | — |
| coverUrl | `cover_url` | varchar(1000) | 是 | `∅` | — |
| locationName | `location_name` | varchar(255) | 是 | `∅` | — |
| locationAddress | `location_address` | varchar(500) | 是 | `∅` | — |
| latitude | `latitude` | decimal(10,7) | 是 | `∅` | — |
| longitude | `longitude` | decimal(10,7) | 是 | `∅` | — |
| startAt | `start_at` | datetime(3) | 是 | `∅` | — |
| endAt | `end_at` | datetime(3) | 是 | `∅` | — |
| scheduleLabel | `schedule_label` | varchar(255) | 是 | `∅` | — |
| rating | `rating` | decimal(3,2) | 是 | `∅` | — |
| reviewCount | `review_count` | int | 否 | `0` | — |
| likeCount | `like_count` | int | 否 | `0` | — |
| favoriteCount | `favorite_count` | int | 否 | `0` | — |
| commentCount | `comment_count` | int | 否 | `0` | — |
| isPaid | `is_paid` | tinyint(1) | 否 | `0` | — |
| price | `price` | decimal(18,2) | 是 | `∅` | — |
| currency | `currency` | varchar(8) | 是 | `∅` | — |
| tags | `tags` | json | 否 | `∅` | — |
| sortOrder | `sort_order` | int | 否 | `0` | — |
| status | `status` | varchar(32) | 否 | `published` | — |
| schemaVersion | `schema_version` | int | 否 | `1` | — |
| attributes | `attributes` | json | 否 | `∅` | — |
| publishedAt | `published_at` | datetime(3) | 是 | `∅` | — |
| deletedAt | `deleted_at` | datetime(3) | 是 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 唯一 `(app_id,external_id)`
- 主键 `(id)`
- 索引 `(app_id,kind,section,status,deleted_at)`
- 索引 `(app_id,sort_order)`
- 索引 `(owner_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(owner_id) → User(id)`，删除 SET NULL，更新 CASCADE

## DiscoverMedia · 发现条目的媒体顺序

物理表 `discover_media`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| discoverItemId | `discover_item_id` | char(36) | 否 | `∅` | — |
| mediaId | `media_id` | char(36) | 否 | `∅` | — |
| role | `role` | varchar(32) | 否 | `gallery` | — |
| sortOrder | `sort_order` | int | 否 | `0` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 唯一 `(app_id,discover_item_id,media_id,role)`
- 主键 `(id)`
- 索引 `(app_id,discover_item_id,sort_order)`
- 索引 `(discover_item_id)`
- 索引 `(media_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(discover_item_id) → discover_items(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(media_id) → Media(id)`，删除 CASCADE，更新 CASCADE

## DiscoverFavorite · 发现收藏

物理表 `discover_favorites`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| discoverItemId | `discover_item_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 唯一 `(app_id,discover_item_id,user_id)`
- 主键 `(id)`
- 索引 `(app_id,user_id)`
- 索引 `(discover_item_id)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(discover_item_id) → discover_items(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## DiscoverLike · 发现点赞

物理表 `discover_likes`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| discoverItemId | `discover_item_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 唯一 `(app_id,discover_item_id,user_id)`
- 主键 `(id)`
- 索引 `(app_id,user_id)`
- 索引 `(discover_item_id)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(discover_item_id) → discover_items(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## DiscoverParticipant · 活动参与人

物理表 `discover_participants`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| discoverItemId | `discover_item_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| status | `status` | varchar(32) | 否 | `joined` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 唯一 `(app_id,discover_item_id,user_id)`
- 主键 `(id)`
- 索引 `(app_id,user_id,status)`
- 索引 `(discover_item_id)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(discover_item_id) → discover_items(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## Content · 正文、视频与地点笔记主体

物理表 `contents`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| externalId | `external_id` | varchar(191) | 是 | `∅` | — |
| authorId | `author_id` | char(36) | 否 | `∅` | — |
| kind | `kind` | varchar(64) | 否 | `∅` | — |
| title | `title` | varchar(255) | 是 | `∅` | — |
| summary | `summary` | varchar(1000) | 是 | `∅` | — |
| body | `body` | longtext | 是 | `∅` | — |
| bodyJson | `body_json` | json | 是 | `∅` | — |
| coverUrl | `cover_url` | varchar(1000) | 是 | `∅` | — |
| locationName | `location_name` | varchar(255) | 是 | `∅` | — |
| visibility | `visibility` | varchar(32) | 否 | `public` | — |
| status | `status` | varchar(32) | 否 | `published` | — |
| isPaid | `is_paid` | tinyint(1) | 否 | `0` | — |
| price | `price` | decimal(18,2) | 否 | `0.00` | — |
| currency | `currency` | varchar(8) | 否 | `COIN` | — |
| tags | `tags` | json | 否 | `∅` | — |
| likeCount | `like_count` | int | 否 | `0` | — |
| commentCount | `comment_count` | int | 否 | `0` | — |
| viewCount | `view_count` | int | 否 | `0` | — |
| bookmarkCount | `bookmark_count` | int | 否 | `0` | — |
| voteCount | `vote_count` | int | 否 | `0` | — |
| contentType | `content_type` | varchar(64) | 是 | `∅` | — |
| schemaVersion | `schema_version` | int | 否 | `1` | — |
| attributes | `attributes` | json | 否 | `∅` | — |
| publishedAt | `published_at` | datetime(3) | 是 | `∅` | — |
| deletedAt | `deleted_at` | datetime(3) | 是 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 唯一 `(app_id,external_id)`
- 主键 `(id)`
- 索引 `(app_id,author_id,deleted_at)`
- 索引 `(app_id,kind,status,deleted_at,published_at)`
- 索引 `(author_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(author_id) → User(id)`，删除 CASCADE，更新 CASCADE

## ContentMedia · 内容与媒体关联

物理表 `content_media`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| contentId | `content_id` | char(36) | 否 | `∅` | — |
| mediaId | `media_id` | char(36) | 否 | `∅` | — |
| role | `role` | varchar(32) | 否 | `gallery` | — |
| sortOrder | `sort_order` | int | 否 | `0` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 唯一 `(app_id,content_id,media_id,role)`
- 主键 `(id)`
- 索引 `(app_id,content_id,sort_order)`
- 索引 `(content_id)`
- 索引 `(media_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(content_id) → contents(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(media_id) → Media(id)`，删除 CASCADE，更新 CASCADE

## Comment · 评论和回复树

物理表 `comments`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| externalId | `external_id` | varchar(191) | 是 | `∅` | — |
| contentId | `content_id` | char(36) | 是 | `∅` | — |
| discoverItemId | `discover_item_id` | char(36) | 是 | `∅` | — |
| authorId | `author_id` | char(36) | 否 | `∅` | — |
| parentId | `parent_id` | char(36) | 是 | `∅` | — |
| body | `body` | text | 否 | `∅` | — |
| likeCount | `like_count` | int | 否 | `0` | — |
| attributes | `attributes` | json | 否 | `∅` | — |
| deletedAt | `deleted_at` | datetime(3) | 是 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 唯一 `(app_id,external_id)`
- 主键 `(id)`
- 索引 `(app_id,content_id,deleted_at,created_at)`
- 索引 `(app_id,discover_item_id,deleted_at,created_at)`
- 索引 `(author_id)`
- 索引 `(content_id)`
- 索引 `(discover_item_id)`
- 索引 `(parent_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(author_id) → User(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(content_id) → contents(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(discover_item_id) → discover_items(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(parent_id) → comments(id)`，删除 CASCADE，更新 CASCADE

## ContentReaction · 内容互动

物理表 `content_reactions`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| contentId | `content_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| type | `type` | varchar(32) | 否 | `like` | — |
| attributes | `attributes` | json | 否 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 唯一 `(app_id,content_id,user_id,type)`
- 主键 `(id)`
- 索引 `(app_id,user_id,type)`
- 索引 `(content_id)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(content_id) → contents(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## ContentBookmark · 内容书签

物理表 `content_bookmarks`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| contentId | `content_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 唯一 `(app_id,content_id,user_id)`
- 主键 `(id)`
- 索引 `(app_id,user_id)`
- 索引 `(content_id)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(content_id) → contents(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## ContentUnlock · 用户已解锁内容

物理表 `content_unlocks`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| contentId | `content_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| amount | `amount` | decimal(18,2) | 否 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 唯一 `(app_id,content_id,user_id)`
- 主键 `(id)`
- 索引 `(app_id,user_id)`
- 索引 `(content_id)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(content_id) → contents(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## UserRecord · 用户自定义记录

物理表 `user_records`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| externalId | `external_id` | varchar(191) | 是 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| recordType | `record_type` | varchar(64) | 否 | `∅` | — |
| title | `title` | varchar(255) | 是 | `∅` | — |
| summary | `summary` | text | 是 | `∅` | — |
| visibility | `visibility` | varchar(32) | 否 | `private` | — |
| occurredAt | `occurred_at` | datetime(3) | 是 | `∅` | — |
| schemaVersion | `schema_version` | int | 否 | `1` | — |
| payload | `payload` | json | 否 | `∅` | — |
| deletedAt | `deleted_at` | datetime(3) | 是 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 主键 `(id)`
- 唯一 `(app_id,external_id)`
- 索引 `(app_id,user_id,record_type,deleted_at)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## Budget · 按用户和名称区分的预算

物理表 `budgets`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| name | `name` | varchar(128) | 否 | `Default` | — |
| amount | `amount` | decimal(18,2) | 否 | `∅` | — |
| currency | `currency` | varchar(8) | 否 | `∅` | — |
| startAt | `start_at` | datetime(3) | 是 | `∅` | — |
| endAt | `end_at` | datetime(3) | 是 | `∅` | — |
| attributes | `attributes` | json | 否 | `∅` | — |
| deletedAt | `deleted_at` | datetime(3) | 是 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 唯一 `(app_id,user_id,name)`
- 主键 `(id)`
- 索引 `(app_id,user_id,deleted_at)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## Expense · 独立消费明细

物理表 `expenses`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| budgetId | `budget_id` | char(36) | 是 | `∅` | — |
| category | `category` | varchar(64) | 否 | `∅` | — |
| amount | `amount` | decimal(18,2) | 否 | `∅` | — |
| currency | `currency` | varchar(8) | 否 | `∅` | — |
| convertedAmount | `converted_amount` | decimal(18,2) | 是 | `∅` | — |
| convertedCurrency | `converted_currency` | varchar(8) | 是 | `∅` | — |
| exchangeRate | `exchange_rate` | decimal(18,6) | 是 | `∅` | — |
| locationName | `location_name` | varchar(255) | 是 | `∅` | — |
| note | `note` | text | 是 | `∅` | — |
| receiptMediaId | `receipt_media_id` | char(36) | 是 | `∅` | — |
| occurredAt | `occurred_at` | datetime(3) | 否 | `∅` | — |
| attributes | `attributes` | json | 否 | `∅` | — |
| deletedAt | `deleted_at` | datetime(3) | 是 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 主键 `(id)`
- 索引 `(app_id,user_id,category,occurred_at,deleted_at)`
- 索引 `(budget_id)`
- 索引 `(receipt_media_id)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(budget_id) → budgets(id)`，删除 SET NULL，更新 CASCADE
- 外键 `(receipt_media_id) → Media(id)`，删除 SET NULL，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## Room · 语聊房基本配置及对局状态

物理表 `rooms`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| externalId | `external_id` | varchar(191) | 是 | `∅` | — |
| hostId | `host_id` | char(36) | 否 | `∅` | — |
| activeHostKey | `active_host_key` | char(36) | 是 | `∅` | — |
| discoverItemId | `discover_item_id` | char(36) | 是 | `∅` | — |
| name | `name` | varchar(255) | 否 | `∅` | — |
| topic | `topic` | varchar(128) | 是 | `∅` | — |
| tags | `tags` | json | 是 | `∅` | — |
| description | `description` | text | 是 | `∅` | — |
| coverUrl | `cover_url` | varchar(1000) | 是 | `∅` | — |
| audioMediaId | `audio_media_id` | char(36) | 是 | `∅` | — |
| audioUrl | `audio_url` | varchar(1000) | 是 | `∅` | — |
| isPaid | `is_paid` | tinyint(1) | 否 | `0` | — |
| price | `price` | decimal(18,2) | 否 | `0.00` | — |
| currency | `currency` | varchar(8) | 否 | `COIN` | — |
| scheduledAt | `scheduled_at` | datetime(3) | 是 | `∅` | — |
| sortOrder | `sort_order` | int | 是 | `∅` | — |
| status | `status` | varchar(32) | 否 | `active` | — |
| settings | `settings` | json | 否 | `∅` | — |
| endedAt | `ended_at` | datetime(3) | 是 | `∅` | — |
| deletedAt | `deleted_at` | datetime(3) | 是 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 主键 `(id)`
- 唯一 `(active_host_key)`
- 唯一 `(app_id,external_id)`
- 索引 `(app_id,audio_media_id)`
- 索引 `(app_id,discover_item_id,status,deleted_at)`
- 索引 `(app_id,scheduled_at,status,deleted_at)`
- 索引 `(app_id,sort_order,status,deleted_at)`
- 索引 `(app_id,status,deleted_at)`
- 索引 `(audio_media_id)`
- 索引 `(discover_item_id)`
- 索引 `(host_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(audio_media_id) → Media(id)`，删除 SET NULL，更新 CASCADE
- 外键 `(discover_item_id) → discover_items(id)`，删除 SET NULL，更新 CASCADE
- 外键 `(host_id) → User(id)`，删除 CASCADE，更新 CASCADE

## RoomMember · 房间加入、离开与麦位

物理表 `room_members`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| roomId | `room_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| activeUserKey | `active_user_key` | char(36) | 是 | `∅` | — |
| role | `role` | varchar(32) | 否 | `listener` | — |
| muted | `muted` | tinyint(1) | 否 | `0` | — |
| handRaisedAt | `hand_raised_at` | datetime(3) | 是 | `∅` | — |
| joinedAt | `joined_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| leftAt | `left_at` | datetime(3) | 是 | `∅` | — |

- 主键 `(id)`
- 唯一 `(active_user_key)`
- 唯一 `(app_id,room_id,user_id)`
- 索引 `(app_id,room_id,hand_raised_at,left_at)`
- 索引 `(app_id,user_id,left_at)`
- 索引 `(room_id)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(room_id) → rooms(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## RoomInvitation · 房间邀请

物理表 `room_invitations`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| roomId | `room_id` | char(36) | 否 | `∅` | — |
| inviterId | `inviter_id` | char(36) | 否 | `∅` | — |
| inviteeId | `invitee_id` | char(36) | 否 | `∅` | — |
| status | `status` | varchar(32) | 否 | `pending` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| acceptedAt | `accepted_at` | datetime(3) | 是 | `∅` | — |
| expiresAt | `expires_at` | datetime(3) | 是 | `∅` | — |

- 主键 `(id)`
- 索引 `(app_id,invitee_id,status)`
- 索引 `(app_id,room_id,invitee_id,status)`
- 索引 `(invitee_id)`
- 索引 `(inviter_id)`
- 索引 `(room_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(invitee_id) → User(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(inviter_id) → User(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(room_id) → rooms(id)`，删除 CASCADE，更新 CASCADE

## RoomReservation · 预约与取消

物理表 `room_reservations`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| roomId | `room_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| status | `status` | varchar(32) | 否 | `reserved` | — |
| reservedAt | `reserved_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| cancelledAt | `cancelled_at` | datetime(3) | 是 | `∅` | — |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 主键 `(id)`
- 唯一 `(app_id,room_id,user_id)`
- 索引 `(app_id,room_id,status)`
- 索引 `(app_id,user_id,status,reserved_at)`
- 索引 `(room_id)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(room_id) → rooms(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## RoomAccessPass · 用户房间访问权

物理表 `room_access_passes`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| roomId | `room_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| source | `source` | varchar(32) | 否 | `∅` | — |
| amountPaid | `amount_paid` | decimal(18,2) | 否 | `∅` | — |
| currency | `currency` | varchar(8) | 否 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 主键 `(id)`
- 唯一 `(app_id,room_id,user_id)`
- 索引 `(app_id,user_id,created_at)`
- 索引 `(room_id)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(room_id) → rooms(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## RoomMessage · 房间消息

物理表 `room_messages`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| externalId | `external_id` | varchar(191) | 是 | `∅` | — |
| roomId | `room_id` | char(36) | 否 | `∅` | — |
| senderId | `sender_id` | char(36) | 否 | `∅` | — |
| body | `body` | text | 否 | `∅` | — |
| sentAt | `sent_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| attributes | `attributes` | json | 否 | `∅` | — |
| deletedAt | `deleted_at` | datetime(3) | 是 | `∅` | — |

- 主键 `(id)`
- 唯一 `(app_id,external_id)`
- 索引 `(app_id,room_id,sent_at,deleted_at)`
- 索引 `(room_id)`
- 索引 `(sender_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(room_id) → rooms(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(sender_id) → User(id)`，删除 CASCADE，更新 CASCADE

## Conversation · 普通私信或漂流瓶会话

物理表 `conversations`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| externalId | `external_id` | varchar(191) | 是 | `∅` | — |
| type | `type` | varchar(32) | 否 | `direct` | — |
| title | `title` | varchar(255) | 是 | `∅` | — |
| lastMessageAt | `last_message_at` | datetime(3) | 是 | `∅` | — |
| attributes | `attributes` | json | 否 | `∅` | — |
| deletedAt | `deleted_at` | datetime(3) | 是 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 唯一 `(app_id,external_id)`
- 主键 `(id)`
- 索引 `(app_id,last_message_at,deleted_at)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE

## ConversationMember · 会话成员与已读位置

物理表 `conversation_members`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| conversationId | `conversation_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| lastReadAt | `last_read_at` | datetime(3) | 是 | `∅` | — |
| joinedAt | `joined_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 唯一 `(app_id,conversation_id,user_id)`
- 主键 `(id)`
- 索引 `(app_id,user_id)`
- 索引 `(conversation_id)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(conversation_id) → conversations(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## DirectMessage · 私信内容及业务载荷

物理表 `direct_messages`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| externalId | `external_id` | varchar(191) | 是 | `∅` | — |
| conversationId | `conversation_id` | char(36) | 否 | `∅` | — |
| senderId | `sender_id` | char(36) | 否 | `∅` | — |
| body | `body` | text | 否 | `∅` | — |
| sentAt | `sent_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| attributes | `attributes` | json | 否 | `∅` | — |
| deletedAt | `deleted_at` | datetime(3) | 是 | `∅` | — |

- 唯一 `(app_id,external_id)`
- 主键 `(id)`
- 索引 `(app_id,conversation_id,sent_at,deleted_at)`
- 索引 `(conversation_id)`
- 索引 `(sender_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(conversation_id) → conversations(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(sender_id) → User(id)`，删除 CASCADE，更新 CASCADE

## Wallet · 按应用、用户与货币保存余额

物理表 `wallets`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| currency | `currency` | varchar(8) | 否 | `COIN` | — |
| balance | `balance` | decimal(18,2) | 否 | `0.00` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 主键 `(id)`
- 唯一 `(app_id,user_id,currency)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## WalletTransaction · 金额变化与变更后余额

物理表 `wallet_transactions`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| type | `type` | varchar(32) | 否 | `∅` | — |
| amount | `amount` | decimal(18,2) | 否 | `∅` | — |
| balanceAfter | `balance_after` | decimal(18,2) | 否 | `∅` | — |
| currency | `currency` | varchar(8) | 否 | `∅` | — |
| referenceType | `reference_type` | varchar(64) | 是 | `∅` | — |
| referenceId | `reference_id` | varchar(191) | 是 | `∅` | — |
| note | `note` | varchar(500) | 是 | `∅` | — |
| metadata | `metadata` | json | 否 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 主键 `(id)`
- 索引 `(app_id,reference_type,reference_id)`
- 索引 `(app_id,user_id,created_at)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## DailyRewardClaim · 自然日签到防重

物理表 `daily_reward_claims`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| rewardDate | `reward_date` | date | 否 | `∅` | — |
| rewardAmount | `reward_amount` | decimal(18,2) | 否 | `∅` | — |
| currency | `currency` | varchar(8) | 否 | `∅` | — |
| streak | `streak` | int | 否 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 唯一 `(app_id,user_id,reward_date)`
- 主键 `(id)`
- 索引 `(app_id,user_id,created_at)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## UserReferral · 邀请人与受邀人关系

物理表 `user_referrals`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| inviterId | `inviter_id` | char(36) | 否 | `∅` | — |
| inviteeId | `invitee_id` | char(36) | 否 | `∅` | — |
| inviteCode | `invite_code` | varchar(32) | 否 | `∅` | — |
| status | `status` | varchar(32) | 否 | `rewarded` | — |
| reward | `reward` | decimal(18,2) | 否 | `∅` | — |
| currency | `currency` | varchar(8) | 否 | `∅` | — |
| rewardedAt | `rewarded_at` | datetime(3) | 是 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 主键 `(id)`
- 唯一 `(app_id,invitee_id)`
- 索引 `(app_id,invite_code)`
- 索引 `(app_id,inviter_id,status,created_at)`
- 索引 `(invitee_id)`
- 索引 `(inviter_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(invitee_id) → User(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(inviter_id) → User(id)`，删除 CASCADE，更新 CASCADE

## StoreProduct · 充值商品与发币数量

物理表 `store_products`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| productId | `product_id` | varchar(191) | 否 | `∅` | — |
| name | `name` | varchar(128) | 否 | `∅` | — |
| price | `price` | decimal(18,2) | 否 | `∅` | — |
| priceCurrency | `price_currency` | varchar(8) | 否 | `∅` | — |
| grantAmount | `grant_amount` | decimal(18,2) | 否 | `∅` | — |
| grantCurrency | `grant_currency` | varchar(8) | 否 | `∅` | — |
| sortOrder | `sort_order` | int | 否 | `0` | — |
| active | `active` | tinyint(1) | 否 | `1` | — |
| attributes | `attributes` | json | 否 | `∅` | — |
| deletedAt | `deleted_at` | datetime(3) | 是 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 主键 `(id)`
- 唯一 `(app_id,product_id)`
- 索引 `(app_id,active,sort_order)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE

## PurchaseTransaction · 验单成功后的交易凭证

物理表 `purchase_transactions`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| transactionId | `transaction_id` | varchar(191) | 否 | `∅` | — |
| productId | `product_id` | varchar(191) | 否 | `∅` | — |
| status | `status` | varchar(32) | 否 | `completed` | — |
| receipt | `receipt` | longtext | 是 | `∅` | — |
| amountGranted | `amount_granted` | decimal(18,2) | 否 | `∅` | — |
| metadata | `metadata` | json | 否 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 主键 `(id)`
- 唯一 `(app_id,transaction_id)`
- 索引 `(app_id,user_id,created_at)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## CatalogProduct · 商城商品

物理表 `catalog_products`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| code | `code` | varchar(128) | 否 | `∅` | — |
| type | `type` | varchar(64) | 否 | `∅` | — |
| name | `name` | varchar(128) | 否 | `∅` | — |
| imageUrl | `image_url` | varchar(1000) | 否 | `∅` | — |
| price | `price` | decimal(18,2) | 否 | `∅` | — |
| currency | `currency` | varchar(8) | 否 | `COIN` | — |
| durationSeconds | `duration_seconds` | int | 是 | `∅` | — |
| active | `active` | tinyint(1) | 否 | `1` | — |
| sortOrder | `sort_order` | int | 否 | `0` | — |
| attributes | `attributes` | json | 否 | `∅` | — |
| deletedAt | `deleted_at` | datetime(3) | 是 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 唯一 `(app_id,code)`
- 主键 `(id)`
- 索引 `(app_id,type,active,deleted_at,sort_order)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE

## ShopOrder · 购买流水与订单状态

物理表 `shop_orders`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| productId | `product_id` | char(36) | 否 | `∅` | — |
| requestId | `request_id` | varchar(64) | 否 | `∅` | — |
| productName | `product_name` | varchar(128) | 否 | `∅` | — |
| productType | `product_type` | varchar(64) | 否 | `∅` | — |
| imageUrl | `image_url` | varchar(1000) | 否 | `∅` | — |
| amount | `amount` | decimal(18,2) | 否 | `∅` | — |
| currency | `currency` | varchar(8) | 否 | `∅` | — |
| durationSeconds | `duration_seconds` | int | 是 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 主键 `(id)`
- 唯一 `(app_id,user_id,request_id)`
- 索引 `(app_id,user_id,created_at)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## InventoryItem · 用户持有物

物理表 `inventory_items`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| attributes | `attributes` | json | 是 | `∅` | — |
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| productId | `product_id` | char(36) | 否 | `∅` | — |
| orderId | `order_id` | char(36) | 是 | `∅` | — |
| type | `type` | varchar(64) | 否 | `∅` | — |
| name | `name` | varchar(128) | 否 | `∅` | — |
| imageUrl | `image_url` | varchar(1000) | 否 | `∅` | — |
| acquiredAt | `acquired_at` | datetime(3) | 否 | `∅` | — |
| expiresAt | `expires_at` | datetime(3) | 是 | `∅` | — |

- 唯一 `(app_id,user_id,product_id)`
- 主键 `(id)`
- 索引 `(app_id,user_id,type,expires_at)`
- 索引 `(order_id)`
- 索引 `(product_id)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(order_id) → shop_orders(id)`，删除 SET NULL，更新 CASCADE
- 外键 `(product_id) → catalog_products(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## UserEquipment · 当前装备

物理表 `user_equipment`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| slot | `slot` | varchar(64) | 否 | `∅` | — |
| inventoryItemId | `inventory_item_id` | char(36) | 否 | `∅` | — |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 主键 `(id)`
- 唯一 `(app_id,user_id,slot)`
- 索引 `(inventory_item_id)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(inventory_item_id) → inventory_items(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## Leaderboard · 排行定义与统计口径

物理表 `leaderboards`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| key | `leaderboard_key` | varchar(64) | 否 | `∅` | — |
| name | `name` | varchar(128) | 否 | `∅` | — |
| source | `source` | varchar(16) | 否 | `∅` | — |
| currency | `currency` | varchar(8) | 是 | `∅` | — |
| sortOrder | `sort_order` | int | 否 | `0` | — |
| active | `active` | tinyint(1) | 否 | `1` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 唯一 `(app_id,leaderboard_key)`
- 主键 `(id)`
- 索引 `(app_id,active,sort_order)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE

## PoolMatch · 台球开局和结算

物理表 `pool_matches`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| requestId | `request_id` | char(36) | 否 | `∅` | — |
| roomId | `room_id` | char(36) | 否 | `∅` | — |
| reporterId | `reporter_id` | char(36) | 否 | `∅` | — |
| hostId | `host_id` | char(36) | 否 | `∅` | — |
| challengerId | `challenger_id` | char(36) | 否 | `∅` | — |
| mode | `mode` | varchar(16) | 否 | `∅` | — |
| winnerId | `winner_id` | char(36) | 是 | `∅` | — |
| points | `points` | int | 否 | `0` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| settledAt | `settled_at` | datetime(3) | 是 | `∅` | — |

- 唯一 `(app_id,request_id)`
- 主键 `(id)`
- 索引 `(app_id,room_id,created_at)`
- 索引 `(challenger_id)`
- 索引 `(host_id)`
- 索引 `(reporter_id)`
- 索引 `(room_id)`
- 索引 `(winner_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(challenger_id) → User(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(host_id) → User(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(reporter_id) → User(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(room_id) → rooms(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(winner_id) → User(id)`，删除 SET NULL，更新 CASCADE

## UserInteraction · 喜欢与收藏用户

物理表 `user_interactions`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| ownerId | `owner_id` | char(36) | 否 | `∅` | — |
| targetId | `target_id` | char(36) | 否 | `∅` | — |
| kind | `kind` | varchar(32) | 否 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 主键 `(id)`
- 唯一 `(app_id,owner_id,target_id,kind)`
- 索引 `(app_id,owner_id,kind,created_at)`
- 索引 `(app_id,target_id,kind,created_at)`
- 索引 `(owner_id)`
- 索引 `(target_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(owner_id) → User(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(target_id) → User(id)`，删除 CASCADE，更新 CASCADE

## ConnectionRequest · 好友申请及待处理防重

物理表 `connection_requests`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| senderId | `sender_id` | char(36) | 否 | `∅` | — |
| recipientId | `recipient_id` | char(36) | 否 | `∅` | — |
| status | `status` | varchar(32) | 否 | `pending` | — |
| pendingKey | `pending_key` | varchar(80) | 是 | `∅` | — |
| message | `message` | varchar(500) | 是 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 唯一 `(app_id,pending_key)`
- 主键 `(id)`
- 索引 `(app_id,recipient_id,status,created_at)`
- 索引 `(app_id,sender_id,status,created_at)`
- 索引 `(recipient_id)`
- 索引 `(sender_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(recipient_id) → User(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(sender_id) → User(id)`，删除 CASCADE，更新 CASCADE

## ConversationState · 某个用户的会话隐藏和清空边界

物理表 `conversation_states`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| conversationId | `conversation_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| hiddenAt | `hidden_at` | datetime(3) | 是 | `∅` | — |
| clearedAt | `cleared_at` | datetime(3) | 是 | `∅` | — |
| clearedMessageId | `cleared_message_id` | char(36) | 是 | `∅` | — |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 唯一 `(app_id,conversation_id,user_id)`
- 主键 `(id)`
- 索引 `(app_id,user_id,hidden_at)`
- 索引 `(conversation_id)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(conversation_id) → conversations(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## DirectGiftDelivery · 私信礼物与订单消息关联

物理表 `direct_gift_deliveries`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| orderId | `order_id` | char(36) | 否 | `∅` | — |
| conversationId | `conversation_id` | char(36) | 否 | `∅` | — |
| recipientId | `recipient_id` | char(36) | 否 | `∅` | — |
| messageId | `message_id` | char(36) | 是 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 唯一 `(message_id)`
- 唯一 `(order_id)`
- 主键 `(id)`
- 索引 `(app_id,conversation_id,created_at)`
- 索引 `(app_id,recipient_id,created_at)`
- 索引 `(conversation_id)`
- 索引 `(recipient_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(conversation_id) → conversations(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(message_id) → direct_messages(id)`，删除 SET NULL，更新 CASCADE
- 外键 `(order_id) → shop_orders(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(recipient_id) → User(id)`，删除 CASCADE，更新 CASCADE

## DriftBottle · 漂流瓶主体

物理表 `drift_bottles`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| conversationId | `conversation_id` | char(36) | 是 | `∅` | — |
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| requestId | `request_id` | varchar(64) | 否 | `∅` | — |
| body | `body` | text | 否 | `∅` | — |
| pickerId | `picker_id` | char(36) | 是 | `∅` | — |
| pickedAt | `picked_at` | datetime(3) | 是 | `∅` | — |
| ownerReadAt | `owner_read_at` | datetime(3) | 是 | `∅` | — |
| pickerReadAt | `picker_read_at` | datetime(3) | 是 | `∅` | — |
| status | `status` | varchar(32) | 否 | `floating` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 唯一 `(app_id,user_id,request_id)`
- 唯一 `(conversation_id)`
- 主键 `(id)`
- 索引 `(app_id,picker_id)`
- 索引 `(app_id,status,picker_id,created_at)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(conversation_id) → conversations(id)`，删除 SET NULL，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## DriftBottleReply · 瓶子回复与私信关联

物理表 `drift_bottle_replies`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| bottleId | `bottle_id` | char(36) | 否 | `∅` | — |
| requestId | `request_id` | varchar(64) | 否 | `∅` | — |
| type | `type` | varchar(16) | 否 | `∅` | — |
| body | `body` | text | 否 | `∅` | — |
| mediaId | `media_id` | char(36) | 是 | `∅` | — |
| mediaUrl | `media_url` | varchar(1000) | 是 | `∅` | — |
| duration | `duration` | double | 是 | `∅` | — |
| language | `language` | varchar(32) | 是 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 唯一 `(app_id,user_id,request_id)`
- 主键 `(id)`
- 索引 `(app_id,bottle_id,created_at)`
- 索引 `(bottle_id)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(bottle_id) → drift_bottles(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## DriftBottleUsage · 每日投瓶和打捞次数

物理表 `drift_bottle_usage`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| day | `day` | varchar(10) | 否 | `∅` | — |
| thrown | `thrown` | int | 否 | `0` | — |
| picked | `picked` | int | 否 | `0` | — |

- 唯一 `(app_id,user_id,day)`
- 主键 `(id)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## DriftBottleCatch · 打捞请求与结果

物理表 `drift_bottle_catches`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| bottleId | `bottle_id` | char(36) | 否 | `∅` | — |
| requestId | `request_id` | varchar(64) | 否 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 唯一 `(app_id,user_id,request_id)`
- 主键 `(id)`
- 索引 `(bottle_id)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(bottle_id) → drift_bottles(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## VideoPresence · 呼叫可达的设备会话

物理表 `video_presence`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| userId | `user_id` | char(36) | 否 | `∅` | — |
| sessionId | `session_id` | char(36) | 否 | `∅` | — |
| seenAt | `seen_at` | datetime(3) | 否 | `∅` | — |

- 主键 `(user_id)`
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## VideoCall · 视频通话双方与状态

物理表 `video_calls`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| requestId | `request_id` | char(36) | 否 | `∅` | — |
| callerId | `caller_id` | char(36) | 否 | `∅` | — |
| calleeId | `callee_id` | char(36) | 否 | `∅` | — |
| callerSession | `caller_session` | char(36) | 否 | `∅` | — |
| calleeSession | `callee_session` | char(36) | 否 | `∅` | — |
| status | `status` | varchar(20) | 否 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| acceptedAt | `accepted_at` | datetime(3) | 是 | `∅` | — |
| endedAt | `ended_at` | datetime(3) | 是 | `∅` | — |
| callerSeenAt | `caller_seen_at` | datetime(3) | 否 | `∅` | — |
| calleeSeenAt | `callee_seen_at` | datetime(3) | 否 | `∅` | — |

- 主键 `(id)`
- 唯一 `(caller_id,request_id)`
- 索引 `(callee_id,ended_at)`
- 索引 `(caller_id,ended_at)`
- 外键 `(callee_id) → User(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(caller_id) → User(id)`，删除 CASCADE，更新 CASCADE

## UserPlace · 个人地点收藏及到访关系

物理表 `user_places`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| listId | `list_id` | char(36) | 是 | `∅` | — |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| placeId | `place_id` | char(36) | 否 | `∅` | — |
| saved | `saved` | tinyint(1) | 否 | `0` | — |
| visited | `visited` | tinyint(1) | 否 | `0` | — |
| rating | `rating` | varchar(16) | 是 | `∅` | — |
| isPublic | `is_public` | tinyint(1) | 否 | `0` | — |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 主键 `(app_id,user_id,place_id)`
- 索引 `(app_id,place_id,is_public,updated_at)`
- 索引 `(app_id,user_id,updated_at)`
- 索引 `(list_id)`
- 索引 `(place_id)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(list_id) → place_lists(id)`，删除 SET NULL，更新 CASCADE
- 外键 `(place_id) → discover_items(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## PlaceNote · 笔记与地点及清单的关联

物理表 `place_notes`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| listId | `list_id` | char(36) | 是 | `∅` | — |
| contentId | `content_id` | char(36) | 否 | `∅` | — |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| placeId | `place_id` | char(36) | 否 | `∅` | — |
| visitStatus | `visit_status` | varchar(16) | 否 | `∅` | — |
| rating | `rating` | varchar(16) | 是 | `∅` | — |

- 主键 `(content_id)`
- 索引 `(app_id,place_id,visit_status)`
- 索引 `(list_id)`
- 索引 `(place_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(content_id) → contents(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(list_id) → place_lists(id)`，删除 SET NULL，更新 CASCADE
- 外键 `(place_id) → discover_items(id)`，删除 CASCADE，更新 CASCADE

## PlaceList · 清单归属与可见性

物理表 `place_lists`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| ownerId | `owner_id` | char(36) | 否 | `∅` | — |
| title | `title` | varchar(100) | 否 | `∅` | — |
| description | `description` | varchar(500) | 否 | `` | — |
| visibility | `visibility` | varchar(16) | 否 | `private` | — |
| status | `status` | varchar(16) | 否 | `published` | — |
| coverId | `cover_id` | char(36) | 是 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 主键 `(id)`
- 索引 `(app_id,owner_id,updated_at)`
- 索引 `(app_id,status,visibility,updated_at)`
- 索引 `(cover_id)`
- 索引 `(owner_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(cover_id) → Media(id)`，删除 SET NULL，更新 CASCADE
- 外键 `(owner_id) → User(id)`，删除 CASCADE，更新 CASCADE

## PlaceListItem · 清单内地点与顺序

物理表 `place_list_items`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| listId | `list_id` | char(36) | 否 | `∅` | — |
| placeId | `place_id` | char(36) | 否 | `∅` | — |
| position | `position` | int | 否 | `∅` | — |

- 主键 `(list_id,place_id)`
- 索引 `(place_id)`
- 外键 `(list_id) → place_lists(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(place_id) → discover_items(id)`，删除 CASCADE，更新 CASCADE

## PlaceListMember · 协作邀请和接受状态

物理表 `place_list_members`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| listId | `list_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| accepted | `accepted` | tinyint(1) | 否 | `0` | — |

- 主键 `(list_id,user_id)`
- 索引 `(user_id)`
- 外键 `(list_id) → place_lists(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## BusinessFee · 按业务类型设置收费规则

物理表 `business_fees`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| appId | `app_id` | char(36) | 否 | `∅` | — |
| businessType | `business_type` | varchar(64) | 否 | `∅` | — |
| name | `name` | varchar(64) | 否 | `∅` | — |
| description | `description` | varchar(255) | 否 | `∅` | — |
| enabled | `enabled` | tinyint(1) | 否 | `0` | — |
| price | `price` | int | 否 | `∅` | — |
| freeLimit | `free_limit` | int | 否 | `0` | — |
| period | `period` | varchar(16) | 否 | `∅` | — |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 主键 `(app_id,business_type)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE

## BusinessUsage · 报价、扣费结果及请求防重

物理表 `business_usages`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| businessType | `business_type` | varchar(64) | 否 | `∅` | — |
| requestId | `request_id` | varchar(128) | 否 | `∅` | — |
| successKey | `success_key` | char(64) | 是 | `∅` | — |
| digest | `digest` | char(64) | 否 | `∅` | — |
| resultId | `result_id` | char(36) | 是 | `∅` | — |
| transactionId | `transaction_id` | char(36) | 是 | `∅` | — |
| outcome | `outcome` | varchar(32) | 否 | `∅` | — |
| price | `price` | int | 否 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 唯一 `(success_key)`
- 主键 `(id)`
- 索引 `(app_id,created_at)`
- 索引 `(app_id,user_id,business_type,outcome,created_at)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## ChatGroup · 群聊主档与最后消息序号

物理表 `chat_groups`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| name | `name` | varchar(60) | 否 | `∅` | — |
| color | `color` | char(7) | 否 | `∅` | — |
| avatarId | `avatar_id` | char(36) | 是 | `∅` | — |
| status | `status` | varchar(16) | 否 | `active` | — |
| lastSeq | `last_seq` | int | 否 | `0` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 主键 `(id)`
- 索引 `(app_id,status,updated_at)`
- 索引 `(avatar_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(avatar_id) → Media(id)`，删除 SET NULL，更新 CASCADE

## ChatGroupMember · 群成员加入和已读边界

物理表 `chat_group_members`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | int | 否 | `∅` | auto_increment、autoincrement() |
| groupId | `group_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| joinedSeq | `joined_seq` | int | 否 | `∅` | — |
| readSeq | `read_seq` | int | 否 | `∅` | — |
| joinedAt | `joined_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 唯一 `(group_id,user_id)`
- 主键 `(id)`
- 索引 `(user_id,group_id)`
- 外键 `(group_id) → chat_groups(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## ChatGroupMessage · 带序号和防重标识的群消息

物理表 `chat_group_messages`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| groupId | `group_id` | char(36) | 否 | `∅` | — |
| senderId | `sender_id` | char(36) | 否 | `∅` | — |
| seq | `seq` | int | 否 | `∅` | — |
| externalId | `external_id` | varchar(128) | 否 | `∅` | — |
| digest | `digest` | char(64) | 否 | `∅` | — |
| kind | `kind` | varchar(16) | 否 | `∅` | — |
| text | `text` | text | 是 | `∅` | — |
| mediaId | `media_id` | char(36) | 是 | `∅` | — |
| targetId | `target_id` | char(36) | 是 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 唯一 `(group_id,sender_id,external_id)`
- 唯一 `(group_id,seq)`
- 主键 `(id)`
- 索引 `(media_id)`
- 索引 `(sender_id)`
- 外键 `(group_id) → chat_groups(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(media_id) → Media(id)`，删除 SET NULL，更新 CASCADE
- 外键 `(sender_id) → User(id)`，删除 CASCADE，更新 CASCADE

## PushConfig · 应用推送配置

物理表 `push_configs`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| appId | `app_id` | char(36) | 否 | `∅` | — |
| enabled | `enabled` | tinyint(1) | 否 | `0` | — |
| transport | `transport` | varchar(12) | 否 | `∅` | — |
| bundleId | `bundle_id` | varchar(191) | 否 | `∅` | — |
| teamId | `team_id` | varchar(10) | 否 | `∅` | — |
| keyId | `key_id` | varchar(10) | 否 | `∅` | — |
| secret | `secret` | text | 是 | `∅` | — |
| sandbox | `sandbox` | tinyint(1) | 否 | `1` | — |
| production | `production` | tinyint(1) | 否 | `0` | — |
| events | `events` | json | 否 | `∅` | — |
| revision | `revision` | char(36) | 否 | `∅` | uuid() |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 主键 `(app_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE

## PushDevice · 安装设备及推送令牌

物理表 `push_devices`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| sessionId | `session_id` | char(36) | 否 | `∅` | — |
| installation | `installation` | char(64) | 否 | `∅` | — |
| tokenHash | `token_hash` | char(64) | 否 | `∅` | — |
| token | `token` | text | 否 | `∅` | — |
| environment | `environment` | varchar(16) | 否 | `∅` | — |
| transport | `transport` | varchar(12) | 否 | `∅` | — |
| bundleId | `bundle_id` | varchar(191) | 否 | `∅` | — |
| permission | `permission` | varchar(24) | 否 | `∅` | — |
| enabled | `enabled` | tinyint(1) | 否 | `1` | — |
| binding | `binding` | char(36) | 否 | `∅` | uuid() |
| registeredAt | `registered_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |

- 主键 `(id)`
- 唯一 `(app_id,environment,installation)`
- 唯一 `(app_id,environment,token_hash)`
- 索引 `(app_id,user_id,enabled)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## PushPreference · 用户推送偏好

物理表 `push_preferences`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| appId | `app_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 否 | `∅` | — |
| enabled | `enabled` | tinyint(1) | 否 | `1` | — |
| preview | `preview` | tinyint(1) | 否 | `0` | — |
| events | `events` | json | 否 | `∅` | — |
| muted | `muted` | json | 否 | `∅` | — |

- 主键 `(app_id,user_id)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## PushJob · 投递任务、重试与租约

物理表 `push_jobs`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| id | `id` | char(36) | 否 | `∅` | uuid() |
| appId | `app_id` | char(36) | 否 | `∅` | — |
| userId | `user_id` | char(36) | 是 | `∅` | — |
| deviceId | `device_id` | char(36) | 是 | `∅` | — |
| binding | `binding` | char(36) | 是 | `∅` | — |
| revision | `revision` | char(36) | 否 | `∅` | — |
| transport | `transport` | varchar(12) | 否 | `∅` | — |
| environment | `environment` | varchar(16) | 是 | `∅` | — |
| eventType | `event_type` | varchar(48) | 否 | `∅` | — |
| event | `event` | json | 否 | `∅` | — |
| dedupe | `dedupe` | char(64) | 否 | `∅` | — |
| status | `status` | varchar(16) | 否 | `pending` | — |
| attempts | `attempts` | int | 否 | `0` | — |
| dueAt | `due_at` | datetime(3) | 否 | `∅` | — |
| lease | `lease` | char(36) | 是 | `∅` | — |
| reason | `reason` | varchar(100) | 是 | `∅` | — |
| apnsId | `apns_id` | varchar(64) | 是 | `∅` | — |
| createdAt | `created_at` | datetime(3) | 否 | `CURRENT_TIMESTAMP(3)` | DEFAULT_GENERATED、now() |
| updatedAt | `updated_at` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 主键 `(id)`
- 唯一 `(dedupe)`
- 索引 `(app_id,created_at)`
- 索引 `(transport,status,due_at)`
- 索引 `(user_id)`
- 外键 `(app_id) → App(id)`，删除 CASCADE，更新 CASCADE
- 外键 `(user_id) → User(id)`，删除 CASCADE，更新 CASCADE

## PaymentAttempt · 充值处理尝试与失败结果

物理表 `PaymentAttempt`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| appId | `appId` | char(36) | 否 | `∅` | — |
| transactionId | `transactionId` | varchar(191) | 否 | `∅` | — |
| userId | `userId` | char(36) | 否 | `∅` | — |
| productId | `productId` | varchar(191) | 否 | `∅` | — |
| status | `status` | varchar(191) | 否 | `pending` | — |
| updatedAt | `updatedAt` | datetime(3) | 否 | `∅` | 写入时更新时间 |

- 主键 `(appId,transactionId)`

## MigrationRecord · 迁移来源和实体映射

物理表 `MigrationRecord`。

| 业务字段 | MySQL 列 | 类型 | 可空 | 数据库默认值 | 应用层生成或附加属性 |
|---|---|---|---|---|---|
| appId | `appId` | char(36) | 否 | `∅` | — |
| kind | `kind` | varchar(60) | 否 | `∅` | — |
| oldId | `oldId` | varchar(128) | 否 | `∅` | — |
| newId | `newId` | varchar(191) | 否 | `∅` | — |
| checksum | `checksum` | varchar(191) | 否 | `∅` | — |

- 主键 `(appId,kind,oldId)`

