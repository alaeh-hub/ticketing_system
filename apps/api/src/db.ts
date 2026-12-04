import mysql from "mysql2/promise";
import type { Pool, PoolConnection, RowDataPacket } from "mysql2/promise";
import { config } from "./config";

export const pool: Pool = mysql.createPool({
  uri: config.databaseUrl,
  connectionLimit: 10,
  charset: "utf8mb4",
  timezone: "Z", // store/read UTC
  dateStrings: ["DATE"], // DATE columns come back as YYYY-MM-DD, not shifted Date objects
});

export type Db = Pool | PoolConnection;

/** Run a SELECT and return typed rows. */
export async function rows<T>(db: Db, sql: string, params: unknown[] = []): Promise<T[]> {
  const [r] = await (db as Pool).query<RowDataPacket[]>(sql, params as any[]);
  return r as unknown as T[];
}

/** Run INSERT/UPDATE/DELETE. */
export async function exec(db: Db, sql: string, params: unknown[] = []) {
  const [r] = await (db as Pool).query(sql, params as any[]);
  return r as { insertId: number; affectedRows: number };
}

/** Run `fn` inside a transaction; rolls back on error. */
export async function withTx<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}
