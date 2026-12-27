/**
 * Database-backed persistence for Gemini Agent confirmation tokens and message action cards.
 *
 * Ensures single-use 5-minute confirmation tokens survive server restarts and work across
 * multiple Node instances, and persisted action cards survive browser refreshes.
 */
import crypto from "crypto";
import { pool } from "../../db";

export type ConfirmTokenKind =
  | "cancel"
  | "reschedule"
  | "support_ticket"
  | "submit_review"
  | "join_waitlist"
  | "add_family_member"
  | "dispute"
  | "provider_payout"
  | "log_health_metric"
  | "log_medication_dose"
  | "redeem_gift_card"
  | "add_medication"
  | "save_address"
  | "leave_waitlist"
  | "admin_confirm";

const TOKEN_TTL_MS = 5 * 60 * 1000;
let initPromise: Promise<void> | null = null;

export async function ensureAgentTables(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS agent_action_tokens (
          token TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          payload JSONB NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL,
          used BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
      `);
      await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_agent_action_tokens_user_expires
        ON agent_action_tokens (user_id, expires_at);
      `);
      await pool.query(`
        ALTER TABLE messages ADD COLUMN IF NOT EXISTS actions JSONB;
      `);
    })().catch((err) => {
      initPromise = null;
      console.error("[agent-db] init warning:", err?.message || err);
    });
  }
  await initPromise;
}

export async function mintConfirmTokenDb(
  userId: string,
  kind: ConfirmTokenKind,
  payload: Record<string, any>,
): Promise<{ token: string; expiresAt: number }> {
  await ensureAgentTables();
  const token = crypto.randomBytes(24).toString("hex");
  const expiresAtDate = new Date(Date.now() + TOKEN_TTL_MS);
  await pool.query(
    `INSERT INTO agent_action_tokens (token, user_id, kind, payload, expires_at, used)
     VALUES ($1, $2, $3, $4, $5, FALSE)`,
    [token, userId, kind, JSON.stringify(payload), expiresAtDate],
  );
  // Opportunistic cleanup of expired tokens (lightweight)
  if (Math.random() < 0.1) {
    pool.query(`DELETE FROM agent_action_tokens WHERE expires_at < NOW() - INTERVAL '1 hour' OR used = TRUE`).catch(() => {});
  }
  return { token, expiresAt: expiresAtDate.getTime() };
}

export async function consumeConfirmTokenDb(
  token: string,
  userId: string,
): Promise<
  | { ok: true; kind: ConfirmTokenKind; payload: Record<string, any> }
  | { ok: false; message: string }
> {
  await ensureAgentTables();
  const { rows } = await pool.query(
    `UPDATE agent_action_tokens
        SET used = TRUE
      WHERE token = $1
        AND user_id = $2
        AND used = FALSE
        AND expires_at > NOW()
      RETURNING kind, payload`,
    [token, userId],
  );
  if (rows[0]) {
    return {
      ok: true,
      kind: rows[0].kind as ConfirmTokenKind,
      payload: (rows[0].payload || {}) as Record<string, any>,
    };
  }
  const check = await pool.query(
    `SELECT user_id, used, expires_at FROM agent_action_tokens WHERE token = $1`,
    [token],
  );
  if (!check.rows[0]) {
    return { ok: false, message: "Confirmation link is invalid or expired." };
  }
  if (check.rows[0].user_id !== userId) {
    return { ok: false, message: "Forbidden confirmation token." };
  }
  if (check.rows[0].used) {
    return { ok: false, message: "This action was already executed." };
  }
  return { ok: false, message: "Confirmation expired. Please ask the assistant again." };
}

export async function saveMessageActions(messageId: number, actions: unknown[]): Promise<void> {
  if (!actions || actions.length === 0) return;
  await ensureAgentTables();
  await pool.query(
    `UPDATE messages SET actions = $1 WHERE id = $2`,
    [JSON.stringify(actions), messageId],
  ).catch((err) => console.error("[agent-db] saveMessageActions:", err?.message || err));
}

export async function getMessagesWithActions(conversationId: number): Promise<
  Array<{
    id: number;
    conversationId: number;
    role: string;
    content: string;
    createdAt: Date;
    actions: any[];
  }>
> {
  await ensureAgentTables();
  const { rows } = await pool.query(
    `SELECT id, conversation_id, role, content, created_at, actions
       FROM messages
      WHERE conversation_id = $1
      ORDER BY created_at ASC, id ASC`,
    [conversationId],
  );
  return rows.map((r) => ({
    id: r.id,
    conversationId: r.conversation_id,
    role: r.role,
    content: r.content,
    createdAt: r.created_at,
    actions: Array.isArray(r.actions) ? r.actions : [],
  }));
}
