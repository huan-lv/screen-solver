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

/** 保存一条搜题记录，返回自增 ID */
export function saveHistoryRecord(record: HistoryRecord): number {
  const db = getDb();
  db.run(
    "INSERT INTO search_history (question_text, answer_text, provider) VALUES (?, ?, ?)",
    [record.questionText, record.answerText, record.provider || "deepseek"],
  );
  saveDb();
  // sql.js 的 getRowsModified + lastInsertRowId
  const result = db.exec("SELECT last_insert_rowid() AS id");
  return result[0]?.values[0]?.[0] as number || 0;
}

/** 分页查询历史记录（最新在前） */
export function getHistoryList(
  page: number = 1,
  pageSize: number = 20,
): HistoryRecord[] {
  const db = getDb();
  const offset = (page - 1) * pageSize;
  const stmt = db.prepare(
    `SELECT id, question_text AS questionText,
            answer_text AS answerText, provider, created_at AS createdAt
     FROM search_history
     ORDER BY created_at DESC
     LIMIT ? OFFSET ?`,
  );
  stmt.bind([pageSize, offset]);

  const rows: HistoryRecord[] = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject() as unknown as HistoryRecord);
  }
  stmt.free();
  return rows;
}

/** 删除单条记录 */
export function deleteHistoryRecord(id: number): void {
  const db = getDb();
  db.run("DELETE FROM search_history WHERE id = ?", [id]);
  saveDb();
}
