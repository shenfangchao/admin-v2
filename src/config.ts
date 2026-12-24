import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { accessSync, existsSync, readFileSync } from "node:fs";

export const views = fileURLToPath(new URL("./views/", import.meta.url));
export const assets = fileURLToPath(new URL("./public/", import.meta.url));
export const migration = "202612240001_room_presence";

// 仅为本机尚未保存的表单提供提示，不参与推送授权和投递。
export function pushFormDefaults(appId: string): { bundleId?: string; teamId?: string } {
  const path = new URL("../.local/push-defaults.json", import.meta.url)
  if (process.env.NODE_ENV !== "development" || !existsSync(path)) return {}
  try {
    const value = JSON.parse(readFileSync(path, "utf8"))?.[appId]
    return {
      bundleId: typeof value?.bundleId === "string" ? value.bundleId : undefined,
      teamId: typeof value?.teamId === "string" ? value.teamId : undefined,
    }
  } catch {
    return {}
  }
}

export function checkAssets() {
  for (const page of [
    "login",
    "apps",
    "created",
    "head",
    "error",
    "console",
    "shell",
    "fields",
    "options",
    "member",
    "manage",
    "business",
    "delete",
    "related",
    "pictures",
    "edit-record",
    "places",
    "social",
    "fees",
    "inbox",
    "calls",
    "tabs",
    "place-read",
    "place-options",
    "profile-actions",
    "profile-fields",
    "create-record",
    "confirm",
    "search",
    "pager",
  ])
    accessSync(views + page + ".ejs");
  accessSync(assets + "main.css");
  accessSync(assets + "console.js");
}

export function settings() {
  config({ path: process.env.NODE_ENV === "test" ? ".env.test" : ".env", quiet: true });
  const mode = process.env.NODE_ENV ?? "development";
  const dbName = new Map([
    ["development", "admin_v2_dev"],
    ["test", "admin_v2_test"],
    ["production", "admin_v2_prod"],
  ]).get(mode);
  const databaseUrl = process.env.DATABASE_URL ?? "";
  const url = URL.parse(databaseUrl);
  if (!dbName || !url || url.protocol !== "mysql:" || url.pathname !== "/" + dbName || url.username !== dbName || !url.password || url.search || url.hash) {
    throw new Error("请使用对应环境的 V2 独立数据库及同名账号");
  }
  const production = mode === "production";
  if (!production && url.hostname !== "127.0.0.1") throw new Error("本地和测试环境仅允许本机数据库");
  const port = Number(process.env.PORT ?? 3200);
  const host = process.env.HOST ?? "127.0.0.1";
  const origin = process.env.PUBLIC_ORIGIN ?? `http://${host}:${port}`;
  if (!Number.isInteger(port) || port < 1 || port > 65535 || URL.parse(origin)?.origin !== origin || !/^https?:/.test(origin) || (production && !origin.startsWith("https://"))) {
    throw new Error("请检查 PORT 和 PUBLIC_ORIGIN，生产环境要求 HTTPS");
  }
  return { databaseUrl, dbName, port, host, origin, production };
}
