# 第四阶段 · 账号、媒体、协议与举报

## 本机接入

1. 登录 /admin/，创建或选择应用。保存 X-App-Id、X-App-Key。在功能配置打开「用户资料」，按需求开启「媒体资源」「协议管理」「举报与反馈」「手机登录」「Apple 登录」。
2. 侧栏的用户资料、媒体资源、协议管理、举报与反馈分别进入管理页，页面上方可返回对应规则。应用概览中的模块卡片仍可访问规则。无模块授权不能直接打开管理地址。
3. 以 http://127.0.0.1:3200/api/v2 为前缀。下表所有请求都带应用凭证。标注用户的接口另带 Authorization 头，值为 Bearer 加空格和 accessToken。后台 Cookie 不能作为用户凭证。除文件外，提交 JSON，成功读取 data，失败读取 error.code、error.message，保留 meta.requestId 供排查。
4. GET /bootstrap 返回启用功能及规则。启用 profile 时另有 loginMethods、registration 和可选登录用户摘要。用户私有接口均依赖 profile，只有下发的登录方式可以用于接入。凭证失效时不要向登录接口继续发送旧 Authorization。

## 账号及会话

| 方法和路径 | 约定 |
| --- | --- |
| POST /auth/register | 邮箱密码或手机注册。成功 201。可选 displayName、deviceId |
| POST /auth/login | 与注册共用登录方式选择。同一应用内按身份唯一，应用间相同账号相互独立 |
| POST /auth/phone/send-code | phoneNumber。仅本机非生产环境且启用验证码方式，返回 testMode、code 和 expiresIn。无真实发送，5 分钟有效，成功后作废，最多 5 次尝试 |
| POST /auth/apple/nonce | 开启 Apple 登录并配置对应 Client ID 后获取原始 nonce，5 分钟内使用 |
| POST /auth/apple | identityToken、原始 nonce，可选 displayName、deviceId。根据首次登录规则决定是否允许创建账号 |
| POST /auth/refresh | 仅提交 refreshToken。成功同时轮换访问令牌和刷新令牌，客户端应串行刷新，替换两项后再重试原请求 |
| POST /auth/logout | 用户。撤销当前设备会话 |
| GET /users/me | 用户。返回 id、displayName、bio、avatarId、createdAt 和 onboardingCompleted |
| PATCH /users/me | 用户。可改 displayName、bio、avatarId。传 null 清除头像，非空头像必须为本人或本应用共享图片 |
| DELETE /users/me | 用户。提交布尔值 confirm=true。永久删除身份、会话、引导、登录记录、协议确认、关联工单和未共享个人媒体。重新注册产生新的用户 ID |

邮箱使用 email 和 password。手机使用包含国家区号的 phoneNumber 和 password 或 code。密码 8 至 128 字符。密码注册不验证邮箱或手机号所有权。无论注册、登录还是 Apple 登录，成功都返回 user、accessToken、refreshToken、expiresIn。访问令牌有效 1800 秒，会话从登录起最长 30 天。停用和注销使所有设备会话失效，恢复账号后需重新登录。不要记录密码、验证码、完整令牌或密钥。

邮箱注册请求体示例

```json
{"email":"example@example.test","password":"replace-with-your-own","displayName":"旅行者","deviceId":"ios-local-01"}
```

Apple 登录在 .env 中以公开应用 ID 配置允许的 Client ID 数组，例如 `APPLE_CLIENT_IDS={"my-app":["com.example.app"]}`，修改后重启服务。客户端将原始 nonce 的 SHA-256 小写十六进制值传给 Apple 请求，收到身份令牌后将原始 nonce 和令牌一起传回。服务端校验签名、签发方、受众、有效期和一次性 nonce，使用 Apple subject 的摘要标识用户，不据邮箱自动合并。缺少应用配置时不提供该登录方式。自动化测试使用本地签名及模拟公钥，不代表真实 Apple 凭证已配置。

## 注册引导

| 方法和路径 | 约定 |
| --- | --- |
| GET /onboarding/config | 注册开关 registration、邮箱开关 email、必填步骤 steps、标签 tags、最少选择数 minInterests 和独立配置版本 revision |
| GET /users/interests | 当前可选的兴趣标签字符串数组 |
| GET /onboarding/me | 用户。返回本人草稿 draft、草稿版本 revision 和 completedAt。初始版本 0 |
| POST /onboarding/draft | 用户。传当前草稿版本和变更的字段，成功后版本加 1 |
| POST /onboarding/complete | 用户。合并草稿并检查必填项。重复完成返回已完成结果，完成后不能继续写草稿 |

草稿版本独立于应用配置和引导配置版本。字段直接放在请求体顶层。生日采用 YYYY-MM-DD。interestIds 使用当前的标签字符串。提交过期返回 409，重新读取草稿后合并。

```json
{"revision":0,"displayName":"旅行者","source":"朋友推荐","birthday":"1998-05-01","gender":"自定义","notifications":false,"interestIds":["摄影","旅行"]}
```

地点选择和邀请奖励分别归入地点、钱包阶段，当前不写入虚构地点或余额。

## 媒体

| 方法和路径 | 约定 |
| --- | --- |
| POST /media/upload | 用户。multipart/form-data 的 file 字段，单文件最大 8 MiB。支持 JPEG、PNG、WebP，开启音视频后接受 MP4、M4A 和 WAV。返回 id、mime、size、shared、createdAt |
| GET /media/:id | 用户。查询本人或应用共享媒体的元数据 |
| GET /media/:id/content | 用户。原始二进制，支持单段 Range，例如 bytes=0-1023、bytes=100-、bytes=-100。合法区间 206，越界 416 |
| DELETE /media/:id | 用户。只能删除个人媒体，头像正在引用时返回 409 |

开发与生产环境使用阿里云 OSS 私有对象，按应用和 SHA-256 去重。用户上传默认为私有，管理员上传为应用内共享。文件头检查不能替代内容审核。详见 [OSS 配置与历史迁移](oss.md)。

## 协议与工单

| 方法和路径 | 约定 |
| --- | --- |
| GET /legal-documents?locale=zh-CN | 默认应用语言，每种语言独立发布。返回 userAgreement、privacyPolicy、revision、needsAcceptance。该语言未发布时 404 |
| POST /legal-documents/accept | 用户。提交 locale 和当前 revision，重复确认幂等。旧版本返回 409。客户端按 needsAcceptance 引导确认，服务端记录版本，不拦截其他业务请求 |
| POST /reports | 用户。targetType 为 user 或 media，targetId 为同应用其他用户或共享文件 ID，另传 reason 和可选 detail |
| GET /reports?page=1 | 用户。只返回本人举报和可见处理结果，每页 20 条 |
| POST /feedback | content 和可选 contact。默认需要用户，开启匿名反馈后可省略用户凭证 |

后台按应用分区。只读成员看不到身份账号明文、反馈联系方式或媒体文件内容。运营可编辑资料、上传共享媒体、处理工单。注册配置、后台建号、停用及恢复、发布协议、永久删除限应用或平台管理员。永久删除还需勾选确认并校验管理员密码。操作写入审计，不写入密码及完整文件内容。
