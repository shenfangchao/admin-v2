# V1 基础设施 HTTP · 3 项

V2 主责 | 方法 | V1 路径 | 具名路由钩子及分组 requireUser¹ | V1 注册位置
--- | --- | --- | --- | ---
platform | GET | `/docs` | — | src/app.ts:59
platform | GET | `/health` | — | src/app.ts:58
platform | GET | `/media/*` | — | src/app.ts:60

¹ 仅列路由 preHandler 与文件级 requireUser。— 表示未列出此类钩子。客户端另有应用凭证校验，处理函数内的会话、所有权、功能限制及后台 appAccess 需另查。位置相对 socialContactAPI，循环注册共用行号。
