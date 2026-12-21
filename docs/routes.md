# Admin V2 路由索引

2026-12-18 · [返回技术实现文档](implementation.md)

从测试环境 Fastify 的 `onRoute` 注册结果整理，共 299 个 HTTP 方法与路径组合，其中 271 个在 `/api/v2/` 下。保留别名和实际注册的尾斜杠，不计自动 HEAD 和条件注册的 OPTIONS。WebSocket 升级单独走 `/api/v2/realtime`，不在 HTTP 清单中。

路径中的 `:id` 等参数须换成实际值。启用功能、用户身份、角色和资源归属仍会影响访问结果。后台的 `:key` 由页面和功能目录解析，表单动作通过请求体提交。下表只核对入口，不代表逐项业务验收。

## 系统与管理后台

| 方法 | 完整路径 |
| --- | --- |
| GET | `/` |
| GET | `/admin` |
| GET | `/admin/` |
| GET · POST | `/admin/apps` |
| POST | `/admin/apps/:id/select` |
| POST | `/admin/apps/delete` |
| GET | `/admin/audit` |
| GET | `/admin/dashboard` |
| GET | `/admin/files/:appId/:id` |
| GET · POST | `/admin/login` |
| POST | `/admin/logout` |
| GET · POST | `/admin/manage/:key` |
| GET · POST | `/admin/members` |
| GET · POST | `/admin/modules/:key` |
| GET · POST | `/admin/navigation` |
| GET · POST | `/admin/settings` |
| GET | `/admin/user-options` |
| GET | `/assets/console.js` |
| GET | `/assets/main.css` |
| GET | `/health/live` |
| GET | `/health/ready` |

## 应用、账号、引导与媒体

| 方法 | 完整路径 |
| --- | --- |
| POST | `/api/v2/auth/apple` |
| POST | `/api/v2/auth/apple/nonce` |
| POST | `/api/v2/auth/login` |
| POST | `/api/v2/auth/logout` |
| POST | `/api/v2/auth/phone/send-code` |
| POST | `/api/v2/auth/refresh` |
| POST | `/api/v2/auth/register` |
| GET | `/api/v2/bootstrap` |
| GET | `/api/v2/features/:key` |
| POST | `/api/v2/feedback` |
| GET | `/api/v2/legal-documents` |
| POST | `/api/v2/legal-documents/accept` |
| GET · DELETE | `/api/v2/media/:id` |
| GET | `/api/v2/media/:id/content` |
| POST | `/api/v2/media/upload` |
| POST | `/api/v2/onboarding/complete` |
| GET | `/api/v2/onboarding/config` |
| POST | `/api/v2/onboarding/draft` |
| GET | `/api/v2/onboarding/me` |
| POST · GET | `/api/v2/reports` |

## 用户与社交

| 方法 | 完整路径 |
| --- | --- |
| GET | `/api/v2/search` |
| GET | `/api/v2/social` |
| GET | `/api/v2/social/:id` |
| PUT · DELETE | `/api/v2/social/:id/block` |
| PUT · DELETE | `/api/v2/social/:id/favorite` |
| PUT · DELETE | `/api/v2/social/:id/follow` |
| GET | `/api/v2/social/:id/followers` |
| GET | `/api/v2/social/:id/following` |
| PUT · DELETE | `/api/v2/social/:id/like` |
| POST | `/api/v2/social/:id/requests` |
| GET | `/api/v2/social/me/blocked` |
| GET | `/api/v2/social/me/favorites` |
| GET | `/api/v2/social/me/followers` |
| GET | `/api/v2/social/me/following` |
| GET | `/api/v2/social/me/friends` |
| GET | `/api/v2/social/me/likes` |
| GET | `/api/v2/social/me/reported` |
| GET | `/api/v2/social/me/requests` |
| POST | `/api/v2/social/me/requests/:id/accept` |
| POST | `/api/v2/social/me/requests/:id/cancel` |
| POST | `/api/v2/social/me/requests/:id/reject` |
| GET | `/api/v2/social/me/reservations` |
| GET | `/api/v2/users` |
| GET | `/api/v2/users/:id` |
| PUT · DELETE | `/api/v2/users/:id/block` |
| PUT · DELETE | `/api/v2/users/:id/favorite` |
| PUT · DELETE | `/api/v2/users/:id/follow` |
| GET | `/api/v2/users/:id/followers` |
| GET | `/api/v2/users/:id/following` |
| PUT · DELETE | `/api/v2/users/:id/like` |
| GET | `/api/v2/users/:id/place-media` |
| GET | `/api/v2/users/:id/place-profile` |
| GET | `/api/v2/users/:id/place-profile/places` |
| GET | `/api/v2/users/:id/places` |
| POST | `/api/v2/users/:id/requests` |
| GET | `/api/v2/users/interests` |
| GET · PATCH · DELETE | `/api/v2/users/me` |
| GET | `/api/v2/users/me/blocked` |
| GET | `/api/v2/users/me/favorites` |
| GET | `/api/v2/users/me/followers` |
| GET | `/api/v2/users/me/following` |
| GET | `/api/v2/users/me/friends` |
| PUT | `/api/v2/users/me/game-score` |
| GET | `/api/v2/users/me/likes` |
| PUT | `/api/v2/users/me/ranking-score` |
| GET | `/api/v2/users/me/reported` |
| GET | `/api/v2/users/me/requests` |
| POST | `/api/v2/users/me/requests/:id/accept` |
| POST | `/api/v2/users/me/requests/:id/cancel` |
| POST | `/api/v2/users/me/requests/:id/reject` |
| GET | `/api/v2/users/me/reservations` |

## 私信、群聊与漂流瓶

| 方法 | 完整路径 |
| --- | --- |
| POST · GET | `/api/v2/bottles` |
| GET | `/api/v2/bottles/:id` |
| POST | `/api/v2/bottles/:id/read` |
| GET · POST | `/api/v2/bottles/:id/replies` |
| POST | `/api/v2/bottles/:id/return` |
| POST | `/api/v2/bottles/pick` |
| GET | `/api/v2/bottles/usage` |
| GET · POST | `/api/v2/conversations` |
| DELETE | `/api/v2/conversations/:id` |
| POST | `/api/v2/conversations/:id/clear` |
| POST | `/api/v2/conversations/:id/gifts` |
| GET · POST | `/api/v2/conversations/:id/messages` |
| POST | `/api/v2/conversations/:id/read` |
| POST | `/api/v2/conversations/:id/restore` |
| GET | `/api/v2/direct-gift-orders` |
| GET | `/api/v2/direct-gifts` |
| POST · GET | `/api/v2/groups` |
| GET · POST | `/api/v2/groups/:id` |
| POST | `/api/v2/groups/:id/join` |
| POST | `/api/v2/groups/:id/leave` |
| POST | `/api/v2/groups/:id/members` |
| GET · POST | `/api/v2/groups/:id/messages` |
| POST | `/api/v2/groups/:id/read` |

## 语聊房与视频通话

| 方法 | 完整路径 |
| --- | --- |
| POST | `/api/v2/calls` |
| GET | `/api/v2/calls/:id` |
| POST | `/api/v2/calls/:id/accept` |
| POST | `/api/v2/calls/:id/cancel` |
| POST | `/api/v2/calls/:id/end` |
| POST | `/api/v2/calls/:id/reject` |
| POST | `/api/v2/calls/:id/token` |
| GET | `/api/v2/calls/availability/:userId` |
| POST | `/api/v2/calls/heartbeat` |
| GET | `/api/v2/room-gift-orders` |
| GET | `/api/v2/room-gifts` |
| GET | `/api/v2/room-topics` |
| GET · POST | `/api/v2/rooms` |
| GET · PATCH | `/api/v2/rooms/:id` |
| POST | `/api/v2/rooms/:id/end` |
| POST | `/api/v2/rooms/:id/gifts` |
| PUT · DELETE | `/api/v2/rooms/:id/hand-raise` |
| DELETE | `/api/v2/rooms/:id/members/:userId/hand-raise` |
| PUT · DELETE | `/api/v2/rooms/:id/members/:userId/speaker` |
| PUT · DELETE | `/api/v2/rooms/:id/membership` |
| GET · POST | `/api/v2/rooms/:id/messages` |
| GET | `/api/v2/rooms/:id/mine-party` |
| POST | `/api/v2/rooms/:id/mine-party/action` |
| POST | `/api/v2/rooms/:id/mine-party/result-dismiss` |
| POST | `/api/v2/rooms/:id/mine-party/side` |
| PUT · DELETE | `/api/v2/rooms/:id/reservation` |
| POST | `/api/v2/rooms/:roomId/invitations` |

## 动态、内容与活动

| 方法 | 完整路径 |
| --- | --- |
| GET · POST | `/api/v2/activities` |
| GET | `/api/v2/activities/:id` |
| POST | `/api/v2/activities/:id/comments` |
| DELETE | `/api/v2/activities/:id/comments/:commentId` |
| PUT · DELETE | `/api/v2/activities/:id/favorite` |
| PUT · DELETE | `/api/v2/activities/:id/like` |
| PUT · DELETE | `/api/v2/activities/:id/participation` |
| GET · POST | `/api/v2/contents` |
| GET · PATCH · DELETE | `/api/v2/contents/:id` |
| PUT · DELETE | `/api/v2/contents/:id/bookmark` |
| POST | `/api/v2/contents/:id/comments` |
| DELETE | `/api/v2/contents/:id/comments/:commentId` |
| PUT · DELETE | `/api/v2/contents/:id/reactions/:type` |
| POST | `/api/v2/contents/:id/views` |
| GET · POST | `/api/v2/discover` |
| GET | `/api/v2/discover-tags` |
| DELETE · GET | `/api/v2/discover/:id` |
| POST | `/api/v2/discover/:id/comments` |
| DELETE | `/api/v2/discover/:id/comments/:commentId` |
| PUT · DELETE | `/api/v2/discover/:id/favorite` |
| PUT · DELETE | `/api/v2/discover/:id/like` |
| PUT · DELETE | `/api/v2/discover/:id/participation` |
| GET | `/api/v2/video-tags` |

## 地点、笔记与清单

| 方法 | 完整路径 |
| --- | --- |
| GET | `/api/v2/friends/discover` |
| GET · POST | `/api/v2/lists` |
| GET · POST · DELETE | `/api/v2/lists/:id` |
| POST | `/api/v2/lists/:id/invitation` |
| POST | `/api/v2/lists/:id/share` |
| GET | `/api/v2/lists/shareable` |
| GET · POST | `/api/v2/notes` |
| GET | `/api/v2/notes/:id` |
| GET · POST | `/api/v2/notes/:id/comments` |
| DELETE | `/api/v2/notes/:id/comments/:commentId` |
| POST | `/api/v2/notes/:id/delete` |
| POST | `/api/v2/notes/:id/like` |
| POST | `/api/v2/notes/:id/list` |
| POST | `/api/v2/notes/:id/rating` |
| POST | `/api/v2/notes/:id/share` |
| GET | `/api/v2/places` |
| GET | `/api/v2/places/:id` |
| GET · POST | `/api/v2/places/:id/comments` |
| DELETE | `/api/v2/places/:id/comments/:commentId` |
| GET | `/api/v2/places/:id/notes` |
| GET | `/api/v2/places/:id/people` |
| POST | `/api/v2/places/:id/rating` |
| POST | `/api/v2/places/:id/save` |
| POST | `/api/v2/places/:id/share` |
| POST | `/api/v2/places/:id/visibility` |
| POST | `/api/v2/places/:id/visit` |
| GET | `/api/v2/places/cities` |
| GET | `/api/v2/places/map` |
| POST | `/api/v2/places/recommendations` |
| POST | `/api/v2/places/reset` |
| GET | `/api/v2/places/reset/preview` |
| GET | `/api/v2/places/saved` |
| GET | `/api/v2/places/shareable` |
| GET | `/api/v2/places/starter` |
| GET | `/api/v2/places/visited` |

## 钱包、业务收费与商城

| 方法 | 完整路径 |
| --- | --- |
| GET | `/api/v2/business-fees/:type` |
| GET | `/api/v2/referrals/me` |
| GET | `/api/v2/shop/equipment` |
| PUT · DELETE | `/api/v2/shop/equipment/:slot` |
| GET | `/api/v2/shop/inventory` |
| POST | `/api/v2/shop/orders` |
| GET | `/api/v2/shop/products` |
| GET | `/api/v2/wallet` |
| POST | `/api/v2/wallet/apple/purchases` |
| GET | `/api/v2/wallet/products` |
| GET · POST | `/api/v2/wallet/rewards/daily-check-in` |
| GET | `/api/v2/wallet/transactions` |
| POST | `/api/v2/wallet/unlock/:contentId` |

## 游戏、记录与预算

| 方法 | 完整路径 |
| --- | --- |
| GET · PUT | `/api/v2/budgets` |
| GET · POST | `/api/v2/expenses` |
| DELETE | `/api/v2/expenses/:id` |
| GET | `/api/v2/expenses/summary` |
| GET | `/api/v2/games/leaderboard` |
| GET | `/api/v2/leaderboards` |
| GET | `/api/v2/leaderboards/:key/entries` |
| POST | `/api/v2/mine-party/host-room` |
| POST | `/api/v2/pool-master/host-room` |
| POST | `/api/v2/pool-master/matches/:id/result` |
| GET | `/api/v2/pool-master/rooms/:id` |
| POST | `/api/v2/pool-master/rooms/:id/challenge` |
| POST | `/api/v2/pool-master/rooms/:id/matches` |
| GET · POST | `/api/v2/records` |
| GET · PATCH · DELETE | `/api/v2/records/:id` |

## 实时、通知与推送

| 方法 | 完整路径 |
| --- | --- |
| GET | `/api/v2/notifications` |
| POST | `/api/v2/notifications/:id/read` |
| POST | `/api/v2/notifications/batch` |
| POST | `/api/v2/notifications/read-all` |
| POST | `/api/v2/push/devices/register` |
| POST | `/api/v2/push/devices/unregister` |
| GET · PUT | `/api/v2/push/preferences` |
| GET | `/api/v2/push/unread-count` |
| POST | `/api/v2/realtime/ticket` |
| GET | `/api/v2/realtime/unread` |
