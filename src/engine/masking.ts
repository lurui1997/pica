import type { MaskAction, MaskRuleConfig } from '../types/pica';

export interface MaskFinding {
  id: string;
  ruleId: string;
  kind: string;
  placeholder: string;
  originalPreview: string; // Never store full raw value in audit records
  length: number;
  action: MaskAction;
  occurrences: number;
}

export interface MaskResult {
  maskedText: string;
  blocked: boolean;
  blockReason?: string;
  findings: MaskFinding[];
  placeholderToReal: Record<string, string>;
}

/** Deterministic short base36 hash so identical secrets keep identical placeholders (prompt cache safe). */
function deterministicTag(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36).padStart(6, '0').slice(0, 6);
}

/** Mask preview that keeps only prefix & length — original value never hits disk/audit logs. */
function safePreview(raw: string): string {
  if (raw.length <= 6) return `${raw.slice(0, 2)}••••`;
  return `${raw.slice(0, 4)}••••(${raw.length} chars)`;
}

/** Standard Luhn checksum validation for credit/debit cards (13–19 digits). */
export function isValidLuhn(digits: string): boolean {
  const clean = digits.replace(/[\s-]/g, '');
  if (!/^\d{13,19}$/.test(clean)) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = clean.length - 1; i >= 0; i--) {
    let d = parseInt(clean[i], 10);
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

/** Chinese 18-digit Resident ID checksum validator. */
export function isValidChineseId(id: string): boolean {
  if (!/^[1-9]\d{5}(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{3}[\dXx]$/.test(id)) {
    return false;
  }
  const year = Number(id.slice(6, 10));
  const month = Number(id.slice(10, 12));
  const day = Number(id.slice(12, 14));
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (day > daysInMonth[month - 1]) return false;
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
  const codes = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'];
  let sum = 0;
  for (let i = 0; i < 17; i++) {
    sum += parseInt(id[i], 10) * weights[i];
  }
  return codes[sum % 11] === id[17].toUpperCase();
}

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
  if (parts[0] === 192 && parts[1] === 168) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  if (parts[0] === 169 && parts[1] === 254) return true;
  return false;
}

function isExampleEmail(email: string): boolean {
  const lower = email.toLowerCase();
  return (
    lower.endsWith('@example.com') ||
    lower.endsWith('@example.org') ||
    lower.endsWith('.test') ||
    lower.endsWith('.invalid')
  );
}

interface DetectorDef {
  ruleId: string;
  kind: string;
  regex: RegExp;
  validate?: (match: string) => boolean;
}

const DETECTORS: DetectorDef[] = [
  {
    ruleId: 'private_keys',
    kind: 'PRIVATE_KEY',
    regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  },
  {
    ruleId: 'db_urls',
    kind: 'DB_CRED',
    regex: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/([^:\s/@]+:[^\s/]+)@/gi,
  },
  {
    ruleId: 'jwt_tokens',
    kind: 'JWT_TOKEN',
    regex: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  },
  {
    ruleId: 'api_keys',
    kind: 'API_KEY',
    regex:
      /\b(?:sk-ant-[A-Za-z0-9_-]{12,}|sk-proj-[A-Za-z0-9_-]{12,}|sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{12,})\b/g,
  },
  {
    ruleId: 'emails',
    kind: 'EMAIL',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    validate: (m) => !isExampleEmail(m),
  },
  {
    ruleId: 'bank_cards',
    kind: 'CARD_NUM',
    regex: /\b(?:\d[ -]?){13,19}\b/g,
    validate: (m) => isValidLuhn(m),
  },
  {
    ruleId: 'cn_phone_id',
    kind: 'ID_NUM',
    regex: /\b[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]\b/g,
    validate: (m) => isValidChineseId(m),
  },
  {
    ruleId: 'cn_phone_id',
    kind: 'PHONE',
    regex: /(?<!\d)1[3-9]\d{9}(?!\d)/g,
  },
  {
    ruleId: 'public_ip',
    kind: 'PUBLIC_IP',
    regex: /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g,
    validate: (m) => !isPrivateIpv4(m),
  },
];

export function runPrivacyMasking(
  input: string,
  rules: MaskRuleConfig[],
  customWords: string[],
  neverMaskList: string[],
  enabled: boolean
): MaskResult {
  if (!enabled || !input) {
    return {
      maskedText: input,
      blocked: false,
      findings: [],
      placeholderToReal: {},
    };
  }

  const ruleMap = new Map<string, MaskRuleConfig>();
  for (const r of rules) ruleMap.set(r.id, r);

  const neverSet = new Set(neverMaskList.map((s) => s.trim()).filter(Boolean));
  const placeholderToReal: Record<string, string> = {};
  const findingMap = new Map<string, MaskFinding>();

  let output = input;
  let blocked = false;
  let blockReason: string | undefined;

  const registerMatch = (
    raw: string,
    ruleId: string,
    kind: string,
    action: MaskAction
  ): string => {
    if (neverSet.has(raw)) return raw;
    // Do not double-mask already created placeholders
    if (/^\{\{[A-Z0-9_]+_[a-z0-9]{6}\}\}$/.test(raw)) return raw;

    const tag = deterministicTag(`${kind}:${raw}`);
    const placeholder = `{{${kind}_${tag}}}`;

    const existing = findingMap.get(placeholder);
    if (existing) {
      existing.occurrences += 1;
    } else {
      findingMap.set(placeholder, {
        id: `${kind}-${tag}`,
        ruleId,
        kind,
        placeholder,
        originalPreview: safePreview(raw),
        length: raw.length,
        action,
        occurrences: 1,
      });
    }

    if (action === 'block') {
      blocked = true;
      blockReason = `命中拦截策略 [${kind}]：请求已在本地中止，未向任何厂商外发。`;
      return placeholder;
    }

    if (action === 'warn') {
      return raw;
    }

    placeholderToReal[placeholder] = raw;
    return placeholder;
  };

  for (const detector of DETECTORS) {
    const cfg = ruleMap.get(detector.ruleId);
    if (!cfg || !cfg.enabled) continue;

    if (detector.ruleId === 'db_urls') {
      output = output.replace(detector.regex, (full, cred: string) => {
        const replaced = registerMatch(cred, detector.ruleId, detector.kind, cfg.action);
        return full.replace(cred, replaced);
      });
    } else {
      output = output.replace(detector.regex, (match) => {
        if (detector.validate && !detector.validate(match)) return match;
        return registerMatch(match, detector.ruleId, detector.kind, cfg.action);
      });
    }
  }

  // Custom dictionary terms: prefer the longest match to avoid partial masking.
  const orderedCustomWords = customWords
    .map((word) => word.trim())
    .sort((a, b) => b.length - a.length);
  for (const rawWord of orderedCustomWords) {
    const word = rawWord.trim();
    if (!word || neverSet.has(word)) continue;
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'g');
    const generated = new Set(Object.keys(placeholderToReal));
    if (generated.size === 0) {
      output = output.replace(regex, (m) => registerMatch(m, 'custom', 'CUSTOM', 'mask'));
    } else {
      output = output
        .split(/(\{\{[A-Z0-9_]+_[a-z0-9]{6}\}\})/g)
        .map((part) =>
          generated.has(part)
            ? part
            : part.replace(regex, (m) => registerMatch(m, 'custom', 'CUSTOM', 'mask'))
        )
        .join('');
    }
  }

  return {
    maskedText: output,
    blocked,
    blockReason,
    findings: Array.from(findingMap.values()),
    placeholderToReal,
  };
}

/** Restores every placeholder in model replies (streaming text & tool call args) back to real values locally. */
export function restoreMaskedText(
  modelReply: string,
  placeholderToReal: Record<string, string>
): string {
  let restored = modelReply;
  for (const [placeholder, real] of Object.entries(placeholderToReal)) {
    restored = restored.split(placeholder).join(real);
  }
  return restored;
}
