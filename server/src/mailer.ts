import { config } from './config';

// Sends email. Uses Resend (resend.com) when RESEND_API_KEY and MAIL_FROM are
// set in .env. Without them (while developing), the email is printed in the
// server's terminal instead, so links like password resets can still be tested.
export async function sendEmail(to: string, subject: string, text: string): Promise<void> {
  if (!config.mail.resendApiKey || !config.mail.from) {
    console.log(`\n----- Email (not sent: email isn't set up yet) -----\nTo: ${to}\nSubject: ${subject}\n\n${text}\n---------------------------------------------------\n`);
    return;
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.mail.resendApiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: config.mail.from, to, subject, text }),
  });
  if (!res.ok) {
    console.error(`Email to ${to} failed: ${res.status} ${await res.text().catch(() => '')}`);
  }
}