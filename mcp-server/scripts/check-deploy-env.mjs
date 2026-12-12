#!/usr/bin/env node
/**
 * firebase deploy 的 predeploy 檢查。
 * Firebase 會把 mcp-server/.env 與 .env.<專案> 的內容當成函式環境變數上傳，
 * 所以這些檔案不能放金鑰；本機開發用的金鑰請放 .env.local（只給模擬器與本機使用）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FORBIDDEN = ['FIREBASE_SERVICE_ACCOUNT_KEY', 'MCP_API_KEY', 'OAUTH_TOKEN_SECRET', 'GOOGLE_APPLICATION_CREDENTIALS'];

export function findForbiddenKeys(content) {
  const found = [];
  for (const line of String(content).split(/\r?\n/)) {
    const m = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=/);
    if (m && FORBIDDEN.includes(m[1])) found.push(m[1]);
  }
  return found;
}

export function checkDir(dir) {
  const problems = [];
  for (const name of fs.readdirSync(dir)) {
    if (!/^\.env(\..+)?$/.test(name) || name === '.env.local' || name === '.env.example') continue;
    const keys = findForbiddenKeys(fs.readFileSync(path.join(dir, name), 'utf8'));
    if (keys.length) problems.push(`${name}: ${keys.join(', ')}`);
  }
  if (fs.existsSync(path.join(dir, 'service-account.json'))) {
    // firebase.json 的 ignore 已排除，這裡只提醒
    console.warn('[check-deploy-env] 偵測到 service-account.json，已由 firebase.json ignore 排除，不會上傳。');
  }
  return problems;
}

const isDirect = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isDirect) {
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const problems = checkDir(dir);
  if (problems.length) {
    console.error('[check-deploy-env] 以下檔案含有不該上傳的金鑰，請把它們移到 .env.local 後再部署：');
    for (const p of problems) console.error(`  - ${p}`);
    console.error('機密請用：firebase functions:secrets:set <名稱>');
    process.exit(1);
  }
  console.log('[check-deploy-env] OK');
}
