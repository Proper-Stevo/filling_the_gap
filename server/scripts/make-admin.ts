// Makes an existing account the site admin, with its 6-digit sign-in code
// set up right here in the terminal.
//   npm run make-admin -- you@example.com
// New or lost phone? Make a brand-new code (the old one stops working):
//   npm run make-admin -- you@example.com --reset-code
// Take the admin role away:
//   npm run make-admin -- you@example.com --remove
import readline from 'readline/promises';
import QRCode from 'qrcode';
import { makeStaff, newCode, removeStaff } from '../src/adminSetup';
import { pool } from '../src/db';
import { checkCode } from '../src/totp';

async function main() {
  const email = process.argv[2];
  if (!email || email.startsWith('--')) {
    console.error('Give the email of the account: npm run make-admin -- you@example.com');
    process.exitCode = 1;
    return;
  }

  if (process.argv.includes('--remove')) {
    const name = await removeStaff(email);
    console.log(name ? `${name} is no longer the site admin.` : `No account found for ${email}.`);
    return;
  }

  const reset = process.argv.includes('--reset-code');
  const made = reset ? await newCode(email) : await makeStaff(email);
  if (!made) {
    console.error(reset
      ? `${email} is not a site admin (or has no account).`
      : `No account found for ${email}. Sign up on the site first, then run this again.`);
    process.exitCode = 1;
    return;
  }

  console.log(`\n${made.name} is ${reset ? 'getting a new sign-in code' : 'now the site admin'}.`);
  console.log('Scan this with an authenticator app on your phone');
  console.log('(Google Authenticator, Microsoft Authenticator, Authy, 1Password or iPhone Passwords):\n');
  console.log(await QRCode.toString(made.link, { type: 'terminal', small: true }));
  console.log(`Can't scan it? Type this key into the app instead:\n  ${made.secret.match(/.{1,4}/g)!.join(' ')}\n`);

  // Confirm the phone is set up before finishing.
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    for (let tries = 0; tries < 5; tries++) {
      const typed = await rl.question('Type the 6-digit code your app shows: ');
      if (checkCode(made.secret, typed, null) !== null) {
        console.log('\nDone. Signing in to Support now takes your password and a code from your phone.');
        console.log('Every older login for this account was signed out.');
        return;
      }
      console.log("That code doesn't match. Use the newest code for Filling in the Dash.");
    }
    console.log('\nThe code is saved, but it was never confirmed. Run this again with --reset-code to start over.');
  } finally {
    rl.close();
  }
}

main().finally(() => pool.end());