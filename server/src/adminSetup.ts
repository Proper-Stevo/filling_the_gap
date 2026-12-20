import { pool } from './db';
import { appLink, newSecret } from './totp';

// Makes an account site support, with its 6-digit sign-in code turned on at
// the same moment. Only someone with access to the server can run this, so
// nobody who merely knows the password can attach their own phone.
// Also signs the account out everywhere, so every login after this one
// has to come through the code.
export async function makeStaff(email: string, role: 'admin' | 'support' = 'admin') {
  const secret = newSecret();
  const { rows } = await pool.query(
    `UPDATE users
        SET site_role = $2, totp_secret = $3, totp_enabled_at = now(), totp_last_step = NULL,
            token_version = token_version + 1
      WHERE email = $1 AND deleted_at IS NULL
      RETURNING id, full_name, email`,
    [email, role, secret],
  );
  if (!rows.length) return null;
  return { id: rows[0].id as string, name: rows[0].full_name as string, email: rows[0].email as string, secret, link: appLink(secret, rows[0].email) };
}

// Gives an existing staff account a brand-new code (lost or new phone).
export async function newCode(email: string) {
  const { rows } = await pool.query(`SELECT site_role FROM users WHERE email = $1 AND deleted_at IS NULL`, [email]);
  if (!rows.length || !rows[0].site_role) return null;
  return makeStaff(email, rows[0].site_role);
}

// Takes the support role (and its code) away.
export async function removeStaff(email: string) {
  const { rows } = await pool.query(
    `UPDATE users SET site_role = NULL, totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL,
                      token_version = token_version + 1
      WHERE email = $1 AND deleted_at IS NULL RETURNING full_name`,
    [email],
  );
  return rows[0]?.full_name as string | undefined;
}