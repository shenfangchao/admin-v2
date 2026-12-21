# V2 媒体存储

应用启动时按 NODE_ENV 选择存储。开发与生产均使用 HTTPS，上传时强制对象私有，服务端鉴权后才读取。客户端继续使用 /api/v2/media/{id}/content，管理后台继续使用 /admin/files/{appId}/{id}。不要将密钥或对象地址下发给客户端。

| 环境 | 配置前缀 | 文件位置 |
| --- | --- | --- |
| development | DEV_OSS_ | admin-v2/dev/公开应用编号/内部应用编号/类型/随机文件名 |
| production | OSS_ | admin-v2/prod/公开应用编号/内部应用编号/类型/随机文件名 |
| test | 无 | 本机 .local/admin-v2/test/，自动化测试不访问云端 |

每个前缀分别接 ENDPOINT、BUCKET、ACCESS_KEY_ID、ACCESS_KEY_SECRET。参考 .env.example。使用阿里云区域 HTTPS Endpoint。当前开发机的 .env 保存了从 V1 复制的四个开发配置值，V2 独立运行。若轮换密钥，需要同步更新。部署包不包含 .env，生产配置需由运行环境注入。建议为正式环境分配仅限 admin-v2/prod/ 的独立凭证，允许读取、上传、设置私有对象权限与删除。目录隔离由服务端强制执行，共用凭证本身不提供独立的云端授权边界。

头像、图片、视频、语音分别归入 avatars、images、videos、audios。同应用重复文件按 SHA-256 复用首次上传的对象。保留原上传规则与单文件 8 MiB 限制，音视频需在应用的媒体功能规则中开启。上传失败返回错误，不自动回退数据库。删除业务引用后，仍在媒体库的文件继续保留。删除最后一条媒体记录时在同一事务中登记清理任务，提交后清理 OSS。服务每分钟检查一次队列，失败五分钟后重试。上传中断或业务回滚的对象在一小时后进入清理。查询 MediaCleanup 可检查积压。

## 历史文件

先执行现有数据库迁移流程 npm run db:migrate。历史 MediaBlob.data 可继续读取。以下命令在含开发工具的源码目录执行，第一条只统计，第二条处理当前开发库。

```sh
npm run media:migrate-oss
npm run media:migrate-oss -- --apply
```

正式环境需另外显式指定 --production。迁移逐文件校验数据库内容、上传并回读核验 SHA-256，成功后在事务内保留 objectKey 并置空 data。中途失败可重跑。备份及恢复须同时考虑 MySQL 和对应 OSS 前缀，避免仅恢复数据库造成对象缺失。不要将正式库的对象路径直接复制到开发环境。
