import type { Pool } from 'mysql2/promise'
import { rows } from '../../db.js'
import { validSession } from '../account/access.js'

export const inviteStatus = `CASE WHEN i.redeemed_by IS NOT NULL THEN 'used' WHEN i.revoked THEN 'revoked'
  WHEN i.expires_at<=UTC_TIMESTAMP() THEN 'expired' ELSE 'available' END`
export const expiring = `(${inviteStatus})='available' AND i.expires_at<=UTC_TIMESTAMP()+INTERVAL 72 HOUR`
export const auditSelect = `SELECT a.id, u.username, a.action, a.target, a.created_at,
  COALESCE(t.username, CONCAT(i.batch, ' · …', i.suffix)) AS target_name
  FROM aye_audit a JOIN aye_users u ON u.id=a.actor_id
  LEFT JOIN aye_users t ON t.id=a.target AND (a.action LIKE 'user.%' OR a.action='auth.login')
  LEFT JOIN aye_invites i ON i.id=a.target AND a.action LIKE 'invite.%'`

// created_at follows the database calendar. Use one anchor for both series, even across midnight.
export async function overview(db: Pool) {
    const [[counts], codes, versions, recent] = await Promise.all([
        rows(
            db,
            `SELECT CURRENT_DATE AS today, (SELECT COUNT(*) FROM aye_users) AS users,
  (SELECT COUNT(*) FROM aye_sessions s WHERE ${validSession}) AS sessions,
  (SELECT COUNT(DISTINCT s.user_id) FROM aye_sessions s WHERE ${validSession}) AS owners`,
        ),
        rows(
            db,
            `SELECT ${inviteStatus} AS status, COUNT(*) AS amount, COUNT(IF(${expiring},1,NULL)) AS expiring
  FROM aye_invites i GROUP BY status`,
        ),
        rows(
            db,
            `SELECT client_version AS version, COUNT(*) AS amount FROM aye_sessions s WHERE ${validSession}
  GROUP BY client_version ORDER BY amount DESC, client_version LIMIT 10`,
        ),
        rows(db, `${auditSelect} WHERE a.action<>'auth.login' ORDER BY a.id DESC LIMIT 5`),
    ])
    const dates = Array.from({ length: 30 }, (_, index) =>
        new Date(Date.parse(counts.today + 'T00:00:00Z') - (29 - index) * 86400000).toISOString().slice(0, 10),
    )
    const [users, logins] = await Promise.all([
        rows(db, 'SELECT DATE(created_at) AS day, COUNT(*) AS amount FROM aye_users WHERE created_at>=? GROUP BY day', [
            dates[0],
        ]),
        rows(
            db,
            "SELECT DATE(created_at) AS day, COUNT(DISTINCT actor_id) AS amount FROM aye_audit WHERE action='auth.login' AND created_at>=? GROUP BY day",
            [dates[0]],
        ),
    ])
    const trend = dates.map((day) => ({
        day,
        registrations: users.find((r) => r.day === day)?.amount ?? 0,
        logins: logins.find((r) => r.day === day)?.amount ?? 0,
    }))
    const invites = { available: 0, used: 0, expired: 0, revoked: 0, expiring: 0 }
    for (const entry of codes) {
        invites[entry.status as keyof typeof invites] = entry.amount
        invites.expiring += entry.expiring
    }
    return { ...counts, trend, invites, versions, recent, updatedAt: new Date().toISOString() }
}
