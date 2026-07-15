/**
 * SQLite 数据库（sql.js，纯 JS，无需安装任何数据库服务）
 *
 * 数据库文件存放于 userData 目录，打包后用户可写
 * sql.js 基于 WebAssembly，零原生编译依赖，跨平台无痛安装
 */
import initSqlJs, { Database as SqlJsDatabase } from "sql.js";
import { app } from "electron";
import { join } from "path";
import { writeFileSync, readFileSync, existsSync, mkdirSync } from "fs";

let _db: SqlJsDatabase | null = null;
const DB_FILENAME = "history.db";

function getDbPath(): string {
  const dir = app.getPath("userData");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return join(dir, DB_FILENAME);
}

/** 初始化 SQLite（应用启动时调用一次） */
export async function initDatabase(): Promise<void> {
  const SQL = await initSqlJs();
  const dbPath = getDbPath();

  // 如果已有数据库文件，加载它；否则创建新库
  if (existsSync(dbPath)) {
    const buffer = readFileSync(dbPath);
    _db = new SQL.Database(buffer);
  } else {
    _db = new SQL.Database();
  }

  // 建表（如果不存在）
  _db.run(`
    CREATE TABLE IF NOT EXISTS search_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      question_text TEXT NOT NULL,
      answer_text TEXT,
      provider TEXT DEFAULT 'deepseek',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  console.log("[DB] SQLite 初始化成功, path:", dbPath);
}

/** 获取数据库实例 */
export function getDb(): SqlJsDatabase {
  if (!_db) throw new Error("数据库未初始化");
  return _db;
}

/** 将内存数据库写入磁盘（每次写入后调用） */
export function saveDb(): void {
  if (!_db) return;
  const data = _db.export();
  const buffer = Buffer.from(data);
  writeFileSync(getDbPath(), buffer);
}

/** 关闭数据库（应用退出时调用） */
export function closeDb(): void {
  saveDb();
  _db?.close();
  _db = null;
}
