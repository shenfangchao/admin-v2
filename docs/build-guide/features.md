# 功能目录与默认策略

开启模块与开启模块里的某个操作是两件事。默认值列表示模块已开但配置缺失或不受支持时的回退值。旧 social.open 单独映射为 hybrid。显式依赖列来自功能目录，子操作仍须校验资源、身份及其他依赖。

| 键 | 名称 | 规则 | 默认值 | 可选值 | 显式依赖 |
|---|---|---|---|---|---|
| profile | 用户资料 | 资料可见范围 | self | self 仅本人、friends 好友、all 所有人 | — |
| media | 媒体资源 | 上传类型 | image | image 仅图片、all 图片、音频与视频 | — |
| appleLogin | Apple 登录 | 首次登录 | register | register 自动注册、existing 仅已有账号 | profile |
| phoneLogin | 手机登录 | 验证方式 | password | password 密码、sms 验证码 | profile |
| social | 用户关系 | 关系模式 | request | request 好友验证模式、follow 关注模式、hybrid 混合模式 | — |
| direct | 私信 | 消息接收范围 | friends | friends 仅互关好友 | — |
| groups | 普通群聊 | 入群方式 | invite | invite 仅邀请、open 开放加入 | — |
| rooms | 语聊房 | 房间创建权限 | admin | admin 仅后台、user 允许用户创建 | — |
| calls | 视频通话 | 呼叫范围 | friends | friends 仅互关好友 | — |
| bottles | 漂流瓶 | 限制首轮回复 | off | off 关闭、on 开启 | direct |
| feeds | 动态 | 用户发布 | off | off 关闭、on 开启 | — |
| activities | 活动 | 用户创建 | off | off 关闭、on 开启 | — |
| content | 内容与视频 | 用户评论 | off | off 关闭、on 开启 | — |
| places | 地点与清单 | 分享范围 | private | private 仅自己、friends 好友、all 公开 | — |
| games | 游戏与排行 | 排行榜来源 | score | score 游戏积分、wins 胜场 | — |
| records | 记录与预算 | 预算管理 | off | off 关闭、on 开启 | — |
| wallet | 金币钱包 | 每日签到 | off | off 关闭、on 开启 | — |
| shop | 商城 | 允许购买 | off | off 关闭、on 开启 | wallet |
| groupFee | 建群收费 | 收费方式 | once | once 每次收费、quota 含免费额度 | groups、wallet |
| listFee | 清单收费 | 收费方式 | once | once 每次收费、quota 含免费额度 | places、wallet |
| realtime | 实时消息 | 未读同步 | off | off 关闭、on 开启 | — |
| push | 推送通知 | 消息预览 | off | off 关闭、on 开启 | — |
| moderation | 举报与反馈 | 匿名反馈 | off | off 关闭、on 开启 | — |
| policy | 协议管理 | 更新后重新确认 | off | off 关闭、on 开启 | — |
