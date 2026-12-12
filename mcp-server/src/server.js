import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import * as domain from './services/domain.js';

/** 唯讀模式只註冊這些工具：只讀取卡片，不搬移、新增、刪除或改寫任何資料，也不代抓外部網址。 */
export const READ_ONLY_TOOL_NAMES = Object.freeze([
  'list_categories',
  'get_inbox_items',
  'get_category_items',
  'search_items',
  'get_knowledge_graph'
]);

/**
 * MCP_READ_ONLY 未設定時預設為唯讀；只有明確設為 false / 0 / no / off 才開放寫入工具。
 */
export function resolveReadOnly(value) {
  if (value === undefined || value === null) return true;
  const normalized = String(value).trim().toLowerCase();
  if (normalized === '') return true;
  return !['false', '0', 'no', 'off'].includes(normalized);
}

export function createMcpServer({ readOnly = resolveReadOnly(process.env.MCP_READ_ONLY) } = {}) {
  const server = new McpServer({
    name: 'my-personal-ai-brain',
    version: '1.0.0'
  });

  const readOnlyNames = new Set(READ_ONLY_TOOL_NAMES);
  const tool = (name, description, schema, handler) => {
    const isReadTool = readOnlyNames.has(name);
    if (readOnly && !isReadTool) return;
    server.tool(name, description, schema, { readOnlyHint: isReadTool }, handler);
  };

  tool(
    'list_categories',
    '列出個人 AI 大腦中所有可用的分類清單',
    {},
    async () => {
      const categories = await domain.listCategories();
      return {
        content: [{ type: 'text', text: JSON.stringify(categories, null, 2) }]
      };
    }
  );

  tool(
    'get_inbox_items',
    '取得收件匣 (Inbox) 中尚未分類的原始碎片',
    {
      limit: z.number().min(1).max(100).optional().describe('最大回傳筆數 (預設 20)')
    },
    async ({ limit }) => {
      const items = await domain.getInboxItems(limit);
      return {
        content: [{ type: 'text', text: JSON.stringify(items, null, 2) }]
      };
    }
  );

  tool(
    'get_category_items',
    '取得特定分類下的卡片清單',
    {
      category: z.string().describe('分類 ID (如 todos, learning, ideas, bookmarks)'),
      limit: z.number().min(1).max(100).optional().describe('最大回傳筆數 (預設 20)')
    },
    async ({ category, limit }) => {
      const items = await domain.getCategoryItems(category, limit);
      return {
        content: [{ type: 'text', text: JSON.stringify(items, null, 2) }]
      };
    }
  );

  tool(
    'move_item',
    '將單一卡片從來源分類移至目標分類，自動連帶搬移筆記並更新排序',
    {
      itemId: z.string().describe('卡片 ID'),
      fromCategory: z.string().describe('來源分類 (如 inbox)'),
      toCategory: z.string().describe('目標分類 (如 todos)'),
      aiReasoning: z.string().optional().describe('Agent 的分類理由'),
      tags: z.array(z.string()).optional().describe('標籤陣列 (受控白名單: 開源, AI提示詞, AI工具, AI Agent, Claude Code, 軟體開發, 前端開發, 系統架構, 雲端維運, 資訊安全, 學術研究, 資料分析, 影片與多媒體, 社群與傳播, 職涯與面試, 生活與健康, 時尚穿搭, 文件與排版)'),
      dryRun: z.boolean().optional().describe('若為 true 僅模擬變更')
    },
    async ({ itemId, fromCategory, toCategory, aiReasoning, tags, dryRun }) => {
      const res = await domain.moveItem(itemId, fromCategory, toCategory, aiReasoning, tags, dryRun);
      return {
        content: [{ type: 'text', text: JSON.stringify(res, null, 2) }]
      };
    }
  );

  tool(
    'batch_classify_items',
    '批次整理收件匣中的多筆碎片 (單次上限 50 筆)',
    {
      items: z.array(
        z.object({
          itemId: z.string(),
          toCategory: z.string(),
          aiReasoning: z.string().optional(),
          tags: z.array(z.string()).optional().describe('標籤 (受控白名單: 開源, AI提示詞, AI工具, AI Agent, Claude Code, 軟體開發, 前端開發, 系統架構, 雲端維運, 資訊安全, 學術研究, 資料分析, 影片與多媒體, 社群與傳播, 職涯與面試, 生活與健康, 時尚穿搭, 文件與排版)')
        })
      ).max(50).describe('待整理卡片陣列'),
      dryRun: z.boolean().optional().describe('若為 true 僅模擬變更')
    },
    async ({ items, dryRun }) => {
      const res = await domain.batchClassifyItems(items, dryRun);
      return {
        content: [{ type: 'text', text: JSON.stringify(res, null, 2) }]
      };
    }
  );

  tool(
    'create_item',
    '在指定分類或收件匣中建立一張新卡片',
    {
      category: z.string().optional().describe('目標分類 (預設 inbox)'),
      text: z.string().describe('卡片標題或文字內容'),
      noteText: z.string().optional().describe('卡片詳細筆記內容'),
      tags: z.array(z.string()).optional().describe('標籤 (受控白名單: 開源, AI提示詞, AI工具, AI Agent, Claude Code, 軟體開發, 前端開發, 系統架構, 雲端維運, 資訊安全, 學術研究, 資料分析, 影片與多媒體, 社群與傳播, 職涯與面試, 生活與健康, 時尚穿搭, 文件與排版)')
    },
    async ({ category, text, noteText, tags }) => {
      const res = await domain.createItem(category, text, noteText, tags);
      return {
        content: [{ type: 'text', text: JSON.stringify(res, null, 2) }]
      };
    }
  );

  tool(
    'delete_item',
    '刪除指定分類下的卡片及其筆記子集合',
    {
      itemId: z.string().describe('卡片 ID'),
      category: z.string().describe('所在分類')
    },
    async ({ itemId, category }) => {
      const res = await domain.deleteItem(itemId, category);
      return {
        content: [{ type: 'text', text: JSON.stringify(res, null, 2) }]
      };
    }
  );

  tool(
    'search_items',
    '模糊搜尋全庫卡片內容',
    {
      keyword: z.string().describe('搜尋關鍵字'),
      limit: z.number().min(1).max(50).optional().describe('最大回傳筆數 (預設 20)')
    },
    async ({ keyword, limit }) => {
      const items = await domain.searchItems(keyword, limit);
      return {
        content: [{ type: 'text', text: JSON.stringify(items, null, 2) }]
      };
    }
  );

  tool(
    'get_knowledge_graph',
    '取得個人大腦的雙向鏈結知識圖譜 (LLM Wiki & Graph Network)。支援以關鍵字、標籤或卡片ID查詢關聯節點與脈絡，輸出 Obsidian 風格的 [[雙向鏈結]] Markdown 與圖譜拓撲。',
    {
      query: z.string().optional().describe('查詢核心：關鍵字、標籤名稱或卡片 ID (若留空則展示全庫核心技術樞紐)'),
      maxNodes: z.number().min(5).max(50).optional().describe('最大節點數量 (預設 20)'),
      minWeight: z.number().min(1).max(10).optional().describe('最低關聯權重門檻 (預設 2)')
    },
    async ({ query, maxNodes, minWeight }) => {
      const { buildKnowledgeGraph } = await import('./services/graph.js');
      const res = await buildKnowledgeGraph({ query, maxNodes, minWeight });
      return {
        content: [
          { type: 'text', text: res.wikiMarkdown },
          { type: 'text', text: `\n\n\`\`\`json\n${JSON.stringify(res.graph, null, 2)}\n\`\`\`` }
        ]
      };
    }
  );

  tool(
    'enrich_media_card',
    '對指定卡片執行多模態影音/多圖深入解析 (支援 Instagram Reel、YouTube、Carousel 多圖貼文)，自動提取工具清單、產出結構化筆記、對齊標籤並建立全文檢索索引。',
    {
      itemId: z.string().describe('卡片 ID'),
      category: z.string().optional().describe('卡片所在分類 (若不確定可留空，將全庫自動定位)'),
      forceRefresh: z.boolean().optional().describe('若為 true 則強制覆蓋現有筆記重新解析')
    },
    async ({ itemId, category, forceRefresh }) => {
      const { enrichMediaCard } = await import('./services/media_enricher.js');
      const res = await enrichMediaCard({ itemId, category, forceRefresh });
      return {
        content: [{ type: 'text', text: JSON.stringify(res, null, 2) }]
      };
    }
  );

  tool(
    'read_url_content',
    '抓取並萃取指定網址之正文內容 (具備 SSRF 防護)',
    {
      url: z.string().url().describe('目標網址'),
      maxLength: z.number().optional().describe('內文字數上限 (預設 3000)')
    },
    async ({ url, maxLength }) => {
      // 延遲載入 jsdom，縮短 Cloud Functions 冷啟動
      const { readUrlContent } = await import('./services/fetcher.js');
      const res = await readUrlContent(url, maxLength);
      return {
        content: [{ type: 'text', text: JSON.stringify(res, null, 2) }]
      };
    }
  );

  return server;
}

