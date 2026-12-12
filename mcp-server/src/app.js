import express from 'express';
import crypto from 'node:crypto';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { mcpAuthRouter, getOAuthProtectedResourceMetadataUrl } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import { InvalidTokenError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { createMcpServer, resolveReadOnly } from './server.js';
import {
  createOAuthProvider,
  parseRedirectAllowlist,
  SCOPE_READ,
  SCOPE_WRITE
} from './auth/oauth-provider.js';
import {
  verifyFirebaseIdToken,
  isFirebaseUserActive,
  parseFirebaseWebConfig
} from './auth/firebase-identity.js';

const STATIC_KEY_TOKEN_TTL = 60 * 60;

export function constantTimeEqual(a, b) {
  const aBuf = Buffer.from(String(a));
  const bBuf = Buffer.from(String(b));
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

function trimTrailingSlash(url) {
  return url ? String(url).trim().replace(/\/+$/, '') : '';
}

/** 從環境變數組出 createApp 的設定。 */
export function configFromEnv(env = process.env) {
  return {
    apiKey: env.MCP_API_KEY || '',
    readOnly: resolveReadOnly(env.MCP_READ_ONLY),
    publicBaseUrl: trimTrailingSlash(env.PUBLIC_BASE_URL || env.RENDER_EXTERNAL_URL || ''),
    oauthSecret: env.OAUTH_TOKEN_SECRET || '',
    allowedUid: env.DEFAULT_USER_UID || '',
    allowedRedirectUris: parseRedirectAllowlist(env.OAUTH_ALLOWED_REDIRECT_URIS),
    firebaseWebConfig: parseFirebaseWebConfig(env.BRAIN_WEB_CONFIG || env.FIREBASE_WEB_CONFIG)
  };
}

/**
 * 建立 Express 應用程式。
 *
 * 認證方式（兩者可同時開啟）：
 * 1. 固定 Bearer Token：MCP_API_KEY，給自己設定 header 的客戶端用。
 * 2. OAuth：設定 OAUTH_TOKEN_SECRET 與 PUBLIC_BASE_URL（或 Render 自動提供的 RENDER_EXTERNAL_URL）後開啟，
 *    給 Claude 自訂連接器用，只有 DEFAULT_USER_UID 的 Google 帳號能登入。
 */
export function createApp(options = {}) {
  const {
    apiKey = '',
    readOnly = true,
    publicBaseUrl = '',
    oauthSecret = '',
    allowedUid = '',
    allowedRedirectUris,
    firebaseWebConfig = null,
    verifyIdToken = verifyFirebaseIdToken,
    isUserActive = isFirebaseUserActive,
    rateLimit = true,
    logger = console
  } = options;

  const app = express();
  // Render 等平台在反向代理後面，讓 rate limit 看到真正的來源 IP
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  app.get('/health', (req, res) => {
    res.json({ status: 'ok', time: new Date().toISOString() });
  });

  const scopes = readOnly ? [SCOPE_READ] : [SCOPE_READ, SCOPE_WRITE];
  const oauthEnabled = Boolean(oauthSecret && publicBaseUrl && allowedUid);
  let provider = null;
  let resourceUrl = null;

  if (oauthEnabled) {
    const baseUrl = new URL(`${trimTrailingSlash(publicBaseUrl)}/`);
    resourceUrl = new URL('/mcp', baseUrl);
    provider = createOAuthProvider({
      secret: oauthSecret,
      allowedUid,
      resourceUrl,
      allowedRedirectUris,
      scopes,
      firebaseWebConfig,
      verifyIdToken,
      isUserActive
    });
    const limiterOption = rateLimit ? {} : { rateLimit: false };
    app.use(
      mcpAuthRouter({
        provider,
        issuerUrl: baseUrl,
        resourceServerUrl: resourceUrl,
        scopesSupported: scopes,
        resourceName: 'My AI Brain',
        authorizationOptions: limiterOption,
        tokenOptions: limiterOption,
        clientRegistrationOptions: limiterOption,
        revocationOptions: limiterOption
      })
    );

    app.post('/oauth/callback', async (req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const redirect = await provider.completeLogin({
          ticket: req.body?.ticket,
          idToken: req.body?.idToken
        });
        res.json({ redirect });
      } catch (err) {
        res.status(err.status || 500).json({ error: err.status ? err.message : '伺服器錯誤' });
      }
    });

    if (!firebaseWebConfig) {
      logger.warn('[WARN] OAuth is on but BRAIN_WEB_CONFIG is not set; the sign-in page cannot log in.');
    }
  } else if (oauthSecret || publicBaseUrl) {
    logger.warn('[WARN] OAuth needs OAUTH_TOKEN_SECRET, PUBLIC_BASE_URL (or RENDER_EXTERNAL_URL) and DEFAULT_USER_UID; OAuth is off.');
  }

  if (!apiKey && !oauthEnabled) {
    logger.warn('[WARNING] Neither MCP_API_KEY nor OAuth is configured. All MCP requests will be rejected.');
  }

  const verifier = {
    async verifyAccessToken(token) {
      if (apiKey && constantTimeEqual(token, apiKey)) {
        return {
          token,
          clientId: 'static-api-key',
          scopes,
          expiresAt: Math.floor(Date.now() / 1000) + STATIC_KEY_TOKEN_TTL,
          extra: { authType: 'api-key' }
        };
      }
      if (provider) {
        return provider.verifyAccessToken(token);
      }
      throw new InvalidTokenError('Invalid access token');
    }
  };

  const requireAuth = requireBearerAuth({
    verifier,
    resourceMetadataUrl: resourceUrl ? getOAuthProtectedResourceMetadataUrl(resourceUrl) : undefined
  });

  // --- 1. Streamable HTTP (/mcp)，無狀態模式：每個請求各自建立 server 與 transport ---
  app.post('/mcp', requireAuth, async (req, res) => {
    const server = createMcpServer({ readOnly });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true
    });
    res.on('close', () => {
      transport.close().catch(() => {});
      server.close().catch(() => {});
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      logger.error('Error handling /mcp request:', err);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: { code: -32603, message: 'Internal server error' },
          id: null
        });
      }
    }
  });

  const methodNotAllowed = (req, res) => {
    res.status(405).set('Allow', 'POST').json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed in stateless mode.' },
      id: null
    });
  };
  app.get('/mcp', requireAuth, methodNotAllowed);
  app.delete('/mcp', requireAuth, methodNotAllowed);

  // --- 2. Legacy SSE (/sse & /messages) ---
  const sseTransports = new Map();

  app.get('/sse', requireAuth, async (req, res) => {
    const mcpServer = createMcpServer({ readOnly });
    const transport = new SSEServerTransport('/messages', res);
    const sessionId = transport.sessionId;
    sseTransports.set(sessionId, transport);
    req.on('close', () => {
      sseTransports.delete(sessionId);
    });
    await mcpServer.connect(transport);
  });

  app.post('/messages', requireAuth, async (req, res) => {
    const sessionId = req.query.sessionId;
    const transport = sseTransports.get(sessionId);
    if (!transport) {
      return res.status(404).json({ error: 'Session not found or expired' });
    }
    await transport.handlePostMessage(req, res, req.body);
  });

  return { app, oauthEnabled, readOnly, resourceUrl };
}
