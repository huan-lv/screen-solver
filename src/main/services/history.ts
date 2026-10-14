/**
 * 搜题记录 SQLite CRUD
 * 表: search_history (id, question_text, answer_text, provider, created_at)
 */
import { getDb, saveDb } from "./database";

export interface HistoryRecord {
  id?: number;
  questionText: string;
  answerText: string;
  provider?: string;
  createdAt?: string;
}

/**
 * 保存一条搜题记录并返回自增 ID。
 *
 * 先写入 sql.js 内存数据库，再等待 saveDb() 把快照落盘。读取 row id 必须
 * 放在 await 之前，否则并发历史写入可能改变 last_insert_rowid()。
 */
export async function saveHistoryRecord(record: HistoryRecord): Promise<number> {
  const db = getDb();
  if (!record || typeof record.questionText !== "string") {
    throw new Error("历史记录题目格式无效");
  }
  if (record.questionText.length > 100_000) {
    throw new Error("历史记录题目过长");
  }
  if (typeof record.answerText !== "string" || record.answerText.length > 1_000_000) {
    throw new Error("历史记录答案过长或格式无效");
  }
  if (
    record.provider !== undefined &&
    (typeof record.provider !== "string" || record.provider.length > 64)
  ) {
    throw new Error("历史记录模型名称无效");
  }
  db.run(
    "INSERT INTO search_history (question_text, answer_text, provider) VALUES (?, ?, ?)",
    [record.questionText, record.answerText, record.provider || "deepseek"],
  );
  // 在异步磁盘快照之前读取 row id，避免并发历史写入改变 last_insert_rowid()。
  const result = db.exec("SELECT last_insert_rowid() AS id");
  const id = (result[0]?.values[0]?.[0] as number) || 0;
  await saveDb();
  return id;
}

/** 分页查询历史记录，按创建时间和 id 倒序返回最新记录。 */
export function getHistoryList(
  page: number = 1,
  pageSize: number = 20,
): HistoryRecord[] {
  const db = getDb();
  if (!Number.isInteger(page) || page < 1) page = 1;
  if (!Number.isInteger(pageSize) || pageSize < 1) pageSize = 20;
  page = Math.min(page, 10_000);
  pageSize = Math.min(pageSize, 100);
  const offset = (page - 1) * pageSize;
  const rows: HistoryRecord[] = [];
  const stmt = db.prepare(
    `SELECT id, COALESCE(question_text, '') AS questionText,
            COALESCE(answer_text, '') AS answerText,
            COALESCE(provider, 'deepseek') AS provider,
            COALESCE(created_at, CURRENT_TIMESTAMP) AS createdAt
     FROM search_history
     ORDER BY created_at DESC, id DESC
     LIMIT ? OFFSET ?`,
  );
  try {
    stmt.bind([pageSize, offset]);
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as unknown as HistoryRecord);
    }
  } finally {
    stmt.free();
  }
  return rows;
}

/** 删除单条历史记录，并把删除后的数据库快照写入磁盘。 */
export async function deleteHistoryRecord(id: number): Promise<void> {
  if (!Number.isInteger(id) || id < 1) {
    throw new Error("历史记录 ID 无效");
  }
  const db = getDb();
  db.run("DELETE FROM search_history WHERE id = ?", [id]);
  await saveDb();
}
