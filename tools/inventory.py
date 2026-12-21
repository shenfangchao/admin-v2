"""从相邻 V1 本地源码生成第一阶段基线。仅覆盖 docs/inventory。"""
from pathlib import Path
from collections import Counter
import hashlib
import json
import re
import subprocess

root = Path(__file__).resolve().parents[1]
api = root.parent / "admin/socialContactAPI"
ui = root.parent / "admin/socialAdmin/src"
out = root / "docs/inventory"
out.mkdir(parents=True, exist_ok=True)

# 每行依次为 V2 模块、阶段、V1 路由文件、后台资源或页面、模型。
groups = """
platform 2 app,public bootstrap,apps,keys,schemas,settings/resource-passwords,dashboard App,AppApiKey,AppSetting,ResourceSchema
admin 3 - auth,login,navigation,deletions,seed-runs Admin,AdminAppMembership,AdminAuditLog,AdminAppNavigation,SeedRun
identity 4 auth,onboarding onboarding,signup-settings,signup-tags,users,login-records User,UserSession,UserLoginLog,UserAuthIdentity,SignupConfig,SignupTag,SignupProfile
media 4 media media MediaFile
policy 4 - settings/legal-documents,legal-documents -
moderation 4 - reports Report,Feedback
wallet 5 wallet,business-fees,referrals products,purchases,business-fees,coin-spending Wallet,WalletTransaction,DailyRewardClaim,UserReferral,StoreProduct,PurchaseTransaction,BusinessFee,BusinessUsage
shop 5 shop shop,shop-products,shop-inventory CatalogProduct,ShopOrder,InventoryItem,UserEquipment
social 6 social,social-features,search - UserFollow,UserBlock,UserInteraction,ConnectionRequest
direct 6 direct-features conversations,messages Conversation,ConversationMember,DirectMessage,ConversationState,DirectGiftDelivery
groups 6 groups groups ChatGroup,ChatGroupMember,ChatGroupMessage
events 6 realtime,push realtime,push,push-settings,push-devices,push-events,push-jobs Notification,PushConfig,PushDevice,PushPreference,PushJob
feeds 7 discover discover,activities,settings/discover-tags DiscoverItem,DiscoverMedia,DiscoverFavorite,DiscoverLike,DiscoverParticipant
content 7 contents videos,contents,settings/video-tags Content,ContentMedia,Comment,ContentReaction,ContentBookmark,ContentUnlock
rooms 7 rooms,room-gifts voice-rooms,settings/room-topics Room,RoomMember,RoomInvitation,RoomReservation,RoomAccessPass,RoomMessage
calls 7 video-calls settings/video-calls VideoPresence,VideoCall
places 8 places,place-actions,place-relations,place-profiles,place-notes,place-lists,place-comments places,place-reset,place-profiles,place-notes,place-lists UserPlace,PlaceNote,PlaceList,PlaceListItem,PlaceListMember
games 8 games,mine-party,pool-master,admin-leaderboards leaderboards Leaderboard,PoolMatch
bottles 8 bottles bottles,bottle-authors,settings/bottles DriftBottle,DriftBottleReply,DriftBottleUsage,DriftBottleCatch
records 8 records,budgets - UserRecord,Budget,Expense
"""
sources, resources, models = {}, {}, {}
phase = {}
for line in groups.strip().splitlines():
    name, stage, files, keys, tables = line.split()
    phase[name] = stage
    for mapping, values in [(sources, files), (resources, keys), (models, tables)]:
        if values != "-":
            for key in values.split(","):
                assert key not in mapping
                mapping[key] = name

def table(file, heading, headers, rows):
    lines = ["# " + heading, "", " | ".join(headers), " | ".join(["---"] * len(headers))]
    for row in rows:
        assert len(row) == len(headers)
        lines.append(" | ".join(str(cell).replace("|", "&#124;") for cell in row))
    (out / (file + ".md")).write_text("\n".join(lines) + "\n")

def owner(path, source):
    if path.startswith("/api/admin/v1/"):
        key = path.split("/api/admin/v1/")[1].removeprefix("apps/:appId/")
        if key.startswith("settings/"):
            return resources[key]
        if key.startswith("users/") and key.count("/") > 1:
            return "social"
        return resources[key.split("/")[0]]
    if path.startswith("/api/v1/conversations/") or path == "/api/v1/conversations":
        return "direct"
    if source == "misc":
        key = path.split("/")[3]
        return {"notifications": "events", "feedback": "moderation", "room-topics": "rooms",
                "discover-tags": "feeds", "video-tags": "content"}.get(key) or resources[key]
    return sources[source]

raw = subprocess.check_output(["node", "tools/routes.mjs"], cwd=root, text=True)
routes = {"client": [], "admin": [], "system": []}
seen = set()
counts = Counter()
for item in raw.splitlines():
    method, path, location, hooks = json.loads(item)
    assert (method, path) not in seen
    seen.add((method, path))
    file, number = location.split(":")
    assert (api / file).read_text().splitlines()[int(number)-1].strip()
    source = Path(file).stem
    domain = owner(path, source)
    kind = "system"
    if path.startswith("/api/admin/v1/"):
        kind = "admin"
    elif path.startswith("/api/v1/"):
        kind = "client"
        if "app.addHook('preHandler', app.requireUser)" in (api / file).read_text():
            hooks.insert(0, "requireUser")
    counts[domain, kind] += 1
    routes[kind].append([domain, method, '`' + path + '`', ", ".join(hooks) or "—", location])

assert len(seen) == 399, "路由数量变化，请核对基线及提取工具"
for key, title in [("client", "客户端"), ("admin", "管理端"), ("system", "基础设施")]:
    rows = routes[key]
    table(key, f"V1 {title} HTTP · {len(rows)} 项", ["V2 主责", "方法", "V1 路径", "具名路由钩子及分组 requireUser¹", "V1 注册位置"], sorted(rows))
    with (out / (key + ".md")).open("a") as f:
        f.write("\n¹ 仅列路由 preHandler 与文件级 requireUser。— 表示未列出此类钩子。客户端另有应用凭证校验，处理函数内的会话、所有权、功能限制及后台 appAccess 需另查。位置相对 socialContactAPI，循环注册共用行号。\n")

schema = (api / "prisma/schema.prisma").read_text()
rows = []
for match in re.finditer(r"^model (\w+) \{(.*?)^\}", schema, re.M | re.S):
    name, body = match.groups()
    domain = models[name]
    counts[domain, "db"] += 1
    fields = re.findall(r"^\s*(\w+)\s+(?:String|Int|BigInt|Float|Decimal|Boolean|Json|Bytes|DateTime)\b", body, re.M)
    rows.append([domain, name, re.search(r'@@map\("([^"]+)"', body)[1], ", ".join(fields), schema.count("\n", 0, match.start())+1])
assert {row[1] for row in rows} == set(models)
table("models", "V1 Prisma 模型 · " + str(len(rows)), ["主责", "模型", "物理表", "标量字段（不含关系对象）", "schema.prisma 行"], sorted(rows))

router = (ui / "router/index.ts").read_text()
rows = []
for part in router.split('path: "')[1:]:
    path = part.split('"')[0].lstrip("/")
    view = re.search(r'@/views/(\w+.vue)', part)
    if not view:
        continue
    domain = resources[path]
    counts[domain, "ui"] += 1
    assert (ui / "views" / view[1]).is_file()
    rows.append([domain, re.search(r'title:\s*"([^"]+)"', part)[1], "/" + path, view[1], "/admin/" + path])
assert len(rows) == router.count("@/views/") == 35
table("pages", "V1 后台页面 · " + str(len(rows)), ["主责", "页面", "原路径", "原视图", "V2 页面建议路径"], sorted(rows))

rows = []
for domain, stage in phase.items():
    rows.append([domain, stage] + [counts[domain, kind] for kind in ["client", "admin", "system", "ui", "db"]])
rows.append(["合计", "—"] + [sum(row[i] for row in rows) for i in range(2,7)])
table("coverage", "V1 到 V2 的覆盖矩阵", ["主责模块", "阶段", "客户端", "后台 HTTP", "基础 HTTP", "页面入口", "模型"], rows)
print(rows[-1])

rows = []
for folder in ["src/services", "src/lib", "src/plugins", "scripts", "tests", "prisma/migrations"]:
    files = sorted((api / folder).iterdir())
    names = [p.name for p in files if p.suffix in (".ts", ".mjs") or (p / "migration.sql").exists()]
    rows.append([folder, len(names), "<br>".join(names)])
table("support", "V1 支撑代码、脚本与回归资产", ["目录", "数量", "文件或迁移目录"], rows)

# 仅记录参与盘点的源码摘要，避免把本地配置带入文档。
paths = [api / "prisma/schema.prisma", api / "prisma/seed.ts"]
for folder in [api / "src", api / "scripts", api / "tests", api / "prisma/migrations", ui]:
    paths.extend(p for p in folder.rglob("*") if p.suffix in {".ts",".mjs",".sql",".vue"})
lines = []
for path in sorted(paths):
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    lines.append(f"{digest}  {path.relative_to(api.parent)}")
(out / "sources.sha256").write_text("\n".join(lines) + "\n")
