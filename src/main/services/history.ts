/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * 搜题记录 MySQL CRUD
 * 表: search_history (id, question_text, answer_text, provider, created_at)
 */

import { pool } from "./database";

export interface HistoryRecord {
  id?: number;
  questionText: string;
  answerText: string;
  provider?: string;
  createdAt?: string;
}

/** 保存一条搜题记录，返回自增 ID */
export async function saveHistory(record: HistoryRecord): Promise<number> {
  const [result] = await pool.execute(
    "INSERT INTO search_history (question_text,answer_text,provider) VALUES (?, ?, ?)",
    [record.questionText, record.answerText, record.provider || "deepseek"],
  );
  return (result as any).insertId;
}

/** 分页查询历史记录（最新在前） */
export async function getHistoryList(
  page: number = 1,
  pageSize: number = 20,
): Promise<HistoryRecord[]> {
  const offset = (page - 1) * pageSize;
  const [rows] = await pool.execute(
    `SELECT id,question_text AS questionText,
            answer_text AS answerText, provider, created_at AS createdAt
     FROM search_history
     ORDER BY created_at DESC
     LIMIT ${Math.floor(pageSize)} OFFSET ${Math.floor(offset)}`,
  );
  return rows as HistoryRecord[];
}

/** 删除单条记录 */
export async function deleteHistory(id: number): Promise<void> {
  await pool.execute("DELETE FROM search_history WHERE id = ?", [id]);
}
