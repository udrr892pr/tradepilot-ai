import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const edition = JSON.parse(readFileSync(new URL('briefing.json', root), 'utf8'));
const output = new URL('reminders.ics', root);
const app = 'https://udrr892pr.github.io/tradepilot-ai/';

function dateTime(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value)) throw new Error(`Invalid time: ${value}`);
  return new Date(value).toISOString().replace(/[-:]|\.000/g, '');
}

function calendarText(value) {
  return value.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/([,;])/g, '\\$1');
}

function fold(line) {
  const parts = [];
  let part = '';
  let bytes = 0;
  for (const character of line) {
    const size = Buffer.byteLength(character);
    if (bytes + size > 75) {
      parts.push(part);
      part = ' ';
      bytes = 1;
    }
    part += character;
    bytes += size;
  }
  return [...parts, part].join('\r\n');
}

const stamp = dateTime(edition.date + 'T00:00:00Z');
const items = [...(edition.events ?? []), ...(edition.checkpoints ?? [])];
const ids = new Set();
const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//TradePilot//Calendar Reminders//EN',
  'CALSCALE:GREGORIAN', 'X-WR-CALNAME:TradePilot Reminders', 'NAME:TradePilot Reminders'];

for (const { id, name, startsAt, impact, reminderMinutes = 10 } of items) {
  if (!name?.trim() || !impact?.trim() || !Number.isInteger(reminderMinutes) || reminderMinutes < 0 || reminderMinutes > 60) {
    throw new Error(`Invalid calendar entry: ${name}`);
  }
  const uid = createHash('sha256').update(id ?? `${name}\n${startsAt}`).digest('hex').slice(0, 32);
  if (ids.has(uid)) throw new Error(`Duplicate calendar entry: ${name}`);
  ids.add(uid);
  lines.push('BEGIN:VEVENT', `UID:${uid}@udrr892pr.github.io`, `DTSTAMP:${stamp}`, `DTSTART:${dateTime(startsAt)}`,
    `SUMMARY:${calendarText(name)}`, `DESCRIPTION:${calendarText(`${impact}\nOpen TradePilot: ${app}#calendar`)}`,
    `URL:${app}#calendar`, 'TRANSP:TRANSPARENT', 'BEGIN:VALARM', 'ACTION:DISPLAY',
    `TRIGGER:${reminderMinutes ? '-' : ''}PT${reminderMinutes}M`, `DESCRIPTION:${calendarText(name)}`, 'END:VALARM', 'END:VEVENT');
}

const calendar = [...lines, 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8') !== calendar) throw new Error('Run node scripts/build-calendar.mjs to refresh the calendar.');
} else writeFileSync(output, calendar);
