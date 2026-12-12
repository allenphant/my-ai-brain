import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { createApp, configFromEnv } from './app.js';
import { initFirestore } from './services/firestore.js';

// .env.local 放本機金鑰（不會被 firebase deploy 上傳），.env 放一般設定
dotenv.config({ path: ['.env.local', '.env'] });

const PORT = process.env.PORT || 3000;
const { app, oauthEnabled, readOnly, resourceUrl } = createApp(configFromEnv(process.env));

// Start Server only if executed directly
const isDirectExecution = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isDirectExecution) {
  try {
    initFirestore();
    console.log('[OK] Scoped Firestore initialized successfully.');
  } catch (err) {
    console.warn(`[WARN] Firestore initialization deferred: ${err.message}`);
  }

  app.listen(PORT, () => {
    console.log(`Remote MCP Server listening on port ${PORT}`);
    console.log(`Mode: ${readOnly ? 'read-only (search/read tools only)' : 'read-write (all tools)'}`);
    console.log(`OAuth: ${oauthEnabled ? `on, connector URL ${resourceUrl.href}` : 'off'}`);
    console.log(`Streamable HTTP Endpoint: http://localhost:${PORT}/mcp`);
    console.log(`Legacy SSE Endpoint: http://localhost:${PORT}/sse`);
  });
}

export default app;
