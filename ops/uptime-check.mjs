#!/usr/bin/env node
/**
 * Uptime monitor for /api/health (BR-43).
 * Sends an SMTP alert to ALERT_EMAIL if the health check fails.
 */
import nodemailer from 'nodemailer';

const HEALTH_URL = process.env.HEALTHCHECK_URL || 'http://localhost:3002/api/health';
const TOKEN = process.env.HEALTHCHECK_TOKEN || '';
const ALERT_EMAIL = process.env.ALERT_EMAIL || process.env.SMTP_FROM || '';

async function sendAlert(reason) {
  console.error(`[UPTIME ALERT] ${new Date().toISOString()} — ${reason}`);
  if (!process.env.SMTP_USER || !ALERT_EMAIL) return;

  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: Number(process.env.SMTP_PORT) || 587,
    secure: false,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });

  await transporter.sendMail({
    from: process.env.SMTP_FROM || 'info@superbeeaeronautics.com',
    to: ALERT_EMAIL,
    subject: '[ALERT] SUPERBEE PMO Health Check Failed',
    text: `Health check failed at ${new Date().toISOString()}\nURL: ${HEALTH_URL}\nReason: ${reason}`,
  });
}

async function main() {
  try {
    const res = await fetch(HEALTH_URL, {
      headers: { 'X-Healthcheck-Token': TOKEN },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      await sendAlert(`HTTP ${res.status} ${res.statusText}`);
      process.exit(1);
    }
    const body = await res.json();
    console.log(`[OK] ${body.status} (${body.timestamp})`);
  } catch (err) {
    await sendAlert(err.message || String(err));
    process.exit(1);
  }
}

main();
