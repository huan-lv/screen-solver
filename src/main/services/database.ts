/**
 * MySQL 连接池
 *
 * 注意：必须在创建连接池之前加载 .env（ESM import 执行顺序问题）
 * 所以 dotenv.config() 写在本文件顶部而非依赖 main/index.ts
 */
import dotenv from "dotenv";
import { join } from "path";
import { app } from "electron";
//判断是否打包--更改env路径
const envPath = app.isPackaged
  ? join(process.resourcesPath, ".env")
  : join(__dirname, "../../.env");
dotenv.config({ path: envPath });
import mysql from "mysql2/promise";

function env(key: string, fallback: string = ""): string {
  // 用 process["env"][key] 绕过 esbuild 静态替换
  const e = process["env"] as Record<string, string | undefined>;
  return e[key] || fallback;
}

export const pool = mysql.createPool({
  host: env("DB_HOST", "localhost"),
  port: Number(env("DB_PORT", "3306")),
  user: env("DB_USER", "root"),
  password: env("DB_PASSWORD"),
  database: env("DB_NAME", "screen_solver"),
  waitForConnections: true,
  connectionLimit: 10,
});
