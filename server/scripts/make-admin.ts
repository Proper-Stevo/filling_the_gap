// Makes an existing account the site admin, so it can open the support queue.
//   npm run make-admin -- you@example.com
// To take the role away again:
//   npm run make-admin -- you@example.com --remove
import { pool } from '../src/db';

async function main() {
  const email = process.argv[2];
  const remove = process.argv.includes('--remove');
  if (!email) {
    console.error('Give the email of the account: npm run make-admin -- you@example.com');
    process.exit(1);
  }
  const { rows } = await pool.query(
    `UPDATE users SET site_role = $2 WHERE email = $1 AND deleted_at IS NULL RETURNING full_name`,
    [email, remove ? null : 'admin'],
  );
  if (!rows.length) {
    console.error(`No account found for ${email}. Sign up on the site first, then run this again.`);
    process.exit(1);
  }
  console.log(remove ? `${rows[0].full_name} is no longer the site admin.` : `${rows[0].full_name} is now the site admin. Sign out and back in to see Support.`);
}

main().finally(() => pool.end());