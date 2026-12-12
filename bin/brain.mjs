#!/usr/bin/env node
/**
 * My AI Brain CLI (`brain`)
 * 提供人類與 AI Agent（如 Antigravity 雲端 Session）統一的命令列介面管理知識庫
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createBrainCliService } from '../cli/brain-service.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function loadCliConfig() {
    const candidates = [
        path.join(REPO_ROOT, '.brainrc.json'),
        path.join(os.homedir(), '.config', 'my-ai-brain', 'config.json')
    ];
    let fileConfig = {};
    for (const filePath of candidates) {
        if (fs.existsSync(filePath)) {
            try {
                fileConfig = JSON.parse(fs.readFileSync(filePath, 'utf8'));
                break;
            } catch {}
        }
    }

    const defaultKeyPath = path.join(REPO_ROOT, 'mcp-server', 'service-account.json');
    return {
        appId: process.env.APP_ID || fileConfig.appId || 'my-personal-ai-brain',
        uid: process.env.DEFAULT_USER_UID || fileConfig.uid || '',
        serviceAccountKey: process.env.FIREBASE_SERVICE_ACCOUNT_KEY
            || fileConfig.serviceAccountKey
            || (fs.existsSync(defaultKeyPath) ? defaultKeyPath : '')
    };
}

function printHelp() {
    const help = `
My AI Brain CLI (brain)

用法:
  brain <command> [args] [options]

查詢與檢視:
  brain stats                                  顯示全庫健康度統計（實質筆記／佔位／重複／分類）
  brain categories                             列出所有分類與卡片數
  brain list [category] [--limit 25]           列出分類卡片（預設 inbox）
        [--status all|real|stub|none|untagged]
        [--domain all|threads|instagram|github|youtube|x|other_web|text_only]
        [--query "關鍵字"]
  brain get <category> <cardId>                讀取卡片完整資料與筆記正文
  brain search <query> [--limit 20]            跨全庫搜尋（含手寫筆記 noteSearchText）
  brain stubs [--cat <col>] [--limit 30]       列出「正文受防護／佔位筆記」卡片清單
  brain dedup                                  掃描並列出全庫重複網址群組

寫入與整理（含防呆與軟刪除護欄）:
  brain add <text> [--cat inbox] [--note "..."] [--tags "tag1,tag2"] [--force]
                                               新增卡片（自動去追蹤參數與重複偵測）
  brain edit <category> <cardId> --text "..."  修改卡片文字（自動去追蹤參數並同步 cardSearchText）
  brain note <category> <cardId> (--text "..." | --file <path>) [--title "..."] [--replace-stub] [--replace]
                                               補充或更新卡片筆記並同步 noteSearchText 索引
  brain move <cardId> --from <src> --to <dst> [--dry-run]
                                               原子搬移卡片與子集合筆記
  brain delete <category> <cardId> [--hard]    刪除卡片（預設軟刪除進 trash 垃圾桶）
  brain trash [--limit 20]                     檢視垃圾桶清單
  brain restore <trashId>                      從垃圾桶一鍵還原卡片與筆記
  brain backfill-index [--dry-run] [--limit 200]
                                               為既有筆記補齊 noteSearchText 搜尋索引

通用選項:
  --json                                       以純 JSON 輸出（建議 Agent 使用）
  --uid <uid>                                  覆寫 DEFAULT_USER_UID
  --app-id <id>                                覆寫 APP_ID
  --key <path>                                 覆寫 FIREBASE_SERVICE_ACCOUNT_KEY
  -h, --help                                   顯示說明

環境變數或設定檔 (~/.config/my-ai-brain/config.json 或 .brainrc.json):
  DEFAULT_USER_UID, FIREBASE_SERVICE_ACCOUNT_KEY, APP_ID
`.trim();
    console.log(help);
}

function formatHumanOutput(command, data) {
    if (command === 'categories') {
        data.forEach(c => console.log(`${c.id.padEnd(22)} ${String(c.count).padStart(4)}  ${c.name} (${c.type})`));
        return;
    }
    if (command === 'stats') {
        console.log(`總卡片數: ${data.total} | 有實質筆記: ${data.real} | 正文受防護(Stub): ${data.stub} | 尚未研讀: ${data.none} | 無 Tag: ${data.untagged} | 重複網址組: ${data.duplicateUrlGroups}`);
        console.log('--- 各分類分佈 ---');
        data.categories.forEach(c => console.log(`  ${c.name} (${c.id}): ${c.count}`));
        return;
    }
    if (command === 'list') {
        console.log(`[${data.category}] 符合 ${data.matchedCount} / 共 ${data.totalInCategory} 張（顯示 ${data.returnedCount} 張）`);
        data.items.forEach((it, idx) => {
            console.log(`${idx + 1}. [${it.id}] (${it.researchStatus}) ${it.text.replace(/\n/g, ' ').slice(0, 90)}`);
        });
        return;
    }
    if (command === 'search') {
        console.log(`搜尋 "${data.query}"：共命中 ${data.totalMatches} 張（顯示 ${data.returnedCount} 張）`);
        data.results.forEach((r, idx) => {
            console.log(`${idx + 1}. [${r.categoryName}/${r.id}] (score:${r.score}, ${r.researchStatus}) ${r.text.replace(/\n/g, ' ').slice(0, 90)}`);
        });
        return;
    }
    if (command === 'stubs') {
        console.log(`共 ${data.totalStubs} 張佔位筆記（顯示 ${data.returnedCount} 張）`);
        data.items.forEach((it, idx) => {
            console.log(`${idx + 1}. [${it.categoryName}/${it.id}] ${it.text.replace(/\n/g, ' ').slice(0, 90)}`);
        });
        return;
    }
    if (command === 'dedup') {
        console.log(`共偵測到 ${data.totalDuplicateGroups} 組重複網址`);
        data.groups.forEach((g, idx) => {
            console.log(`${idx + 1}. (${g.count} 張) ${g.normalizedUrl}`);
            g.cards.forEach(c => console.log(`   - [${c.categoryName}/${c.id}] (${c.researchStatus}) ${c.text.replace(/\n/g, ' ').slice(0, 70)}`));
        });
        return;
    }
    console.log(JSON.stringify(data, null, 2));
}

export async function runCli(argv = process.argv.slice(2)) {
    const parsed = parseArgs({
        args: argv,
        allowPositionals: true,
        strict: false,
        options: {
            json: { type: 'boolean', default: false },
            help: { type: 'boolean', short: 'h', default: false },
            limit: { type: 'string' },
            status: { type: 'string' },
            domain: { type: 'string' },
            query: { type: 'string' },
            cat: { type: 'string' },
            note: { type: 'string' },
            tags: { type: 'string' },
            force: { type: 'boolean', default: false },
            text: { type: 'string' },
            file: { type: 'string' },
            title: { type: 'string' },
            replace: { type: 'boolean', default: false },
            'replace-stub': { type: 'boolean', default: false },
            from: { type: 'string' },
            to: { type: 'string' },
            'dry-run': { type: 'boolean', default: false },
            hard: { type: 'boolean', default: false },
            uid: { type: 'string' },
            'app-id': { type: 'string' },
            key: { type: 'string' }
        }
    });

    const [command, ...rest] = parsed.positionals;
    const opts = parsed.values;

    if (opts.help || !command || command === 'help') {
        printHelp();
        return;
    }

    const cfg = loadCliConfig();
    const uid = opts.uid || cfg.uid;
    const appId = opts['app-id'] || cfg.appId;
    const serviceAccountKey = opts.key || cfg.serviceAccountKey;

    if (!uid) {
        throw new Error('缺少使用者 UID。請設定環境變數 DEFAULT_USER_UID、使用 --uid，或建立 ~/.config/my-ai-brain/config.json。');
    }

    let firestoreMod;
    try {
        firestoreMod = await import('../mcp-server/src/services/firestore.js');
    } catch (err) {
        if (err?.code === 'ERR_MODULE_NOT_FOUND' || /firebase-admin/.test(String(err?.message || ''))) {
            throw new Error('找不到 firebase-admin 依賴。若在新的雲端 Session 或全新環境執行，請先於專案根目錄執行：npm ci --prefix mcp-server');
        }
        throw err;
    }
    firestoreMod.initFirestore({ appId, uid, serviceAccountKey });
    const service = createBrainCliService(firestoreMod);

    let output;
    switch (command) {
        case 'stats':
            output = await service.getStats();
            break;
        case 'categories':
            output = await service.listCategoriesWithCounts();
            break;
        case 'list':
            output = await service.listCards({
                category: rest[0] || opts.cat || 'inbox',
                limit: opts.limit ? Number(opts.limit) : 25,
                status: opts.status || 'all',
                domain: opts.domain || 'all',
                query: opts.query || ''
            });
            break;
        case 'get':
            output = await service.getCard(rest[0], rest[1]);
            break;
        case 'search':
            output = await service.searchCards({
                query: rest.join(' ') || opts.query || '',
                limit: opts.limit ? Number(opts.limit) : 20
            });
            break;
        case 'add':
            output = await service.addCard({
                text: rest.join(' '),
                category: opts.cat || 'inbox',
                noteText: opts.note || '',
                tags: opts.tags ? opts.tags.split(',').map(s => s.trim()).filter(Boolean) : [],
                force: Boolean(opts.force)
            });
            break;
        case 'edit':
            output = await service.editCard({
                category: rest[0],
                cardId: rest[1],
                text: opts.text || rest.slice(2).join(' ')
            });
            break;
        case 'note': {
            const noteText = opts.file ? fs.readFileSync(opts.file, 'utf8') : (opts.text || '');
            output = await service.updateCardNote({
                category: rest[0],
                cardId: rest[1],
                noteText,
                title: opts.title || 'CLI 補充筆記',
                replace: Boolean(opts.replace),
                replaceStub: Boolean(opts['replace-stub'])
            });
            break;
        }
        case 'move':
            output = await service.moveCard({
                cardId: rest[0],
                fromCategory: opts.from,
                toCategory: opts.to,
                dryRun: Boolean(opts['dry-run'])
            });
            break;
        case 'delete':
            output = await service.deleteCard({
                category: rest[0],
                cardId: rest[1],
                hard: Boolean(opts.hard)
            });
            break;
        case 'trash':
            output = await service.listTrash(opts.limit ? Number(opts.limit) : 20);
            break;
        case 'restore':
            output = await service.restoreFromTrash(rest[0]);
            break;
        case 'stubs':
            output = await service.listStubs({
                category: opts.cat || '',
                limit: opts.limit ? Number(opts.limit) : 30
            });
            break;
        case 'dedup':
            output = await service.findDuplicates();
            break;
        case 'backfill-index':
            output = await service.backfillNoteIndex({
                dryRun: Boolean(opts['dry-run']),
                limit: opts.limit ? Number(opts.limit) : 200
            });
            break;
        default:
            throw new Error(`未知指令：${command}（執行 brain --help 查看可用指令）`);
    }

    if (opts.json) {
        console.log(JSON.stringify(output, null, 2));
    } else {
        formatHumanOutput(command, output);
    }
}

const isDirectExecution = Boolean(
    process.argv[1] && (() => {
        try {
            return fs.realpathSync(process.argv[1]) === fs.realpathSync(__filename);
        } catch {
            return path.resolve(process.argv[1]) === __filename;
        }
    })()
);
if (isDirectExecution) {
    runCli().catch(err => {
        console.error(`錯誤：${err.message}`);
        process.exit(1);
    });
}
