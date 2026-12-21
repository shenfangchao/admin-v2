# 02　关系、通信与在线状态

## 1. 用两条有向边表示好友

只要设计一张 user_follows 表即可得到关注、粉丝和好友三个视图。一个方向只允许存在一条记录。查 A 的关注时限定 follower_id=A，查粉丝时限定 following_id=A，查好友时自连接反向边。UserInteraction 的喜欢、收藏和好友申请不会单独授予通信权。

| A→B | B→A | 任一方向拉黑 | 对 A 显示 | 普通私信及视频 |
|---|---|---|---|---|
| 无 | 无 | 无 | 无关系或申请中 | 禁止 |
| 有 | 无 | 无 | 已关注 | 禁止 |
| 无 | 有 | 无 | 对方关注了你 | 禁止 |
| 有 | 有 | 无 | 互关好友 | 双方有效且对应模块已开时允许 |
| 任意 | 任意 | 有 | 拉黑或不可见 | 禁止，即使遗留了两条关注 |

**唯一入口 canContact(appId,A,B)**　先判 A≠B、同应用两位用户均 active 且 deleted_at 为空，再检查两个方向均无拉黑和双向边计数等于 2。视频还要检查设备、用户策略及通话状态。后台不能只依赖下拉框过滤。

```sql
SELECT COUNT(*) AS directions
FROM user_follows f
WHERE f.app_id=? AND
 ((f.follower_id=? AND f.following_id=?) OR (f.follower_id=? AND f.following_id=?));
```

按 appId、A、B、B、A 的顺序绑定。若没有方向唯一约束，计数为 2 不能保证互关。

### 模式和申请状态机

| 模式 | PUT /users/:id/follow | POST /users/:id/requests | DELETE /users/:id/follow |
|---|---|---|---|
| request | 拒绝 | 发起申请，接受时建双向关注 | 已移除本人关注时一并移除反方向 |
| follow | 允许 | 禁止新发和接受，旧申请仍可清理 | 只删本人方向 |
| hybrid | 允许 | 允许，互关时自动完成待处理申请 | 只删本人方向 |

历史 open 解析为 hybrid。用户在 /users/me/requests/:id 后选择 accept、reject 或 cancel。相同社交路由还注册在 /social。切换模式不批量改写关系。

```text
发起申请(sender,recipient,message)
  拒绝自己，留言最多 500 字
  BEGIN，按 ID 升序锁双方并校验拉黑
  pendingKey = sort(sender,recipient).join(":")
  查 (appId,pendingKey)
  同向存在 → 返回原申请，HTTP 200
  反向存在 → 409 INCOMING_REQUEST_EXISTS
  已经互关 → 409 ALREADY_CONNECTED
  写 pending，生成接收者通知和变更事件
  COMMIT → HTTP 201

处理申请(id,action)
  申请须属于当前应用；cancel 仅发送人可用，accept/reject 仅接收人可用
  锁双方再重读申请；同一终态重试返回原结果，其他终态冲突返回 409
  accept → 再查拉黑，插入两条关注，已有方向跳过
  更新 status 为 accepted / declined / cancelled，pendingKey 置 NULL
  同事务处理结果通知和事件，提交后对在线用户发布
```

**竞争样例**　A 和 B 同时互相申请时锁顺序相同，后者重新读取同一 pendingKey，最多一条待处理申请。如果接受申请同时拉黑，最后状态应当为无关注、无待处理申请、不可通话。拉黑事务移除双向关注、撤销 pending、结束未结束通话并处理冲突房间成员；解封只移除拉黑记录。后台直接新增好友允许补齐缺失方向，删除申请历史不反向撤销关系。

## 2. 私信的完整写入算法

| 入口 | 请求 | 主要行为 |
|---|---|---|
| POST /conversations | userId，attributes 可选 | 先查好友，复用双方已有的双人会话，否则创建会话及两条成员记录 |
| GET /conversations | includeState 可选 | 当前成员的会话列表及最近消息、个人已读和未读状态 |
| POST /conversations/:id/messages | type、body、externalId 及类型对应字段 | 新增 201，成功重试 200 |
| GET /conversations/:id/messages | before、after、recent、markRead 等 | 校验成员资格，应用个人清空边界和游标 |
| DELETE /conversations/:id | 当前用户身份 | 仅隐藏自己的会话 |
| POST /conversations/:id/clear、restore、read | 会话编号 | 清空可见历史、恢复入口、推进已读分别处理 |

普通双人会话外部键使用 direct: 加两个排序后用冒号拼接的用户 ID。唯一范围为当前应用。前置查重只能减少查询成本，创建分支仍应在事务内锁双方、复核权限并 upsert。请求必须从令牌取发送人，拒绝客户端冒充其他用户。

**消息输入约束**

| type | 必要值 | 附加限制 |
|---|---|---|
| text | body | 去首尾空格后 1～5,000 字 |
| image | mediaId | MIME 必须是 image 类型 |
| video、voice | mediaId、duration | MIME 分别为 video、audio；时长为有限数字且大于 0、不超过 3,600 秒 |
| sticker | stickerId | 非空，原始长度最多 128 |
| location | location.latitude、longitude | 纬度绝对值 ≤90，经度 ≤180，label 可选且最多 256 字 |

```json
{"type":"text","body":"今晚见","externalId":"ios-msg-f7ab91","attributes":{"language":"zh-CN"}}
```

```text
sendDirect(ctx,conversationId,input)
  清洗 type、body 和 attributes，删掉客户端提供的 __socialMessage
  递归按键排序对象，保留数组顺序，计算 {type,body,payload,attributes} 的 SHA-256
  BEGIN
    校验会话未删除、当前成员存在、恰有两人
    固定顺序锁定双方用户，重查拉黑和好友关系，再锁会话
    若有 externalId，在 (appId, externalId) 下查旧记录
      不同发送人或会话 → 400
      显式传 type 且摘要不同 → 409 MESSAGE_REQUEST_REUSED
      否则返回已有消息，不重复写入和通知
    核验媒体为本应用当前用户拥有、有效且 MIME 匹配的记录
    构造服务端载荷 __socialMessage = {type,payload,digest}
    sentAt = max(当前毫秒, 会话上次发送毫秒+1, 双方最大清空毫秒+1)
    插入 DirectMessage，更新 Conversation.lastMessageAt 和发送方 lastReadAt
    暂存变更事件
  COMMIT，发布变更，返回消息
```

兼容细节：externalId 最长 191。传空或省略时不能依赖请求去重。省略 type 的老请求按文本处理，重复编号在会话和发送方匹配时可直接返回旧消息，即使正文已经变化。新客户端统一显式传 type 和稳定 externalId。若设计全新协议，可将两字段都设为必填并对所有重放检查摘要。

**同毫秒测试**　用户在毫秒 100 清空会话，上一条消息也是 100，即使服务器时钟值未前进，新消息也要写为 101。清空只对本人起效。消息游标使用 Base64URL(JSON([UTC 时间字符串,消息编号]))，向后取数按 sentAt 大于游标时间或同时间且 id 更大，向前相反。兼容仅携带时间的旧游标。历史翻页不应推进已读；主动同步可传 markRead=false。

## 3. 群聊与成员边界

1. POST /groups 提交 name、memberIds、requestId，可选 color、avatarId 和 expectedPrice。名称 1～60 字，颜色为 # 后六位十六进制。invite 模式至少邀请两位不同好友，open 模式可空组建群。去重后排除创建者。受邀者须与邀请人互关，不能与相关成员有拉黑冲突。
2. 锁所有参与用户，走统一收费事务，再写 ChatGroup 和创建者、受邀者的成员行。重试返回已有 groupId。群主按加入顺序确定，退出后由下一名成员接任，最后一人退出时删除群。
3. POST /groups/:id/members 只插入新增成员。锁群后设置 joinedSeq=readSeq=当前 lastSeq。例：入群时 lastSeq=42，新成员收到第 43 条后未读为 1，不能看到前 42 条。重入时重新建立边界。
4. POST /groups/:id/messages 使用 externalId，兼容 messageId，非空且长度 ≤128。text、mediaId、placeId、listId 只选一项。先检查所分享对象能否被分享。摘要为 SHA256(JSON([kind,内容]))。锁群后用 (groupId,senderId,externalId) 查重。相同请求返回原消息，变更内容或旧消息在重入边界之前则拒绝。
5. 取得 seq=lastSeq+1，更新群主表并插入消息，唯一键 (groupId,seq) 防止重复序号。两个动作必须同事务。删除旧消息后不要重排 seq。
6. GET /groups/:id/messages 中 afterSeq 与 beforeSeq 互斥。增量按 seq 升序查大于 max(joinedSeq,afterSeq) 的消息；历史向前按倒序取数。POST /groups/:id/read 取 max(旧 readSeq,合法目标 seq)，不得超过群末尾。后台代发先校验用户仍在群内。

## 4. 语聊房和漂流瓶

**语聊房**　创建房间要求 rules.rooms=user 或管理员入口。name 不能为空，付费时 price 必须是正数。scheduledAt 表达计划时间。预约使用 PUT /rooms/:id/reservation，进房使用 PUT /rooms/:id/membership，分别用 DELETE 取消和离开。主持、举手、发言者、房间成员及预约为不同状态。更新时锁定房间及涉及的用户，核对房主、活动状态和当前席位。房主不能被普通移除。后台新增房间成员排除现有席位，新增预约只排除有效预约，允许恢复已取消记录。

付费房间在预约和进房两条路径共享 RoomAccessPass(appId,roomId,userId)。免费或房主直接通过。先生成候选 passId 并按唯一键 upsert，返回 ID 不等于候选 ID 表示已付。首次创建时才扣费并记流水。余额不足必须连通行证一起回滚。应测试“预约→取消→重新预约→进房”不会对同一通行证重复扣款。

**漂流瓶**　AppSetting.bottle_rules 定义时区和配额，缺省 UTC、每天投 5 个、捞 10 个、正文 1,000 字。requestId 限 8～64 个字母、数字、下划线、短横线。打捞按 floating、pickerId 为空做条件更新；更新失败不能把同一瓶分给第二人。专用回复写入关联会话，语音 1～60 秒。启用首轮限制时，awaitingPicker 只许捞取者回，awaitingOwner 只许瓶主回，双方有过回应后为 open。清空聊天记录不重置资格。旧会话缺状态时按双方实际回复推导。普通私信入口仍检查好友，不能仅靠知道漂流瓶会话编号绕过。

## 5. 视频通话状态表

调用顺序为 POST /calls/heartbeat、GET /calls/availability/:userId、POST /calls、对方接听、双方分别取 RTC token、持续心跳、结束。业务模块 calls、互关关系、双方账号和会话、Agora 配置及 video_calls 策略都要通过。策略值包含 off、selected 和 all。selected 使用 userIds 白名单。没有策略记录时策略默认 all，仍要求 RTC 配置有效。

| 当前状态 | 触发条件 | 结果 |
|---|---|---|
| 无 | callerId 与 requestId 防重；calleeId 和 requestId 为 UUID，不能呼叫自己；检查在线、忙线 | ringing，保存双方 sessionId |
| ringing | 接收方调用 accept，重验会话、策略、好友 | accepted，写 acceptedAt 和双方 seenAt |
| ringing | 主叫 cancel / 被叫 reject | cancelled / rejected，写 endedAt |
| ringing | 达到 60 秒响铃上限 | 检查时更新为 missed |
| accepted | 任一方 end | ended |
| accepted | 心跳超过 20 秒 | 检查时更新为 disconnected |
| 进行中 | 取消互关或拉黑 | 结束通话，禁止继续接听或签发凭证 |
| 已结束 | 迟来的接听、签发或冲突动作 | 返回冲突；同终态的重复结束动作可直接返回 |

VideoPresence 可达窗口为 12 秒。**重建建议**让前台客户端约每 5 秒更新一次心跳，按实际负载调整。互拨时先按编号锁双方，再查是否已有活跃通话。接听、挂断和超时处理锁同一通话行，先检查结束标记，禁止覆盖终态。POST /calls/:id/token 只有已接通会话能获取，返回 agoraAppId、channelName、uid、token、expiresIn，当前有效期 300 秒。服务端负责信令与签发，媒体走 RTC。停止续签不能立即使已经发出的所有凭证失效。

## 6. 从事务到设备

### WebSocket

```js
// request 为注入应用头和用户令牌的客户端 HTTP 方法，返回解包后的 data。
const grant = await request('POST', '/realtime/ticket', {deviceId:'ios-001'})
const socket = new WebSocket(wsOrigin + grant.path, 'rt.' + grant.ticket)
socket.onmessage = async event => {
  const change = JSON.parse(event.data)
  await scheduleResync(change.type, change.data)
  socket.send(JSON.stringify({type:'ack', eventId:change.eventId, foreground:!document.hidden}))
}
```

票据 30 秒、一次性、按摘要保存，绑定 appId、userId、sessionId、deviceId。同设备同会话申请新票据时使旧票据失效。升级地址为 /api/v2/realtime。握手从子协议读取 rt. 前缀和 43 字符令牌，取出即删除，再验证会话与当前功能。channels 从 direct、groups、friends、places、notifications 中选取。连接只接收 ack；业务写入仍走 HTTP。客户端未确认数达到 128 或缓冲超限时可用 1013 关闭，重连重新取票。

**提交边界**　事务内 stage 变更事件并持久化适用的推送任务，提交后 flush 在线事件。数据库回滚时丢弃该批事件。前台 ack 用于确认在线送达，不代表用户读过内容。重连后根据业务游标和 GET /realtime/unread 校准。票据表、在线连接和订阅均为进程内状态。多实例方案需要处理取票与升级落在不同节点、跨节点广播以及撤销会话传播。

### 站内通知与角标

每个接收人独立一条 Notification。系统群发在管理员事务内校验 UUID 批次、标题 100 字、正文 2,000 字、跳转目标和目标模块。选定用户去重后 1～1,000 人，若有无效用户整批拒绝。全员发送必须清空指定用户、二次确认并复核人数。每 500 条批量插入，AuditLog.id=batchId 防止重复提交。提交后再广播 notification.created。

GET /notifications 排除 dismissedAt 非空记录，开启签到时可能生成当日提醒。POST /notifications/batch 使用 {"action":"read","ids":["通知编号"]}，也支持 delete。每次去重后 1～200 个编号，WHERE 必带 appId 和当前接收人。read 写 readAt，delete 写 dismissedAt。计算角标只读数据，不调用可能创建新提醒的列表逻辑。

| 分量 | 计数方法 |
|---|---|
| direct | 普通双人会话中，排除隐藏、拉黑、已删除及本人发送，按清空边界和 lastReadAt 过滤 |
| groups | 当前群成员可见的 seq 大于 readSeq 的消息，排除本人、拉黑及失效发送者 |
| notifications | 当前用户 readAt 与 dismissedAt 均为空 |
| total | 三类计数相加，前端另尊重用户角标显示偏好 |

### 推送任务

POST /push/devices/register 绑定设备，PUT /push/preferences 更新偏好，注销设备使用 /push/devices/unregister。后台和用户端应分别管理应用通道配置与个人偏好。设备密钥只在服务端解密。任务消费遵循以下顺序。

1. onListen 后启动轮询。当前每 1.5 秒检查一次，off 和测试环境不自动投递。
2. 查到期的 pending、retry 或租约已过期的 sending。条件更新为 sending，写随机 lease、尝试次数加一、dueAt 推后 60 秒。并发更新只有一方成功。
3. 发送前重查账号、会话、设备、用户偏好、目标可见性和前台确认。APNs 返回 200 记录成功，失效设备按原因失效处理。临时错误重试，上限四次。普通退避按 30 秒乘 2 的尝试次幂增长，服务端 5xx 分支等待 15 分钟。
4. 完成更新必须匹配原 lease 且状态为 sending。若投递后进程崩溃，可能再次投递，客户端按事件或业务编号去重。
