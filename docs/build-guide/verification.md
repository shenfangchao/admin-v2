# 从空库到交付验收

验收分三层。第一层验证交付文件可建库，第二层让你实现的服务回答真实 HTTP 请求，第三层在隔离环境制造并发和中断。随包脚本只覆盖第二层的核心路径。下文的故障实验是给重建团队的测试设计。

## 1. 建立基线

按总览任选 SQL 或迁移初始化独立数据库。连接目标应为空白测试库，禁止在日常开发库和线上库执行。以下查询各自返回一行。使用给定结构时预期为 87、796、342、188，索引按表名和索引名计数，含主键。

```sql
SELECT COUNT(*) FROM information_schema.tables
 WHERE table_schema=DATABASE() AND table_name <> '_prisma_migrations';
SELECT COUNT(*) FROM information_schema.columns
 WHERE table_schema=DATABASE() AND table_name <> '_prisma_migrations';
SELECT COUNT(DISTINCT table_name,index_name) FROM information_schema.statistics
 WHERE table_schema=DATABASE() AND table_name <> '_prisma_migrations';
SELECT COUNT(*) FROM information_schema.referential_constraints
 WHERE constraint_schema=DATABASE();
```

在 build-guide 目录生成并导入一次 seed.sql。若已按总览操作，跳过初始化。确认 App 有两条、两个应用的 publicId 不同、AppKey 没有明文。用 demo.env 中的管理员登录本地后台，在同一个浏览器窗口切换两个应用，应看到不同的关系规则。

## 2. 黑盒验收

使用支持 --env-file 和 fetch 的 Node 版本，例如 Node 24。在另一个终端启动你实现的服务，监听 127.0.0.1:33990，连接上一步的测试库，关闭真实外部投递。在 build-guide 目录执行下列命令。脚本不依赖服务端源码或 npm 包。

```sh
node --env-file=local-demo/demo.env acceptance.mjs
node --env-file=local-demo/demo.env acceptance.mjs --race
```

默认输出「验收通过，共 30 次请求。」并发版为 33 次。修改端口时设置 BASE_URL，例如 `http://127.0.0.1:33991/api/v2/`，必须保留尾斜杠。脚本仅允许本机 HTTP 和 demo-A、demo-B 前缀应用。每次运行都新增 4 个测试用户及关联业务记录，不自动清库。拒绝重定向，单请求超时 10 秒。

| 请求顺序（默认版） | 动作 | 必须通过的断言或复核 |
|---|---|---|
| 1–2 | 两次 bootstrap | A 返回 hybrid，B 返回 request |
| 3–7 | A 注册三人，B 复用相同邮箱注册，A 的令牌访问 B | 四次 201 且生成令牌，跨应用 401 |
| 8–13 | 完成引导、单向关注、尝试会话、互关、好友验证、开启会话 | 单向 403，互关后好友列表包含 Bob，创建 201 |
| 14–17 | 私信、新请求重放、改正文、查历史 | 201、200 同 ID、409、只一条 |
| 18–23 | Carol 接受申请，同编号建群两次，重复群消息 | 群 ID 相同，重复写入返回 200 |
| 24–26 | 取消关注后再发、再读 | 新发 403，原历史仍可读 |
| 27–30 | 刷新、重复刷新、旧访问令牌、新访问令牌 | 200、401、401、200，用户 ID 不变 |

并发版在取消关注前对同一条新消息发两次 POST，再从接收方读取一次历史，要求两个 ID 相同且历史只包含一条该 ID 的记录。它能验证一次并发执行结果，不能证明任意负载下都不会出错。

## 3. 数据库复核

以下 SQL 只读。先用公开编号解析内部 ID，在同一连接中设置 @app。空结果代表没有发现所列异常，测试前须先确认相关业务确实有数据。

```sql
SET @app = (SELECT id FROM App WHERE publicId='替换为APP_ID_A');
SELECT @app, COUNT(*) AS users_in_app FROM User WHERE appId=@app;

-- 关注的两端必须在同一个应用。
SELECT f.id FROM user_follows f
LEFT JOIN User a ON a.id=f.follower_id AND a.appId=f.app_id
LEFT JOIN User b ON b.id=f.following_id AND b.appId=f.app_id
WHERE f.app_id=@app AND (a.id IS NULL OR b.id IS NULL OR a.id=b.id);

-- 私信业务编号不可重复。
SELECT external_id, COUNT(*) FROM direct_messages
WHERE app_id=@app AND external_id IS NOT NULL
GROUP BY external_id HAVING COUNT(*)>1;

-- 每一笔付费成功都应有同用户、同资源且金额相反的流水。
SELECT u.id, u.result_id, u.price, t.amount FROM business_usages u
LEFT JOIN wallet_transactions t ON t.id=u.transaction_id
WHERE u.app_id=@app AND u.outcome='paid' AND
 (t.id IS NULL OR t.app_id<>u.app_id OR t.user_id<>u.user_id
  OR NOT (t.reference_id <=> u.result_id) OR t.amount<>-u.price
  OR t.currency<>'COIN' OR t.type<>'business_fee');

-- 同一购买交易的正流水应至多一条。
SELECT JSON_UNQUOTE(JSON_EXTRACT(metadata,'$.transactionId')) AS txn, COUNT(*)
FROM wallet_transactions WHERE app_id=@app AND type='purchase'
GROUP BY txn HAVING COUNT(*)>1;
```

## 4. 手工与故障验收矩阵

每次用一套新数据，记录请求编号、用户、应用、HTTP 状态、前后行数与实际观察。涉及删除的实验只能使用可丢弃数据。

| 准备与操作 | 正确结果 | 出错时先查 |
|---|---|---|
| 同一应用两个页面以相同 revision 发布不同配置 | 仅一份更新成功，旧表单冲突，配置快照与当前版本一致 | 版本检查是否在行锁内 |
| 子管理员打开编辑页后撤销其权限再提交 | 写入失败，数据不变 | POST 是否重新验证成员及动作 |
| 创建 31 条记录，每页 10 条，只在最后一条加入唯一关键词 | 从第一页能筛出该记录，total=1，清空筛选后共 4 页 | 是否先 LIMIT，count 是否漏条件 |
| 群聊和语聊房尝试重复加人，伪造非成员 ID 发言 | 候选列表排除已加入者，直接提交无效身份也失败 | 查询与表单处理是否共用成员范围 |
| 发两条群消息后加入，退出后重进 | 不得获取早于本次加入边界的消息与附件 | joinedSeq 及媒体代理授权 |
| 互关后拉黑，在旧窗口发信、呼叫 | 均被拒绝 | 是否仅在创建会话时检查关系 |
| 相同内容在 A 上传两次，再在 B 上传一次 | A 两个逻辑文件共享物理对象，B 单独存放 | Blob 唯一键和路径前缀 |
| 预览地点重置后新增笔记，使用旧 token | 409 RESET_CHANGED，新笔记仍在 | 是否在锁内重算计划 |
| 两次报价都为 0，并发争最后一次免费建群 | 一个免费，一个改价冲突，无意外扣币 | 免费次数是否在锁内重算 |
| 扣款后模拟写资源失败 | 余额、流水、成功使用记录、资源一起回滚 | 是否所有仓储都用同一事务连接 |
| 投递中断，旧工作进程在租约失效后报成功 | 旧租约不能覆盖新工作进程结果 | 条件更新的 lease 和状态 |
| 数据库不可用、恢复连接 | live 保持存活，ready 暂时 503 后恢复 | 探针是否实际查询目标库 |

## 5. 交接时如何使用样本

coverage.json 的每一行含 method、path、exampleStatuses。空数组表示没有随包响应示例。先按方法和路径定位，再用样本中的 status 找成功或失败分支。保留请求字段名、状态码、可空性和金额类型，替换 UUID、日期、令牌和上传内容。样本中的数组可能已截断，不能把数组长度当成分页总数。

**本版核验范围**　参考服务在一次性 MySQL 实例执行 6 个迁移并通过原工程 10 项测试。另一空库直接导入 schema.sql 和初始化数据。独立 HTTP 脚本在参考服务的隔离测试实例通过普通和并发两种模式。原工程测试不随包分发。未对真实 OSS、短信、Apple 购买、APNs、音视频双端和生产部署做联调。建议交付时附上新实现自己的数据库检查结果、失败用例报告和未覆盖接口列表。
