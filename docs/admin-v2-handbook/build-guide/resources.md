# 媒体、内容、地点与互动

先实现一条最小路径。Alice 上传一张相片，拿返回的 id 发动态，Bob 读取动态和图片。再把图片挂到 Alice 的私密笔记，撤销公开引用，检查 Bob 的旧地址能否继续读取。这个例子需要区分三件事：对象存储中的字节、用户持有的文件记录、业务对象授予的读权限。

## 1. 从 multipart 到可授权的文件

```sh
curl -sS "${BASE_URL%/}/media/upload?category=content" \
  -H "X-App-Id: $APP_ID_A" -H "X-App-Key: $APP_KEY_A" \
  -H "Authorization: Bearer $ACCESS_TOKEN" -F 'file=@photo.jpg'
```

此处 BASE_URL 指向 /api/v2/，ACCESS_TOKEN 为登录返回的访问令牌。表单字段为 file，category 在查询串，枚举 content、avatar、message。普通文件上限 8 MiB，后台多图表单 pictures 最多 6 张、总计 30 MiB，分别检查请求与单文件限制。按字节特征判断 JPEG、PNG、WebP，音视频规则开启时还可接收 MP4、M4A、WAV。拒绝空文件、截断流、不支持的类型。返回逻辑记录的 id、mime、size、shared、createdAt，客户端保存 id。

| 对象 | 职责 | 并发与删除 |
|---|---|---|
| MediaBlob | 存储散列、对象路径或旧二进制 | 应用内按 hash 复用，同一文件跨应用各一份 |
| Media | 保存 owner、shared、用途与元数据 | 每次上传创建独立业务 ID，禁止用 hash 充当访问凭证 |
| ContentMedia 等关联 | 说明哪条内容引用哪个文件 | 删关联时先检查其他来源，包括头像、清单、消息 |
| MediaCleanup | 记录待处理对象路径与下次执行时间 | 与主事务分开记录上传意图，使回滚后仍能发现孤儿对象 |

开发使用 DEV_OSS_*，正式使用 OSS_*。分别提供 endpoint、bucket、访问密钥，私有对象走 HTTPS。测试环境使用本地替身。路径为 `admin-v2/{dev或prod}/{应用公开ID}/{应用内部ID}/{avatars或images或videos或audios}/{UUID}.扩展名`。同一应用相同字节第一次上传决定物理路径，后续不同用途可复用，不能从目录推断权限。

```text
在入口限制大小并计算 SHA256(bytes)
开启数据库事务
  按 (appId,hash) upsert 并锁定 Blob
  若没有可复用的 objectKey
    生成全新路径，在独立连接写下次执行时间为一小时后的清理任务
    PUT 对象，携带 Content-MD5、私有读写、禁止覆盖
    更新 Blob.objectKey 并清空旧 data，移除本次待清理任务
  创建 Media，绑定 ownerId 和 Blob
提交后返回 Media.id
```

**故障演练**　在 PUT 成功后、提交前制造数据库错误。客户端看不到文件，清理记录仍存在。扫描器每 60 秒取最多 30 条到期任务，核对应用路径和 Blob 引用。有引用时保留对象，处理失败约 5 分钟后重试。重建建议为外部 PUT 设置超时，给独立写任务的连接预留容量，避免所有连接都在等待额外连接。

### 按引用授权和分段读取

GET /media/:id 取描述，GET /media/:id/content 取字节。先限定应用及未删除状态，再判断 owner、共享标志或启用模块提供的引用。示例包括有效头像、已发布公开清单封面、允许读取的内容、本人参与的私信、当前群成员可读且 seq 大于 joinedSeq 的群消息。禁止只校验文件 ID。被拒绝时按未找到处理。重建建议做引用并集测试，排除同一文件被另一条公开业务引用的情况。

1. 无 Range 返回完整对象。单区间接受 bytes=0-99、bytes=100-、bytes=-50。长度 1000 时分别返回 0–99、100–999、950–999。
2. 末端截到 size-1。起点超过末端、多区间或格式错误走 416。成功分段为 206，Content-Range 例如 `bytes 0-99/1000`，长度为 end-start+1。
3. 有 objectKey 时从对象存储读指定区间，旧库用 SUBSTRING(data,start+1,length)，注意 SQL 从 1 开始。后台删除仍被头像使用的文件可返回 409。仅在没有其他逻辑引用时回收物理文件。

## 2. 内容发布与发现

POST /contents 示例。替换 mediaIds 中的值。当前用户由令牌决定。

```json
{"kind":"post","title":"河边散步","body":"从东门出发","visibility":"public","mediaIds":["上传返回的ID"],"schemaVersion":1,"attributes":{}}
```

1. kind 去空白且必填，拒绝 geo_note。用应用、content、kind、schemaVersion 查扩展字段定义并验证 attributes。文件批量查当前应用、未删除且本人所有或 shared，命中数须等于传入数。
2. 事务创建 Content 与有序媒体关联。列表查询限定 appId、published、deletedAt 为空、public、排除 geo_note 和拉黑作者。kind、videoKind、authorId 继续收窄，q 对标题、摘要和正文做 OR。先过滤再按 publishedAt、id 倒序分页，total 复用过滤条件。
3. 批量取作者、有效评论及评论作者，按 ID 映射组装。付费条目的列表投影为 body 和 bodyJson 置 null、attributes 置空对象。详情与解锁走独立权限判断。测试时同时检查正文、媒体直链和搜索摘要，防止只在 UI 上遮挡。
4. DiscoverItem 作为发现、活动和地点等条目来源。geo_place 归地点，event、activity 归活动。不要把地点笔记随普通动态查询出来，否则会绕过地点的社交可见性。

## 3. 地点、清单和笔记如何关联

```text
DiscoverItem(kind=geo_place) ← UserPlace → User
         ↑                         ↓ 可选 listId
    PlaceListItem(position) → PlaceList ← 清单成员与邀请
         ↑ 同一地点也可被多张清单收录
Content(kind=geo_note) → PlaceNote(placeId, listId?, visitStatus, rating)
```

后台「地点用户」对应用户与地点的关系，记录到访等个人状态。同一地点可以有很多访问者，同一用户还可以写多篇笔记。运营界面把地点、清单、笔记、地点用户和重置设置放在同一模块的标签页，所有操作保留当前应用上下文。

### 创建清单和写笔记

```json
{"title":"周末路线","visibility":"private","placeIds":["地点A","地点B","地点A"],"requestId":"weekend-00001","expectedPrice":0}
```

POST /lists 将 placeIds 保序去重，最多 100 个，验证每项属于本应用且已发布。先锁用户，按计费章节处理 create_place_list。摘要输入为整理后的清单字段与 ids。写入清单及 position 从 0 开始的明细。示例只有报价为 0 才能成功。清单公开性为 private 或 public。读时检查有效所有者、发布状态和拉黑，再允许所有者、公开访问或已接受邀请的成员。能读不等于能修改。移除明细时清理原清单与该地点对应的 UserPlace.listId 和 PlaceNote.listId，其他清单不受影响。

```json
{"placeId":"地点A","listId":"上一步返回的清单ID","status":"Visited","rating":"Liked","text":"东门有停车位","mediaIds":[]}
```

POST /notes 的 status 仅接受 Visited、Want to try。仅到访后可评价，选择 Disliked、Okay、Liked、Favorite。正文去空白后最多 5000 字，文字与媒体至少之一存在。最多 7 个不重复媒体，不能提交非空 images 链接数组。

在同一事务内验证地点、作者、文件和可选清单写权限，必要时加入清单，写 Content、PlaceNote 和媒体关联。Visited 更新该用户的 UserPlace。第二篇笔记不应产生第二个用户地点关系。读取个人地点页时还要考虑 private、friends、all 及拉黑关系。测试邀请未接受、接受后、移除后与作者停用四种状态。

### 重置属于两次请求

GET /places/reset/preview 返回汇总及 token，响应 no-store。计划绑定应用、用户、会话、规则与相关数据。过期时间为当前毫秒加 300000，外层令牌拼接为 `expires + "." + sha256(summary.token + ":" + expires)`。重建建议用固定字段顺序序列化计划，包含具体行 ID 和修改版本，仅用数量无法发现等量替换。

POST /places/reset 提交 `{"confirm":true,"token":"预览返回的完整值"}`。顺序锁定活跃用户、place_reset 设置、清单收费规则及本人清单。重算计划，过期时间须为安全整数且在当前至未来五分钟内，摘要不匹配返回 409 RESET_CHANGED。通过后将计划内笔记标为 deleted 并写 deletedAt，删除本人 UserPlace 和计划内本人清单，再按规则生成非公开到访和私有清单。返回 visited、lists、removedNotes。任一步失败全部回滚。此操作与后台永久删除的范围不同。

## 4. 可扩展记录、预算和游戏

| 模块 | 实现步骤 | 必测边界 |
|---|---|---|
| /records | 解析 recordType、版本与 attributes，在当前应用按 record 组找活跃 ResourceSchema，用 Ajv 校验。没有定义时跳过，失败返回 ATTRIBUTE_SCHEMA_INVALID | 同名类型在另一个应用不继承规则，旧记录保留原版本 |
| /budgets、/expenses | 按应用、本人和名称维护预算，默认 Default、USD，金额非负。支出明细按用户过滤，汇总按货币分组 | 10 USD 加 20 EUR 应有两组。删除别人的支出失败 |
| 台球 | 使用 pool-master 区分游戏，按应用与 requestId 防重，结算检查 settledAt，成功一局的奖励路径为 100 分 | 同一结算重放不重复加分，按应用隔离排行榜 |
| 扫雷派对 | 以房间为锁粒度，读取 Room.settings._mineParty，校验当前参与者和回合，合并写回设置并结算分数 | 两人竞争同一步只能基于锁内最新局面处理，保留其他房间设置 |

**重建建议**　为每类记录各准备一个正常样本和错误样本。以步数为例，定义 attributes 为对象，steps 为必填且不小于 0 的整数。分别提交 0、-1、字符串和缺字段四个请求，核对数据库只出现符合验证器配置的行。游戏同样由服务端计算最终积分，不能直接采用客户端上传的总分。
