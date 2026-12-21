# Admin V2 · 通用应用服务

第五至第九阶段已接入本地服务，详见 [业务模块与本地验收](docs/business.md)。同一个 Fastify 实例提供 EJS 后台和客户端 API。已实现账号、注册引导、媒体、协议和举报反馈。详见 [第四阶段接口与后台操作](docs/accounts-api.md)。

[从空库实现服务端](docs/implementation.md) · [离线阅读](docs/Admin-V2-实现手册.html) · [交付压缩包](docs/admin-v2-handbook.zip) · [现有源码导读](docs/implementation-map.md) · [V2 路由索引](docs/routes.md)

## 本机日常启动

本机已经完成 MySQL 初始化。确认 MySQL 正在运行，根目录执行一次即可。

```sh
npm run dev
```

- [管理后台](http://127.0.0.1:3200/admin/) 和 [就绪检查](http://127.0.0.1:3200/health/ready) 共用端口。也支持 localhost，登录后保持使用同一主机名。默认仅本机可访问。
- 本机首位管理员凭据保存在 .local/admin_v2_dev.txt，建议转存到密码管理器。退出按钮撤销会话，登录有效期 8 小时。
- 创建应用后保存一次性显示的 App Key。服务只存摘要及辨识前缀，当前阶段没有找回或轮换页面。切换应用后旧表单需要刷新。
- 修改模板或样式后刷新浏览器。修改 TypeScript 后重启同一命令。启动不会迁移数据库或创建测试数据。使用 Ctrl+C 停止应用。

新环境须先按 [OSS 配置与历史迁移](docs/oss.md) 设置对应环境的私有存储。已配置的本机仍使用上述单条启动命令。

## 管理后台操作

1. 登录后在应用管理中选择已有应用，或创建应用并展开“选择初始功能”。账号首次登录或重新登录后需要先选择应用。
2. 在“功能配置”调整名称、语言和开关。24 项配置及依赖见 [功能目录](src/catalog.ts)。关闭功能保留原有规则。建群收费需要普通群聊和金币钱包，清单收费需要地点与清单和金币钱包。
3. 通过应用概览或模块管理页进入功能规则。在“导航设置”可更名、分组、排序、隐藏或恢复默认。隐藏只移除侧栏入口，应用概览仍可进入。禁用功能或撤销模块授权后，后台直接访问也会被拒绝。
4. 在“成员与权限”按邮箱添加或授权成员。对新账号设置 12 至 128 位初始密码，已有账号留空。修改与移除均须确认平台管理员密码。移除仅解除当前应用关系。
5. 在“操作审计”查看应用范围内的操作、请求号和变更详情。并发修改遇到 409 时重新打开页面复核最新内容。

| 角色 | 权限范围 |
| --- | --- |
| 平台管理员 | 全部应用、创建应用、成员授权及应用管理 |
| 应用管理员 | 当前授权应用的全部模块、配置发布、导航设置和审计 |
| 运营人员 | 查看和编辑授权模块的规则，可限制到指定模块 |
| 只读成员 | 查看授权模块和当前配置，无写权限 |

开启用户资料后可管理注册引导和用户，开启媒体资源、协议管理、举报与反馈后可从对应侧栏进入管理页。Apple 登录需要补充环境配置，短信仅限本机模拟。消息、支付、商城、地点等按应用功能开关开放。客户端凭证只标识应用，管理成员权限单独校验。

## 客户端接入

GET /api/v2/bootstrap 需要 X-App-Id 和 X-App-Key。在 zsh 中可以交互输入。

```sh
read 'app_id?App ID '
read -s 'app_key?App Key '
echo
curl -sS http://127.0.0.1:3200/api/v2/bootstrap -H "X-App-Id: $app_id" -H "X-App-Key: $app_key"
unset app_key
```

成功返回 data 下的 publicId、name、locale、revision、features、rules 及 meta.requestId。缺少凭证返回 401，应用停用、密钥过期、撤销或配错应用返回 403。后台 Cookie 无法代替应用凭证。

GET /api/v2/features/:key 使用同样的应用凭证。已开启时 data 包含 key、value、revision，未知或未开启时返回 403。成员授权与菜单显示不会改变 APP 客户端的权限。

## 新环境初始化

1. 使用 Node.js 24 和 MySQL。创建空库 admin_v2_dev、admin_v2_test 和对应同名的本机专用账号。每个账号只操作自己的库。
2. 参考 .env.example 配置 .env。测试配置另存 .env.test，NODE_ENV 设为 test，DATABASE_URL 中用户名、密码、库名均替换为测试值。密码特殊字符须 URL 编码。两个文件设为仅当前用户可读。
3. 执行以下命令。初始化命令仅在管理员表为空时创建首位管理员，交互输入邮箱，随机生成密码。

```sh
npm ci
npm run build
npm run db:migrate
NODE_ENV=test npm run db:migrate
npm run admin:init
npm run dev
```

## 测试与发布包

| 命令 | 作用 |
| --- | --- |
| npm test | 使用 .env.test 和独立测试库执行注入测试及断连检查 |
| npm run build | 生成 Prisma Client、编译 TS、复制并检查模板和样式 |
| npm start | 运行已有 dist 构建 |
| npm run package | 生成 .local/admin-v2.tar.gz，含运行依赖和迁移文件，排除开发工具、凭据和源目录 |
| npm run smoke | 自动构建打包，在 33201 端口先后运行开发服务与解压包，验证重启后的会话、应用及 Key |

测试在测试库保留随机测试账号和应用。Prisma 引擎与构建平台相关。发布前须在匹配目标系统的平台构建，迁移在有 CLI 的构建环境单独执行。运行包依赖外部配置，生产使用 NODE_ENV=production、独立 admin_v2_prod 库及同名账号、HTTPS 的 PUBLIC_ORIGIN。不复制本机 .env 或 .local 目录到服务器。

## 业务验收

客户端在各自的项目内运行，通过 V2 API 接入。首次配置、业务规则、测试数据和恢复演练见 [第五至第九阶段验收](docs/business.md) 和 [接口映射](docs/inventory/v2-routes.md)。

## 设计与盘点

| 阅读顺序 | 用途 |
| --- | --- |
| [V1 功能盘点](docs/v1-inventory.md) | 现有业务、隐藏入口、应用差异和必须保留的行为 |
| [覆盖矩阵](docs/inventory/coverage.md) | 按 20 个主责模块分配开发阶段，定位每项能力 |
| [客户端](docs/inventory/client.md) · [管理端](docs/inventory/admin.md) · [基础入口](docs/inventory/system.md) | 按方法、路径、注册源码行核对 HTTP 范围 |
| [后台页面](docs/inventory/pages.md) · [数据模型](docs/inventory/models.md) · [支撑代码](docs/inventory/support.md) | 查找页面、标量字段、服务、脚本、测试及迁移 |
| [V2 技术设计](docs/v2-design.md) | 同进程渲染、应用隔离、表结构、接口及事务边界 |
| [实施与验收](docs/acceptance.md) | 第二阶段起步清单、各阶段验收、部署与迁移 |

## 复核本地基线

2026-12-17 从相邻的 admin 读取。两个目录当时均无 Git 仓库信息，使用 [源码摘要](docs/inventory/sources.sha256) 标识输入版本。仅在相邻项目是可信源码时执行。以下命令在 admin-v2 根目录运行。

```sh
(cd ../admin && shasum -a 256 -c ../admin-v2/docs/inventory/sources.sha256 --quiet)
python3 tools/inventory.py
```

第一条检查记录过的文件是否变化。第二条会重新生成 docs/inventory，依赖 Python 3.9+、Node.js（本次为 24.18.1）及 V1 已安装的 node_modules 和生成好的 Prisma Client。脚本在 V2 临时目录复制 src 并加载路由注册代码，跳过 listen、ready 和请求处理，不读 V1 的 .env，不运行 SQL。先核对新版本是否新增初始化副作用再重新生成。分类规则针对当前目录和路由结构，增量开发需同步检查路径别名、动态路由、分组钩子和未归类文件。手写文档单独维护。

盘点工具是一次性分析工具。V2 运行、构建及部署均不得依赖相邻项目或 Python。
