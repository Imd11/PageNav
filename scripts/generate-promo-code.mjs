import { createHash, randomBytes } from 'crypto';

function parseArgs(argv) {
  const args = {
    campaign: 'manual',
    days: 30,
    maxRedemptions: 1,
    expiresAt: null,
    notes: '',
    code: '',
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    const next = argv[index + 1];

    switch (token) {
      case '--campaign':
        args.campaign = next || args.campaign;
        index += 1;
        break;
      case '--days':
        args.days = Number.parseInt(next || '', 10) || args.days;
        index += 1;
        break;
      case '--max-redemptions':
        args.maxRedemptions = Number.parseInt(next || '', 10) || args.maxRedemptions;
        index += 1;
        break;
      case '--expires-at':
        args.expiresAt = next || null;
        index += 1;
        break;
      case '--notes':
        args.notes = next || '';
        index += 1;
        break;
      case '--code':
        args.code = next || '';
        index += 1;
        break;
      default:
        break;
    }
  }

  return args;
}

function generateReadableCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(12);
  const segments = [];

  for (let segmentIndex = 0; segmentIndex < 3; segmentIndex += 1) {
    let segment = '';
    for (let charIndex = 0; charIndex < 4; charIndex += 1) {
      const byte = bytes[segmentIndex * 4 + charIndex];
      segment += alphabet[byte % alphabet.length];
    }
    segments.push(segment);
  }

  return `PNAV-${segments.join('-')}`;
}

function normalizePromoCode(value) {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function hashPromoCode(value) {
  return createHash('sha256').update(normalizePromoCode(value)).digest('hex');
}

function escapeSqlString(value) {
  return String(value).replace(/'/g, "''");
}

const options = parseArgs(process.argv.slice(2));
const plainCode = options.code || generateReadableCode();
const normalizedCode = normalizePromoCode(plainCode);
const codeHash = hashPromoCode(plainCode);
const codePrefix = normalizedCode.slice(0, 8);
const expiresAtSql = options.expiresAt ? `'${escapeSqlString(options.expiresAt)}'::timestamptz` : 'null';
const notesSql = options.notes ? `'${escapeSqlString(options.notes)}'` : 'null';

const insertSql = `insert into public.promo_codes (
  code_hash,
  code_prefix,
  campaign,
  grant_days,
  max_redemptions,
  expires_at,
  notes
)
values (
  '${codeHash}',
  '${codePrefix}',
  '${escapeSqlString(options.campaign)}',
  ${options.days},
  ${options.maxRedemptions},
  ${expiresAtSql},
  ${notesSql}
);`;

console.log(`Plain code: ${plainCode}`);
console.log(`Normalized: ${normalizedCode}`);
console.log(`SHA-256: ${codeHash}`);
console.log('');
console.log('SQL to paste into Supabase SQL Editor:');
console.log(insertSql);
