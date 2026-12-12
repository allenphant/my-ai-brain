/**
 * 決定 OAuth issuer / MCP resource 用的公開網址。
 *
 * 優先用明確設定的 PUBLIC_BASE_URL；沒有設定時，只接受 Cloud Run（*.run.app）主機名稱，
 * 因為 Cloud Run 只會把屬於這個服務的主機名稱送進來，不能任意偽造。
 * cloudfunctions.net 網址會在路徑前面多一段函式名稱，不適合當 issuer，因此不自動採用。
 */

const RUN_APP_HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)?\.run\.app$/;

export function detectPublicBaseUrl({ configured = '', host = '' } = {}) {
  const explicit = String(configured || '').trim().replace(/\/+$/, '');
  if (explicit) return explicit;
  const normalizedHost = String(host || '').trim().toLowerCase();
  if (RUN_APP_HOST.test(normalizedHost)) return `https://${normalizedHost}`;
  return '';
}
