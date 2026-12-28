# 第四阶段 · 账号、媒体、协议与举报

## 本机接入

1. 登录 /admin/，创建或选择应用。保存 X-App-Id、X-App-Key。在功能配置打开「用户资料」，按需求开启「媒体资源」「协议管理」「举报与反馈」「手机登录」「Apple 登录」。
2. 侧栏的用户资料、媒体资源、协议管理、举报与反馈分别进入管理页，页面上方可返回对应规则。应用概览中的模块卡片仍可访问规则。无模块授权不能直接打开管理地址。
3. 以 http://127.0.0.1:3200/api/v2 为前缀。下表所有请求都带应用凭证。标注用户的接口另带 Authorization 头，值为 Bearer 加空格和 accessToken。后台 Cookie 不能作为用户凭证。除文件外，提交 JSON，成功读取 data，失败读取 error.code、error.message，保留 meta.requestId 供排查。
4. GET /bootstrap 返回启用功能及规则。启用 profile 时另有 loginMethods、registration 和可选登录用户摘要。用户私有接口均依赖 profile，只有下发的登录方式可以用于接入。凭证失效时不要向登录接口继续发送旧 Authorization。

接口错误保留原 HTTP 状态与 error.code。可按 error.reason 细分用户名冲突（USERNAME_TAKEN）、只读游客绑定（GUEST_BIND_REQUIRED）。房间加入、麦位等接口的 VALIDATION_ERROR 可在 error.details 数组中携带 reason=ROOM_ENDED。客户端优先使用细分原因和错误码翻译，未知错误使用当前语言通用提示。

## 账号及会话

| 方法和路径 | 约定 |
| --- | --- |
| POST /auth/register | 邮箱密码或手机注册。成功 201。可选 displayName、deviceId |
| POST /auth/guest | 开放注册且 guestLogin 开启时创建独立游客并返回 201。可传 deviceId，每次调用都创建新用户，续期使用 refreshToken |
| POST /auth/bind-email | 用户。游客提交 email、password，绑定成功保留用户 ID、引导进度及当前会话。邮箱占用返回 409 |
| POST /auth/reset-password | 不带用户令牌。提交 email、recoveryCode、newPassword。成功返回新 recoveryCode，旧码和全部旧会话失效，需重新登录 |
| POST /auth/login | 与注册共用登录方式选择。同一应用内按身份唯一，应用间相同账号相互独立 |
| POST /auth/phone/send-code | phoneNumber。仅本机非生产环境且启用验证码方式，返回 testMode、code 和 expiresIn。无真实发送，5 分钟有效，成功后作废，最多 5 次尝试 |
| POST /auth/apple/nonce | 开启 Apple 登录并配置对应 Client ID 后获取原始 nonce，5 分钟内使用 |
| POST /auth/apple | identityToken、原始 nonce，可选 displayName、deviceId。根据首次登录规则决定是否允许创建账号 |
| POST /auth/refresh | 仅提交 refreshToken。成功同时轮换访问令牌和刷新令牌，客户端应串行刷新，替换两项后再重试原请求 |
| POST /auth/logout | 用户。撤销当前设备会话 |
| GET /users/me | 用户。返回 id、displayName、bio、avatarId、createdAt 和 onboardingCompleted。开启 voiceTag 后额外返回首个有效注册标签，无匹配时为 null |
| PATCH /users/me | 用户。可改 displayName、username、bio、avatarId。传 null 清除头像，非空头像必须为本人或本应用共享图片。开启 voiceTag 且 minInterests ≤ 1 时可传 voiceTag 单选当前应用注册标签，省略保留原值 |
| DELETE /users/me | 用户。提交布尔值 confirm=true。删除身份、会话、引导、登录记录、协议确认、本人提交的工单和未共享个人媒体。关联交易的账号保留匿名化主键及账本。重新注册产生新的用户 ID |

邮箱使用 email 和 password。手机使用包含国家区号的 phoneNumber 和 password 或 code。密码 8 至 128 字符。密码注册不验证邮箱或手机号所有权。无论注册、登录还是 Apple 登录，成功都返回 user、accessToken、refreshToken、expiresIn。访问令牌有效 1800 秒，会话从登录起最长 30 天。停用和注销使所有设备会话失效，恢复账号后需重新登录。不要记录密码、验证码、完整令牌或密钥。

开启 recoveryEnabled 和邮箱登录后，邮箱注册、游客绑定邮箱、恢复成功会各返回一次 24 位 recoveryCode。服务端只存摘要。后台改绑邮箱或重置邮箱密码会清除旧码。开关不会给存量用户补发。不要把恢复码写入日志。

登录、注册、GET /users/me 返回 isGuest、onboardingCompleted、onboardingRequired 和 pendingSteps。pendingSteps 只列待填的必填字段，即使草稿已填齐，也要提交 complete 才算完成。已完成用户再次登录无需重复引导。

邮箱注册请求体示例

```json
{"email":"example@example.test","password":"replace-with-your-own","displayName":"旅行者","deviceId":"ios-local-01"}
```

Apple 登录在 .env 中以公开应用 ID 配置允许的 Client ID 数组，例如 `APPLE_CLIENT_IDS={"my-app":["com.example.app"]}`，修改后重启服务。客户端将原始 nonce 的 SHA-256 小写十六进制值传给 Apple 请求，收到身份令牌后将原始 nonce 和令牌一起传回。服务端校验签名、签发方、受众、有效期和一次性 nonce，使用 Apple subject 的摘要标识用户，不据邮箱自动合并。缺少应用配置时不提供该登录方式。自动化测试使用本地签名及模拟公钥，不代表真实 Apple 凭证已配置。

## 个人资料与语音介绍

| 接口 | 客户端用途 |
| --- | --- |
| GET /users/me | 个人中心。返回 username、avatarFrame、voiceIntro，未设置或已失效的展示项为 null |
| PATCH /users/me | 编辑资料时提交 displayName、username、avatarId、bio。用户名同应用忽略大小写判重，冲突返回 409，error.code 为 CONFLICT，error.reason 为 USERNAME_TAKEN |
| GET /users/:id | 他人主页。需开启社交，遵循资料可见范围和双向拉黑。返回 username、avatarId、avatarFrame、voiceIntro 和 viewerState |
| PUT /users/me/voice-intro | 在设置里发布或替换，传 voiceIntroId。可传 previousVoiceIntroId 防止覆盖其他设备的新版本，首次发布可传 null |
| DELETE /users/me/voice-intro | 从主页移除介绍。可在查询参数传 voiceIntroId 防止误删新版本。已完成的注册引导不会重置 |

先通过 POST /media/upload?category=voice 上传。本人可在发布前试听，旧介绍继续展示。发布时复用注册引导的媒体归属和音频类型校验。重复发布同一条或重复移除均可安全重试。预期版本不匹配时返回 409，重新读取本人资料。已替换或移除且无其他引用的媒体按原有媒体清理规则回收。

voiceIntro 包含 id、publicUrl、durationMs 和 mime。播放 publicUrl 时仍须携带应用和用户凭证，可发送 Range 请求。仅本人、仅好友和应用内可见三种模式同时约束主页和介绍播放。开启强制引导时，查看他人主页和收听他人介绍均需先完成引导。

viewerState.mutual 表示好友，favorited 表示本人是否收藏对方，requestDirection 取 sent、received 或 null，requestId 为待处理申请 ID。本人和他人主页仅返回仍有效的已佩戴头像框。语音介绍与短录音分开管理。

## 资料范围与用户发现

普通用户列表、语音用户列表、综合搜索中的用户、关注和粉丝列表，以及地点模块的人员发现，在分页和统计前应用当前 APP 的资料可见范围，并保留各入口已有的双向拉黑和排除本人条件。仅本人模式下不会列出其他人的资料。仅好友模式下仅允许本人和双向好友，单向关注或待处理申请不算好友。用户详情和地点主页子页对不可见资料返回 403。联系人及申请处理仍保留操作需要的基础身份信息，不能据此推断对方主页可见。

## 首页用户列表与详情

每一项对应一个用户，使用用户 id 进入详情和收藏。第一行显示 displayName（昵称），第二行显示 username。列表不返回个人录音历史。未传 includeVoices 和 withVoice 时保留原有通用用户列表行为。

| 客户端位置 | 方法和路径 | 数据与行为 |
| --- | --- | --- |
| For you | GET /users?includeVoices=true&excludeSelf=true&includeViewerState=true | 按普通用户列表分页，保留没有语音的用户 |
| Friend | GET /users/me/friends?includeVoices=true | 只显示双向好友。申请待处理、单向关注和单独收藏均不算好友 |
| 个人中心 Saved voices | GET /users?includeVoices=true&excludeSelf=true&includeViewerState=true&favoritesOnly=true | 仅本人收藏的用户，与首页卡片和个人主页的收藏共用同一关系 |
| Find a voice | 在以上查询追加 q | 匹配昵称或 username，支持 @ 前缀。搜索时可找到仅发布了个人介绍的用户 |
| Save、取消收藏 | PUT /users/:id/favorite、DELETE /users/:id/favorite | 收藏用户，更新 viewerState.favorited。状态变化后通过 friends 频道仅向本人会话发送 user.favorite.updated，含 targetId、favorited |
| 点击用户查看个人主页 | GET /users/:id | 复用用户详情，包含个人介绍、当前录音、头像框和关系状态 |

includeVoices=true 按页附带独立的 selectedRecording 和 voiceIntro，未发布或无权试听的字段为 null。用户列表同时附带 username、avatarFrame 以及开启时的 voiceTag，q 支持昵称、简介和用户名（可带 @）。Yofie 客户端先播放选中录音，其次播放介绍，两者都没有时只隐藏播放条。该参数默认为 false，不能与 withVoice=true 同时启用。旧版 withVoice=true 仍使用原有筛选和单条试听规则。

语音播放需要开启媒体功能。列表需要登录并开启社交和资料功能，遵循应用隔离、资料可见范围和双向拉黑限制。分页参数 page 和 pageSize 默认分别为 1 和 20。返回 id、displayName、username、avatarId、avatarUrl、viewerState.favorited 和播放数据。优先播放 selectedRecording，没有选中录音时可播放 voiceIntro。好友和收藏列表保留没有语音的用户，此时两个音频字段均为 null。个人主页独立返回两者。播放方式见录音章节。

## 好友申请与收藏

| 客户端入口 | 方法和路径 | 行为 |
| --- | --- | --- |
| Say hello → Send request | POST /users/:id/requests | 提交 message。重复发送同一待处理申请返回原申请，反向已有申请时返回 409 |
| Messages → Friend request | GET /users/me/requests?direction=received&withVoice=true | 默认待处理，使用 sender 展示申请人，message 是申请留言 |
| Sent requests | GET /users/me/requests?direction=sent&withVoice=true | 使用 recipient 展示收件人，申请 id 用于撤回 |
| Accept、Decline、Withdraw | POST /users/me/requests/:id/accept、reject、cancel（替换末段） | 接收方可接受或拒绝，发送方可撤回。接受后双方进入 Friend |
| 解除好友 | DELETE /users/:id/follow | 好友验证模式解除双向关系，保留独立的收藏 |

申请列表可选 withVoice=true，只有对方资料可见且媒体功能开启时才补充 username、selectedRecording 和 voiceIntro。播放仍受媒体接口权限限制。Yofie 客户端引导填写 1 至 200 字的留言，通用服务端沿用原有可选留言规则。收藏和取消收藏只操作用户 id，无单独收藏音频的接口。

## 私信聊天

仅双向好友可以创建会话和发消息。好友列表和会话列表按用户 id 合并，以展示还未发过消息的好友。历史消息按 senderId 关联成员，不保存头像框快照。

| 客户端入口 | 方法和路径 | 行为 |
| --- | --- | --- |
| Messages | GET /conversations?source=direct&includeState=true | members[].user 包含当前头像框 avatarFrame，另返回 lastMessage、unreadCount、lastReadAt。可选 conversationId 按会话刷新摘要，仍校验当前应用、成员、隐藏、拉黑和来源，未匹配返回空列表 |
| 好友主页 Message 或接受好友后进入聊天 | POST /conversations | 提交 userId，创建或复用会话。聊天页头部使用对方成员的 user.avatarFrame |
| 查看聊天记录 | GET /conversations/:id/messages?recent=true&limit=50 | limit 控制条数。向前读取传 before=meta.nextBefore，增量传 after=meta.nextAfterCursor，按 meta.hasMore 续页。before 不推进已读，其他请求默认标记已读，仅预览传 markRead=false |
| 发送和重试 | POST /conversations/:id/messages | 使用同一 externalId 重试同一条消息。文字传 type=text 和 body，图片先上传 category=message 再传 type=image 和 mediaId，贴纸传 type=sticker 和 stickerId。响应含 sender.avatarFrame |
| 未读与实时更新 | GET /realtime/unread、POST /realtime/ticket | direct 为私信未读消息数，应用内消息角标另加待处理好友申请数。message.created 和 message.read 通过 data.conversationId 定向刷新。unread.updated 刷新未读数。推送使用 type 和 targetId，私信目标为会话 ID，好友申请目标为申请 ID，打开前重新核对当前登录用户的列表 |

GET /users/me/friends 和带 withVoice=true 的好友列表同样返回 avatarFrame。字段沿用个人主页格式，含 inventoryItemId、productId、imageUrl、expiresAt、serverTime。未佩戴或已过期返回 null。贴纸图案由客户端根据 stickerId 绘制。

## 注册引导

| 方法和路径 | 约定 |
| --- | --- |
| GET /onboarding/config | 注册开关 registration、邮箱开关 email、必填步骤 steps、标签 tags、最少选择数 minInterests 和独立配置版本 revision |
| GET /users/interests | 当前可选的兴趣标签字符串数组 |
| GET /onboarding/me | 用户。返回本人草稿 draft、草稿版本 revision 和 completedAt。初始版本 0 |
| POST /onboarding/draft | 用户。传当前草稿版本和变更的字段，成功后版本加 1 |
| POST /onboarding/complete | 用户。合并草稿并检查必填项。重复完成返回已完成结果，完成后不能继续写草稿 |

每个应用在「用户资料 → 注册与引导」单独配置。GET /onboarding/config 还返回下列规则。

- guestLogin 控制是否开放新游客，guestReadOnly 默认仅允许游客调用 GET、HEAD 业务路由，可按应用另行放行下文列出的操作，账号、引导、媒体、协议和反馈仍可使用。游客没有密码，请在退出前引导绑定邮箱。
- recoveryEnabled 控制邮箱恢复码。enforceOnboarding 开启且有必填项时，尚未完成引导的用户调用业务路由会返回 403。默认游客共用同一组必填项。已完成用户不追溯。
- steps 增加 ageConfirmed、displayName、username、bio、avatarId、voiceIntroId。未勾选可省略。ageConfirmed 为布尔值，必填时仅接受 true，完成成年声明不代表身份核验。username 不带 @，支持文字、数字、点、短横和下划线，最长 80 字符，按应用忽略大小写判重。草稿不预占用户名。
- 语音介绍将上传返回的 id 作为 voiceIntroId 提交。时长规则由客户端处理，服务端只按配置判断是否必填并检查音频类型、状态和归属。

草稿版本独立于应用配置和引导配置版本。字段直接放在请求体顶层。生日采用 YYYY-MM-DD。interestIds 使用当前的标签字符串。提交过期返回 409，重新读取草稿后合并。

```json
{"revision":0,"displayName":"旅行者","source":"朋友推荐","birthday":"1998-05-01","gender":"自定义","notifications":false,"interestIds":["摄影","旅行"]}
```

地点选择和邀请奖励分别归入地点、钱包阶段，当前不写入虚构地点或余额。

## 录音

首页录音、我的录音和个人介绍统一通过 POST /media/upload?category=voice 上传 M4A 或 WAV，兼容旧的 voiceIntro 分类。multipart 的 file 为必填项，可在文件前附带 requestId 和 durationMs。同一应用同一用户重试同一个 requestId 和文件会返回原媒体，换文件返回 409。durationMs 仅供展示，未提供或无法存储时为空。服务端不解码计时，也不根据时长区分用途。

| 方法和路径 | 约定 |
| --- | --- |
| POST /recordings | 传 mediaId 保存为录音卡片，首次保存返回 201 并自动选中。重复保存返回 200，保留后续选择 |
| GET /recordings?page=1&pageSize=20 | 仅本人，按保存时间从新到旧，返回音频信息、selected 和 createdAt |
| PUT /recordings/:id/select | 使用列表中的媒体 id 切换当前录音，返回 selectedRecording |
| DELETE /recordings/:id | 删除指定录音。若删除当前项，自动选中最新可用录音，列表为空时 selectedRecording 为 null |

GET /users/me 和 GET /users/:id 返回 selectedRecording。播放使用带凭证的 publicUrl，支持 Range。其他用户只能按主页权限播放已选中的录音或已发布的语音介绍，拉黑后不可播放。两处可以共用同一份媒体，删除一处保留另一处。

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
| POST /reports | 用户。targetType 和 targetId 指定同应用举报对象，另传 reason 和可选 detail。仅用户模式下只接受 user |
| GET /reports?page=1 | 用户。只返回本人举报和可见处理结果，每页 20 条 |
| POST /feedback | 未配置分类时提交 content，可选 contact。已配置时必传 topic，content 可选。默认需要用户，开启匿名反馈后可省略用户凭证 |

后台按应用分区。只读成员看不到身份账号明文、反馈联系方式或媒体文件内容。运营可编辑资料、上传共享媒体、处理工单。注册配置、后台建号、停用及恢复、发布协议、永久删除限应用或平台管理员。永久删除还需勾选确认并校验管理员密码。操作写入审计，不写入密码及完整文件内容。

## 语聊房

通过应用设置 room_mic 的 limit 指定麦位总数，创建时写入房间 micLimit。没有这项配置的应用沿用原有规则。客户端不能通过创建或编辑设置变更上限。Yofie 使用 8，房主固定在 1 号麦，听众可以申请 2 至 8 号麦。静音仍占麦位，申请中不占麦位。听众不计入麦位上限。

| 客户端位置 | 方法和路径 | 行为 |
| --- | --- | --- |
| Live rooms | GET /rooms?status=active | 使用 page、pageSize 及 meta.totalPages 分页。返回房主、封面、主题、micLimit、micCount、listenerCount 及 onlineCount。麦位已满时仍可加入 |
| Create a room | POST /rooms | 传 name、topic 和 coverUrl。封面可使用本人上传图片的 publicUrl，房主默认静音 |
| Join room | PUT /rooms/:id/membership | 普通用户以听众身份加入，重复进入保留已有状态，同一用户只能在一个进行中的房间 |
| 进房、重连及状态刷新 | GET /rooms/:id | 已登录用户可选 includeRuntime=true，额外返回 runtime（heartbeatSeconds、rtcEnabled、textLimit、reactions、muted）。micLimit 以房间创建时保存值为准。 members 含角色、seatNumber、muted、handRaisedAt、requestedSeatNumber。麦上用户和申请人另含 user 和头像框。房主从有 handRaisedAt 的听众中读取申请 |
| 点击空位、Request mic | PUT /rooms/:id/hand-raise | 可传 seatNumber，省略则选首个空位。没有空位返回 409 MIC_FULL，指定位置已有人返回 409 SEAT_TAKEN |
| Cancel request | DELETE /rooms/:id/hand-raise | 撤回本人申请 |
| Approve | PUT /rooms/:id/members/:userId/speaker | 仅房主。通过后默认静音，同时清理同一位置的其他申请，落选用户可重选 |
| Decline | DELETE /rooms/:id/members/:userId/hand-raise | 仅房主，拒绝指定申请 |
| Leave mic、Move to audience | DELETE /rooms/:id/members/:userId/speaker | 本人或房主可执行，下麦后仍在房内。房主不能下麦 |
| 麦克风按钮 | PUT /rooms/:id/mic | 仅麦上成员，传布尔值 muted 更新自己的静音状态 |
| 聊天、Cheer、表情 | POST /rooms/:id/messages | 传 body 和重试时复用的 externalId。表情可传 attributes.type 为 reaction，动画由客户端处理 |
| 消息记录 | GET /rooms/:id/messages?recent=true | 限麦房仅在房成员可读。limit 默认 50，最大 100。向前翻页使用 before=meta.nextBefore，增量使用 after=meta.nextAfterCursor，两者互斥。meta.hasMore 表示该方向还有下一页，返回顺序始终从早到晚 |
| Leave room | DELETE /rooms/:id/membership | 释放座位，清除申请，重新加入时为听众 |
| End room | POST /rooms/:id/end | 仅房主，释放成员和全部麦位 |

实时通道 rooms 发送 room.members.updated、room.mic.updated、room.message.created 和 room.ended。收到前两种事件后刷新已知房间详情，收到新消息后增量拉取，结束事件通知关房前的成员。事件仅同步业务状态，不传输音频。

缩小时保留客户端内存里的 roomId 和页面状态，不退房、不新增当前房间查询。恢复时用已知 id 刷新详情。退出或房间结束时移除悬浮窗。

## 语聊房实时通信

应用管理员在「语聊房间 → 实时语音」管理 RTC。GET /rooms?status=active&liveOnly=true 仅返回已开播且房主在场、心跳有效的房间。搜索、屏蔽和分页同样生效。没有正在开播的房间时返回空数组。不传 liveOnly 则保留普通列表规则。
### 进房、续期与重连

- 使用现有 PUT /rooms/:id/membership 进入或重连。未超时重复进入保留麦位和静音状态。GET /rooms/:id 返回 viewerMember、成员及麦位，房主另有 pendingMicCount。重连后同步详情和消息游标，不依赖上次本地席位。
- 自动恢复时 PUT /rooms/:id/membership 可提交 resumeJoinedAt，原样传入最近一次 viewerMember.joinedAt。仅适用于同一应用、同一用户、同一次加入的免费限麦房非房主。在线时保持原状态，过期后只恢复为静音听众。超时清理保留原到期时间，主动退出和拉黑清除恢复资格。被移除、加入时间不匹配或无恢复资格时拒绝恢复（409 ROOM_RESUME_DENIED），不得退回到无条件加入。省略该字段仍为原主动加入语义。房主超时 ROOM_HOST_EXPIRED 表示关房，成员超时 ROOM_MEMBER_EXPIRED 仅表示个人在房身份到期。
- 设有麦位上限的实时房每隔 15 秒 POST /rooms/:id/heartbeat，含缩小后仍在房的场景。普通成员 60 秒未续期释放麦位及申请，房主 120 秒未续期自动结束房间，释放所有成员并发送 room.ended，reason 为 host_timeout。每 5 秒扫描到期记录，进程重启后继续清理。主动结束不等待。旧版未配置麦位的房间不设此期限。
- 普通成员过期后，重新加入从听众开始。房间已结束时清理悬浮窗，不能复用旧 Token。所有操作都使用客户端已知的 roomId。
- room.members.updated 的 action 为 joined 或 left 时带 userId，加入时附 displayName 供客户端本地化显示。超时批量清理时 reason 为 member_timeout，重新拉取详情。room.mic.updated 的 action 表示 raise、cancel、approve、reject、release、mute，收到后刷新最新状态。断线重连需重新获取实时票据并补拉。
- 限麦房 POST /rooms/:id/messages 的 attributes.type 默认 text，默认最多 120 个可见字符。reaction 默认支持 👏、👋、💗、✨。Cheer 使用 ✨，不消耗钻石。room.message.created 携带消息 id，按游标补拉并按消息 id 去重。

### Agora

复用服务端 AGORA_VIDEO_APP_ID 与 AGORA_VIDEO_CERTIFICATE。按应用独立授权，默认关闭。先确认 [Agora 控制台已开启 Co-host token authentication](https://docs.agora.io/en/realtime-media/rtc/build/authenticate-users/authentication-workflow)，再由管理员启用。后台勾选为人工确认，不会修改声网控制台。

POST /rooms/:id/rtc-token 签发及续期，使用当前登录身份，不传角色。返回 agoraAppId、channelName、userAccount、token、canPublish、expiresIn、renewAfter 和当前麦位状态。客户端使用用户账号模式和直播频道，禁用视频。每 30 秒续期，Token 有效期 60 秒。只有已上麦且未静音的房主或获批成员可获得音频发布权限。使用已安装的 agora-token 的 AccessToken2 接口，升级依赖后需重新验证权限。

开麦先更新 /mic，再获取新凭证。静音、下麦、离房、关房时立即停止发布，角色变化时刷新 Token。后端停止发放权限不会立即撤销已发出的凭证，旧凭证在剩余有效期内仍可能生效。不得记录或上传 Token 到日志。

## 09 头像框商城

沿用 /api/v2/shop 和应用钱包 COIN。Yofie 将 COIN 展示为钻石。后台按行配置规格编号、天数和价格。编号在商品内唯一，可使用 1 至 48 位英文字母、数字、短横或下划线。旧规格及留空的编号按 legacy-秒数 生成。调整价格和天数时请保留原编号。按时长升序返回，基础价格和时长取最短规格。免费永久商品填单价 0，规格留空。续费与自动佩戴按商品独立开启，未配置的旧头像框保持原购买限制。

- GET /shop/products?type=avatar_frame 返回 terms（每项含 termId、durationSeconds 和 price）、renewable、autoEquip、owned、equipped、expired、inventoryItemId、expiresAt。以 meta.serverTime 校准倒计时。未领取和已过期均为 owned=false，永久已拥有为 owned=true 且 expiresAt=null。
- GET /shop/orders/:requestId 只查询当前应用、当前登录用户的订单。requestId 与下单相同，长度 8 至 64，仅限英文字母、数字、下划线和短横线。已成交返回 found=true、requestId、productId、createdAt，未查到返回 found=false（可能仍在处理）。不写入交易，重试仍须复用原请求。
- POST /shop/orders 使用 productId、requestId、expectedPrice（字符串）。多规格传 termId 和 expectedPrice，兼容用 durationSeconds 代替编号。两者同时提交时必须一致。同一时长存在多项时必须使用编号，旧客户端在用时应保持时长唯一。购买成功后按交易流水中的编号校验重试，不受后续改价影响。领取免费框传 "0"。购买、过期重购不传 renew，有效期内主动续费传 renew=true。每次确认生成新 requestId，网络重试复用原请求。首次成功 201，重放 200 并返回原订单及当前库存、余额，不重新佩戴或延长。价格变化或已拥有返回 409，规格无效或余额不足返回 400。
- 续费从原到期时间顺延，已过期从本次下单时间起算，一天为 86400 秒。订单保留成交价、时长。免费领取也保留零额流水用于防重。
- GET /shop/inventory?type=avatar_frame 查询背包，PUT /shop/equipment/avatar_frame 传 inventoryItemId 佩戴，DELETE 同路径卸下。购买后刷新商品和用户资料。到期时客户端依据 expiresAt 停止展示并刷新，服务端后续读取不再返回已过期的佩戴信息。

## 10 设置、举报与客服

以下路径使用 /api/v2 前缀。语言由客户端切换，分类和原因提交原值，日语展示由客户端翻译。

| 入口 | 方法与路径 | 使用方式 |
| --- | --- | --- |
| 查询投递配置 | GET /push/preferences?includeDelivery=true | 仅显式请求时附带 delivery。未启用或投递通道不匹配返回 null，否则含 provider、bundleId、sandbox、production、events。仅 apns 表示真实通道，仍需检查设备授权和个人偏好 |
| 注册设备 | POST /push/devices/register | platform=ios、provider=apns、environment=sandbox 或 production、deviceId 为稳定安装标识、permissionStatus 为 authorized 或 provisional 时传十六进制 deviceToken。denied 或 notDetermined 停用本用户设备 |
| 退出解绑 | POST /push/devices/unregister | 注销登录前提交 deviceId、environment，仅影响当前应用、用户和会话的设备绑定 |
| Message alerts | GET、PUT /push/preferences | 读取后只增删 events 中的 friend.request.accepted，提交完整 enabled、preview、muted、events，保留其他偏好。总开关 enabled、系统权限和 APNs 投递配置仍须开启才能收到提醒 |
| Terms & privacy | GET /legal-documents?locale=en 或 ja | 未发布时返回 404 |
| Blocked accounts | GET /users/me/blocked、DELETE /users/:id/block | meta.total 为本人拉黑人数 |
| 分类及原因 | GET /reports/options | topics、reasons、userOnly、detailLimit，按应用设置。detailLimit 同时用于举报和客服详情，按 UTF-16 单元计数。后台「举报与反馈」可编辑 |
| Contact support | POST /feedback | Yofie 提交 topic，选填 content、contact。topic 为 Account、Purchase 或 Something else |
| Report | POST /reports | Yofie 固定 targetType=user，targetId 来自主页用户、私信对方或房主用户 ID。禁止提交房间、会话 ID 或本人 ID。reason 取 reasons 中的原文，detail 可选 |
| Reports & support | GET /reports/history?page=1&pageSize=20 | 本人举报和反馈合并，按创建时间及编号倒序，meta 有 total、page、pageSize、totalPages。每页最多 100 条 |
| Manage voice introduction | PUT、DELETE /users/me/voice-intro | 沿用个人资料模块 |
| Sign out | POST /auth/logout | 退出当前会话 |
| Delete account | DELETE /users/me | 请求体 confirm 为布尔值 true，注销全部设备 |

Yofie 的 content 和 detail 限制为 500 个 UTF-16 单元。举报原因支持 Harassment、Objectionable content、Hate or threats、Spam or impersonation、Underage user。客户端提交原始选项 Something else，历史中可显示 Other。提交举报不会自动拉黑，拉黑使用 PUT /users/:id/block。

历史项包含 id、kind、topic、reason、detail、targetType、targetId、targetName、status、result、createdAt、updatedAt。kind 为 feedback 或 report，status 为 pending、resolved 或 dismissed。result 是后台面向提交人的处理结果。目标昵称按当前可用用户读取，注销后目标信息为空。匿名反馈不进入任何个人历史。GET /reports 继续只列举报。

用户注销会移除本人提交的工单、私信发送记录、收藏、黑名单、好友申请、录音、通知偏好和装备库存，退出所在房间或结束本人主持的房间。被举报人自行注销后保留其他人提交的记录，清空目标用户 ID。交易关联账号保留去除个人资料后的账本及订单。

## 按应用设置的扩展规则

管理后台在对应应用的功能规则页保存扩展规则。仅应用管理员可操作，保存后按下一次请求生效。过期表单返回 409。GET /bootstrap 新增 options，功能开关及原有权限仍以 features、rules 和登录状态为准。扩展规则有独立版本，不能只按应用 revision 缓存。

- 语聊房间使用 room_mic。limit 只决定新房间的麦位上限，0 表示无固定麦位，实时语音开启时不能设为 0。已有房间保留原上限。固定麦位房的 muted 决定房主初次入房及成员上麦时是否静音，默认开启。textLimit 为 1 至 500，reactions 最多 32 项，空数组关闭表情互动。
- 房间返回 roomKind，可为 standard、mine-party 或 pool-master。普通房创建、改名或修改 settings 都不能切换玩法。旧房间通过历史状态或原主题识别，修改主题时保存类型。
- 资料使用 profile_options。voiceIntro、recordings 默认均开启，受媒体功能约束。关闭后保留历史数据，停止对应发布和对外展示。媒体同时用于两种用途时按仍开启的有效用途判断。注册必填语音介绍时须先解除必填。仅开启介绍时，语音发现列表以介绍筛选。
- GET /users?favoritesOnly=true 与 /social 同名接口按当前用户的收藏关系分页，不依赖媒体。withVoice=true 继续使用原语音卡片协议。
- 资料模块的 guestPreview 默认关闭。仅当 guestReadOnly 和 guestPreview 均开启且身份仍为游客时，GET /users/me 返回 guestPreview=true。新游客用户名为 guest_ 加随机字符。客户端按 pendingSteps 用 POST /onboarding/draft 仅提交 revision 和 ageConfirmed，按需确认协议。账号、协议、举报和反馈按原有模块规则校验。绑定邮箱后恢复正式注册要求。
- GET /bootstrap 的 options.guestPermissions 为当前应用启用的游客能力编号。仅在上述游客模式下使用，不能按数组非空推断身份。空数组不开放可选业务。该模式不叠加旧版额外权限。权限在下一次请求时校验，拒绝未授权操作时返回 403 和 GUEST_BIND_REQUIRED。完整目录与新增能力步骤见 [游客权限接入](guest-permissions.md)。
- 只读游客例外默认全部关闭。guestFavorites 放行 PUT 和 DELETE /users/:id/favorite 及 /social 下的同名操作，guestRecommendations 放行 POST /places/recommendations，guestTicket 放行 POST /realtime/ticket。均不绕过模块和注册引导校验。
- 地点使用 place_options。ratings 从 Disliked、Okay、Liked、Favorite 中选取允许新增的等级，空数组禁止新增评价。旧评价保留，仍可清除。切换 places 分享范围时，历史公开清单、笔记、地点状态及相关媒体按当前范围读取。friends 要求双向关注，private 限本人，恢复后原记录仍在。原有拉黑、清单成员和资料权限继续生效。
- 游戏奖励由管理员在 game_rewards 中分别为侦探和海洋游戏选择本应用在售头像框、分数和天数，也可以关闭。未配置或选择兼容模式时继续使用商城排序首位。指定商品下架后停止发放，不自动切换。已发放的订单和背包权益保留，不重复发奖。

个人资料规则中的 voiceTag 默认关闭。开启后，includeVoices=true 或 withVoice=true 的用户和好友列表返回 voiceTag，取用户 interests 中仍在当前应用注册标签配置里的第一项，无匹配返回 null。关闭时省略字段，列表不返回原始 attributes。
