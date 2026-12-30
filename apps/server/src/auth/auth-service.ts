import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import type { ViewerContext, ViewerRole } from '@aigm/domain';
import type { CampaignDbHandle } from '../db/sqlite.js';

export interface AuthUser {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
  readonly isAdmin: boolean;
}

export interface CampaignMembership {
  readonly campaignId: string;
  readonly userId: string;
  readonly role: ViewerRole;
  readonly actorIds: readonly string[];
}

function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, keyHex] = stored.split(':');
  if (!salt || !keyHex) return false;
  const derived = scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return timingSafeEqual(derived, storedBuf);
}

export class AuthService {
  private readonly gmHash?: string;
  private readonly currentGmSessions = new Set<string>();

  constructor(
    private readonly handle: CampaignDbHandle,
    gmPassword?: string,
  ) {
    if (gmPassword) this.gmHash = hashPassword(gmPassword);
    this.ensureSoloGmUser();
  }

  private ensureSoloGmUser(): void {
    const existing = this.handle.sqlite
      .prepare('SELECT id FROM users WHERE username = ?')
      .get('gm') as { id: string } | undefined;
    if (existing) return;

    const now = new Date().toISOString();
    this.handle.sqlite
      .prepare(
        `INSERT INTO users (id, username, display_name, password_hash, is_admin, created_at)
         VALUES (?, ?, ?, ?, 1, ?)`,
      )
      .run('user-solo-gm', 'gm', 'Solo GM', hashPassword(randomBytes(32).toString('hex')), now);
  }

  getSoloGmUser(): AuthUser {
    const row = this.handle.sqlite
      .prepare('SELECT id, username, display_name, is_admin FROM users WHERE username = ?')
      .get('gm') as { id: string; username: string; display_name: string; is_admin: number };
    return {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      isAdmin: Boolean(row.is_admin),
    };
  }

  registerUser(params: {
    username: string;
    displayName: string;
    password: string;
    isAdmin?: boolean;
  }): AuthUser {
    const id = `user-${randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    this.handle.sqlite
      .prepare(
        `INSERT INTO users (id, username, display_name, password_hash, is_admin, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.username.trim().toLowerCase(),
        params.displayName.trim(),
        hashPassword(params.password),
        params.isAdmin ? 1 : 0,
        now,
      );

    return {
      id,
      username: params.username.trim().toLowerCase(),
      displayName: params.displayName.trim(),
      isAdmin: Boolean(params.isAdmin),
    };
  }

  login(username: string, password: string): { token: string; user: AuthUser } | null {
    const row = this.handle.sqlite
      .prepare(
        'SELECT id, username, display_name, password_hash, is_admin FROM users WHERE username = ?',
      )
      .get(username.trim().toLowerCase()) as
      | {
          id: string;
          username: string;
          display_name: string;
          password_hash: string;
          is_admin: number;
        }
      | undefined;

    // Never authenticate against the legacy built-in GM password. Existing
    // accounts and their campaign memberships remain intact.
    const hash = row?.username === 'gm' ? this.gmHash : row?.password_hash;
    if (!row || !hash || !verifyPassword(password, hash)) {
      return null;
    }

    const token = randomBytes(24).toString('hex');
    const now = new Date();
    const expires = new Date(now.getTime() + 1000 * 60 * 60 * 24 * 30);
    this.handle.sqlite
      .prepare('INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .run(token, row.id, expires.toISOString(), now.toISOString());

    if (row.username === 'gm') this.currentGmSessions.add(token);
    return {
      token,
      user: {
        id: row.id,
        username: row.username,
        displayName: row.display_name,
        isAdmin: Boolean(row.is_admin),
      },
    };
  }

  getUserByToken(token: string): AuthUser | null {
    const row = this.handle.sqlite
      .prepare(
        `SELECT u.id, u.username, u.display_name, u.is_admin, s.expires_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token = ?`,
      )
      .get(token) as
      | {
          id: string;
          username: string;
          display_name: string;
          is_admin: number;
          expires_at: string;
        }
      | undefined;

    if (!row || (row.username === 'gm' && !this.currentGmSessions.has(token))) return null;
    if (Date.parse(row.expires_at) <= Date.now()) {
      this.logout(token);
      return null;
    }

    return {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      isAdmin: Boolean(row.is_admin),
    };
  }

  logout(token: string) {
    this.currentGmSessions.delete(token);
    this.handle.sqlite.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }

  setCampaignMember(params: {
    campaignId: string;
    userId: string;
    role: ViewerRole;
    actorIds?: readonly string[];
  }): void {
    const now = new Date().toISOString();
    this.handle.sqlite
      .prepare(
        `INSERT INTO campaign_members (campaign_id, user_id, role, actor_ids_json, joined_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(campaign_id, user_id) DO UPDATE SET
           role = excluded.role,
           actor_ids_json = excluded.actor_ids_json`,
      )
      .run(
        params.campaignId,
        params.userId,
        params.role,
        JSON.stringify(params.actorIds ?? []),
        now,
      );
  }

  getViewerContext(campaignId: string, userId: string): ViewerContext | null {
    const row = this.handle.sqlite
      .prepare(
        'SELECT role, actor_ids_json FROM campaign_members WHERE campaign_id = ? AND user_id = ?',
      )
      .get(campaignId, userId) as { role: ViewerRole; actor_ids_json: string } | undefined;

    if (!row) return null;
    return {
      userId,
      role: row.role,
      actorIds: JSON.parse(row.actor_ids_json) as string[],
    };
  }
}
