// Strukturalna diagnostyka odrzucenia API Speediance: surowy kod, oczyszczony komunikat i endpoint bez parametrów.
// Nigdy nie zawiera tokenów, haseł, adresów e-mail, pełnych URL ani identyfikatorów w ścieżce.
const SECRET_WORDS = /\b(token|password|passwd|secret|bearer|authorization|cookie)\b(\s*[:=]\s*|\s+)\S+/gi;

export function sanitizeApiMessage(value, maxLength = 300) {
  if (typeof value !== 'string') return null;
  let text = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  if (!text) return null;
  text = text.replace(/https?:\/\/\S+/gi, '[url]')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]')
    .replace(SECRET_WORDS, '$1 [redacted]')
    .replace(/[A-Za-z0-9_\-+/=]{32,}/g, '[redacted]')
    .replace(/\s+/g, ' ');
  return text.slice(0, maxLength);
}

export function sanitizeApiEndpoint(apiPath) {
  if (typeof apiPath !== 'string') return 'unknown';
  const withoutQuery = apiPath.split(/[?#]/)[0].replace(/^https?:\/\/[^/]+/i, '');
  const segments = withoutQuery.split('/').map(segment => (/^\d{4,}$/.test(segment) || /^[0-9a-f]{16,}$/i.test(segment) ? ':id' : segment));
  const cleaned = segments.join('/').replace(/[^A-Za-z0-9/_:.-]/g, '').slice(0, 120);
  return cleaned || 'unknown';
}

export function describeApiRejection({ apiCode, envelope, apiPath } = {}) {
  const raw = [envelope?.message, envelope?.msg].find(value => typeof value === 'string' && value.trim());
  return { apiCode: Number.isFinite(Number(apiCode)) ? Number(apiCode) : null, apiMessage: sanitizeApiMessage(raw), apiEndpoint: sanitizeApiEndpoint(apiPath) };
}
