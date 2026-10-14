/**
 * SQLite 数据库（sql.js，纯 JS，无需安装任何数据库服务）
 *
 * 数据库文件存放于 userData 目录，打包后用户可写
 * sql.js 基于 WebAssembly，零原生编译依赖，跨平台无痛安装
 */
import initSqlJs, { Database as SqlJsDatabase } from "sql.js";
import { app } from "electron";
import { join } from "path";
import { readFileSync, existsSync, mkdirSync, renameSync } from "fs";
import {
  writeFile as writeFileAsync,
  rename as renameAsync,
  unlink as unlinkAsync,
} from "fs/promises";

let _db: SqlJsDatabase | null = null;
const DB_FILENAME = "history.db";
const DB_SCHEMA_VERSION = 2;
/**
 * sql.js 的 export 是完整数据库镜像。每次历史变更都立即 export，文件队列
 * 堵塞时会同时保留多个大 Buffer。这里使用单个写盘 worker：写入期间的新请求
 * 只标记 dirty，合并到下一次快照。
 */
let saveWorkerPromise: Promise<void> | null = null;
let saveDirty = false;
let saveWaiters: Array<{
  resolve: () => void;
  reject: (reason?: unknown) => void;
}> = [];
let closePromise: Promise<void> | null = null;
let initializationPromise: Promise<void> | null = null;
let isClosing = false;
// 退出开始后，不允许迟到的 ready/activate 回调在最终快照完成后重新创建
// 一份新的内存数据库。
let shutdownRequested = false;
let writeSequence = 0;
let dbPathCache: string | null = null;

/** 计算并缓存用户可写的历史数据库路径。 */
function getDbPath(): string {
  if (dbPathCache) return dbPathCache;
  const dir = app.getPath("userData");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  dbPathCache = join(dir, DB_FILENAME);
  return dbPathCache;
}

/** 数据库损坏时先改名保留副本，便于恢复或排查。 */
function backupCorruptDatabase(dbPath: string, error: unknown): void {
  if (!existsSync(dbPath)) return;
  const backupPath = `${dbPath}.corrupt-${Date.now()}-${process.pid}`;
  try {
    renameSync(dbPath, backupPath);
    console.error("[DB] 历史数据库已备份:", backupPath, error);
  } catch (backupError) {
    console.error("[DB] 无法备份损坏的历史数据库:", backupError);
  }
}

/**
 * 初始化 SQLite。
 *
 * 初始化具有幂等性：已经有数据库实例时立即返回；并发调用共享同一个
 * Promise，避免多个 app 生命周期回调同时加载 WASM 和数据库文件。
 */
export function initDatabase(): Promise<void> {
  if (shutdownRequested) {
    return Promise.reject(new Error("database shutdown has started"));
  }
  if (_db) return Promise.resolve();
  if (initializationPromise) return initializationPromise;

  const pending = initializeDatabase();
  const tracked = pending.finally(() => {
    if (initializationPromise === tracked) initializationPromise = null;
  });
  initializationPromise = tracked;
  return tracked;
}

async function initializeDatabase(): Promise<void> {
  // 初始化必须幂等，防止平台重复触发 ready/activate 时重新覆盖内存句柄。
  if (shutdownRequested) throw new Error("database shutdown has started");
  if (_db) return;
  isClosing = false;
  closePromise = null;
  saveWorkerPromise = null;
  saveDirty = false;
  saveWaiters = [];

  // 显式定位打包后的 sql.js WASM。默认的浏览器式查找可能相对于当前工作目录，
  // 安装后工作目录变化时会找不到文件。
  const SQL = await initSqlJs({
    locateFile: () => require.resolve("sql.js/dist/sql-wasm.wasm"),
  });
  if (shutdownRequested) return;
  const dbPath = getDbPath();

  // 如果已有数据库文件，加载它；否则创建新库
  if (existsSync(dbPath)) {
    const buffer = readFileSync(dbPath);
    try {
      _db = new SQL.Database(buffer);
    } catch (error) {
      // 保留可恢复副本，避免旧库损坏或上次写入中断后应用直接失去历史记录。
      const backupPath = `${dbPath}.corrupt-${Date.now()}`;
      try {
        renameSync(dbPath, backupPath);
        console.error(
          "[DB] 历史数据库损坏，已保留备份并创建新库:",
          backupPath,
          error,
        );
      } catch (backupError) {
        console.error("[DB] 历史数据库损坏且无法备份:", backupError);
      }
      _db = new SQL.Database();
    }
  } else {
    _db = new SQL.Database();
  }

  // 建表（如果不存在）
  try {
    ensureHistorySchema(_db);
  } catch (error) {
    const failedDb = _db;
    _db = null;
    failedDb?.close();
    backupCorruptDatabase(dbPath, error);
    try {
      _db = new SQL.Database();
      ensureHistorySchema(_db);
    } catch (recoveryError) {
      _db?.close();
      _db = null;
      throw new Error(
        `SQLite schema recovery failed: ${
          recoveryError instanceof Error
            ? recoveryError.message
            : String(recoveryError)
        }`,
        { cause: error },
      );
    }
  }

  console.log("[DB] SQLite 初始化成功, path:", dbPath);
}

/** 获取当前可用的内存数据库实例；关闭流程中拒绝继续写入。 */
export function getDb(): SqlJsDatabase {
  if (!_db || isClosing) throw new Error("数据库不可用");
  return _db;
}

/** 请求将内存数据库快照写入磁盘；并发请求会合并为连续批次。 */
export function saveDb(): Promise<void> {
  if (!_db) return Promise.resolve();
  if (isClosing) return closePromise ?? saveWorkerPromise ?? Promise.resolve();
  return requestDbSnapshot();
}

/**
 * 请求一次可持久化快照。
 *
 * 当前快照写盘期间的多个请求会合并，内存中最多保留当前导出的完整镜像。
 * 返回 Promise 会在本次调用之后生成的快照写入完成后 resolve，可能是合并后的
 * 更新版本。
 */
function requestDbSnapshot(): Promise<void> {
  if (!_db) return Promise.resolve();

  saveDirty = true;
  const waiter = new Promise<void>((resolve, reject) => {
    saveWaiters.push({ resolve, reject });
  });
  ensureSaveWorker();
  return waiter;
}

/** 创建唯一的写盘 worker；已经有 worker 时直接复用。 */
function ensureSaveWorker(): Promise<void> {
  if (saveWorkerPromise) return saveWorkerPromise;

  const worker = runSaveWorker();
  const tracked = worker.finally(() => {
    if (saveWorkerPromise === tracked) saveWorkerPromise = null;
    // worker 最后一次循环检查与 finally 回调之间仍可能收到保存请求。
    // 若此时还有 dirty 或 waiter，立即启动下一轮，避免 waiter 卡在已完成 Promise 后。
    if (saveDirty || saveWaiters.length > 0) void ensureSaveWorker();
  });
  saveWorkerPromise = tracked;
  return tracked;
}

/**
 * 执行串行写盘循环。
 *
 * 每轮先锁定当前 waiter 批次，再导出和替换磁盘文件。写盘期间新来的请求
 * 会进入下一轮，保证同一时刻只有一个完整数据库镜像在导出/替换。
 */
async function runSaveWorker(): Promise<void> {
  while (saveDirty || saveWaiters.length > 0) {
    saveDirty = false;
    const batchWaiters = saveWaiters;
    saveWaiters = [];

    let failure: unknown = null;
    try {
      const db = _db;
      if (db) {
        // 每个 dirty 批次只在这里 export 一次。Buffer 只在本轮循环中保留，
        // 下一次 export 前即可释放。
        const buffer = Buffer.from(db.export());
        await writeDbSnapshot(buffer);
      }
    } catch (error) {
      failure = error;
    }

    for (const waiter of batchWaiters) {
      if (failure) waiter.reject(failure);
      else waiter.resolve();
    }
  }
}

/** 以临时文件 + 原子替换方式写入数据库快照，尽量保留上一份可用文件。 */
async function writeDbSnapshot(buffer: Buffer): Promise<void> {
  const dbPath = getDbPath();
  const tempPath = `${dbPath}.${process.pid}.${Date.now()}.${++writeSequence}.tmp`;
  const backupPath = `${dbPath}.${process.pid}.${Date.now()}.${writeSequence}.bak`;
  let existingMovedToBackup = false;
  let preserveBackup = false;

  try {
    await writeFileAsync(tempPath, buffer);
    // 只有完整 SQLite 镜像写入临时文件后才 rename。写入过程中崩溃时，
    // 旧的 history.db 仍然完整可用。
    try {
      await renameAsync(tempPath, dbPath);
    } catch (error) {
      // 某些 Windows 文件系统不允许 rename() 直接替换已有文件。不能在新文件
      // 就绪前删除唯一的好数据库：先把旧库移到唯一备份，再安装完整临时镜像；
      // 第二次 rename 失败时尝试恢复备份。
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform !== "win32" || !["EPERM", "EEXIST"].includes(code || "")) {
        throw error;
      }
      try {
        await renameAsync(dbPath, backupPath);
        existingMovedToBackup = true;
      } catch (moveError) {
        const moveCode = (moveError as NodeJS.ErrnoException).code;
        if (moveCode !== "ENOENT") throw moveError;
      }

      try {
        await renameAsync(tempPath, dbPath);
      } catch (replaceError) {
        if (existingMovedToBackup) {
          try {
            await renameAsync(backupPath, dbPath);
            existingMovedToBackup = false;
          } catch (restoreError) {
            preserveBackup = true;
            console.error(
              "[DB] 无法恢复旧历史数据库，已保留备份:",
              backupPath,
              restoreError,
            );
          }
        }
        throw replaceError;
      }
    }
  } finally {
    try {
      await unlinkAsync(tempPath);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") {
        console.warn("[DB] 临时历史文件清理失败:", error);
      }
    }
    if (existingMovedToBackup && !preserveBackup) {
      try {
        await unlinkAsync(backupPath);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== "ENOENT") {
          console.warn("[DB] 临时历史备份清理失败:", error);
        }
      }
    }
  }
}

/**
 * 保持磁盘 schema 兼容旧版本。
 *
 * CREATE TABLE IF NOT EXISTS 不会给已有表添加新列，因此升级后必须逐列检查
 * 并补齐，否则旧 history.db 会让新的 INSERT 直接失败。
 */
function ensureHistorySchema(db: SqlJsDatabase): void {
  db.run(`
    CREATE TABLE IF NOT EXISTS search_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      question_text TEXT NOT NULL,
      answer_text TEXT,
      provider TEXT DEFAULT 'deepseek',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const tableInfo = db.exec("PRAGMA table_info(search_history)");
  const columns = new Set(
    (tableInfo[0]?.values ?? []).map((row) => String(row[1] ?? "")),
  );

  // 很旧或手工创建的数据库可能只有主键。补齐字段，避免升级后每次写历史都失败。
  if (!columns.has("question_text")) {
    db.run("ALTER TABLE search_history ADD COLUMN question_text TEXT NOT NULL DEFAULT ''");
  }
  // SQLite 不允许 ALTER TABLE ADD COLUMN 使用非字面量默认值，因此时间字段
  // 先按可空列添加，再在下面统一回填。
  if (!columns.has("answer_text")) {
    db.run("ALTER TABLE search_history ADD COLUMN answer_text TEXT");
  }
  if (!columns.has("provider")) {
    db.run("ALTER TABLE search_history ADD COLUMN provider TEXT DEFAULT 'deepseek'");
  }
  if (!columns.has("created_at")) {
    db.run("ALTER TABLE search_history ADD COLUMN created_at DATETIME");
  }

  db.run(
    "UPDATE search_history SET provider = 'deepseek' WHERE provider IS NULL OR provider = ''",
  );
  db.run(
    "UPDATE search_history SET created_at = CURRENT_TIMESTAMP WHERE created_at IS NULL OR created_at = ''",
  );
  db.run(
    "CREATE INDEX IF NOT EXISTS idx_search_history_created_at ON search_history(created_at DESC, id DESC)",
  );
  db.run(`PRAGMA user_version = ${DB_SCHEMA_VERSION}`);
}

/**
 * 关闭数据库并等待最后一次快照落盘。
 *
 * 如果退出与 WASM 初始化并发，先等待初始化结束，再生成最终快照并关闭内存
 * 句柄，避免进程退出时丢失刚创建的数据库内容。
 */
export function closeDb(): Promise<void> {
  if (closePromise) return closePromise;

  shutdownRequested = true;
  isClosing = true;
  closePromise = (async () => {
    // 退出和 sql.js/WASM 初始化竞态时，先等待初始化结束再做最终快照。
    // 否则可能刚创建内存库就退出，既没有落盘也没有关闭。
    if (initializationPromise) {
      try {
        await initializationPromise;
      } catch (error) {
        console.error("[DB] 初始化与退出并发失败:", error);
      }
    }

    const db = _db;
    // 关闭内存句柄前请求最终快照。如果上一轮仍在写盘，这会合并成后续 export，
    // 而不是立刻再分配一份完整镜像。
    const finalSave = db ? requestDbSnapshot() : Promise.resolve();

    try {
      await finalSave;
    } catch (error) {
      console.error("[DB] 关闭前保存失败:", error);
    }
    // 等待唯一写盘 worker，确保所有文件操作结束后进程才真正退出。
    if (saveWorkerPromise) await saveWorkerPromise;
    try {
      db?.close();
    } finally {
      if (_db === db) _db = null;
    }
  })();
  return closePromise;
}
