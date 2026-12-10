#!/usr/bin/env node
import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  createPulseGridMcpServer,
  getPulseGridApiUrl,
  TOOL_CATALOG,
} from './tools.js';

interface CliOptions {
  transport: 'stdio' | 'http';
  port: number;
}

function parseCliOptions(argv: string[]): CliOptions {
  const hasHttpFlag = argv.includes('--http');
  const hasStdioFlag = argv.includes('--stdio');
  const envTransport = (process.env.MCP_TRANSPORT || '').toLowerCase();

  let transport: 'stdio' | 'http' = 'stdio';
  if (hasStdioFlag) {
    transport = 'stdio';
  } else if (hasHttpFlag || envTransport === 'http') {
    transport = 'http';
  }

  let port = Number(process.env.MCP_PORT || 4102);
  const portEqArg = argv.find((arg) => arg.startsWith('--port='));
  if (portEqArg) {
    const parsed = Number(portEqArg.slice('--port='.length));
    if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
      port = parsed;
    }
  } else {
    const portIdx = argv.indexOf('--port');
    if (portIdx !== -1 && argv[portIdx + 1]) {
      const parsed = Number(argv[portIdx + 1]);
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
        port = parsed;
      }
    }
  }

  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    port = 4102;
  }

  return { transport, port };
}

async function startStdioServer(): Promise<void> {
  // Never write to stdout in stdio mode: stdout is reserved exclusively for JSON-RPC frames.
  const server = createPulseGridMcpServer();
  const transport = new StdioServerTransport();

  const shutdown = async () => {
    try {
      await server.close();
    } catch (err) {
      console.error('[pulsegrid-mcp] Error during stdio shutdown:', err);
    }
    process.exit(0);
  };

  process.on('SIGINT', () => {
    void shutdown();
  });
  process.on('SIGTERM', () => {
    void shutdown();
  });

  await server.connect(transport);
  console.error(
    `[pulsegrid-mcp] Running on stdio transport (${TOOL_CATALOG.length} tools, backend=${getPulseGridApiUrl()})`
  );
}

function timingSafeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf-8');
  const bufB = Buffer.from(b, 'utf-8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function mcpAuthMiddleware(req: Request, res: Response, next: NextFunction): void {
  const expected = process.env.PULSEGRID_API_TOKEN?.trim();
  if (!expected) {
    next();
    return;
  }
  if (req.method === 'OPTIONS' || req.path === '/health') {
    next();
    return;
  }
  const authHeader = req.headers.authorization;
  const match = typeof authHeader === 'string' ? /^Bearer\s+(.+)$/i.exec(authHeader.trim()) : null;
  const provided = match?.[1]?.trim();
  if (provided && timingSafeEquals(provided, expected)) {
    next();
    return;
  }
  if (req.path === '/mcp') {
    res.status(401).json({
      jsonrpc: '2.0',
      error: { code: -32001, message: 'Unauthorized' },
      id: null,
    });
    return;
  }
  res.status(401).json({ error: 'unauthorized' });
}

async function startHttpServer(port: number): Promise<void> {
  const app = express();
  const corsOrigins = process.env.PULSEGRID_CORS_ORIGINS
    ? process.env.PULSEGRID_CORS_ORIGINS.split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : null;
  app.use(cors({ origin: corsOrigins && corsOrigins.length > 0 ? corsOrigins : true }));
  app.use(express.json({ limit: '2mb' }));
  app.use(mcpAuthMiddleware);

  app.get('/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      transport: 'streamable-http',
      toolsCount: TOOL_CATALOG.length,
      port,
      backendUrl: getPulseGridApiUrl(),
    });
  });

  app.get('/tools', (_req: Request, res: Response) => {
    res.json({
      tools: TOOL_CATALOG,
    });
  });

  app.post('/mcp', async (req: Request, res: Response) => {
    // Allow plain curl clients omitting the dual Accept header to work seamlessly in JSON response mode.
    const accept = req.headers.accept || '';
    if (
      !accept ||
      accept.trim() === '*/*' ||
      (!accept.includes('text/event-stream') && accept.includes('application/json'))
    ) {
      req.headers.accept = 'application/json, text/event-stream';
    }

    const server = createPulseGridMcpServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    res.on('close', () => {
      transport.close().catch((err) => {
        console.error('[pulsegrid-mcp] Error closing transport:', err);
      });
      server.close().catch((err) => {
        console.error('[pulsegrid-mcp] Error closing MCP server:', err);
      });
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error('[pulsegrid-mcp] Error handling POST /mcp:', err);
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: err instanceof Error ? err.message : 'Internal server error',
          },
          id: null,
        });
      }
    }
  });

  app.get('/mcp', (_req: Request, res: Response) => {
    res
      .status(405)
      .set('Allow', 'POST')
      .json({
        jsonrpc: '2.0',
        error: {
          code: -32000,
          message: 'Method not allowed. Use POST /mcp for stateless Streamable HTTP requests.',
        },
        id: null,
      });
  });

  app.delete('/mcp', (_req: Request, res: Response) => {
    res
      .status(405)
      .set('Allow', 'POST')
      .json({
        jsonrpc: '2.0',
        error: {
          code: -32000,
          message: 'Method not allowed. Stateless MCP server does not maintain sessions.',
        },
        id: null,
      });
  });

  const httpServer = app.listen(port, () => {
    console.error(
      `[pulsegrid-mcp] Streamable HTTP MCP server listening on http://localhost:${port} (${TOOL_CATALOG.length} tools, backend=${getPulseGridApiUrl()})`
    );
  });

  httpServer.on('error', (err) => {
    console.error('[pulsegrid-mcp] HTTP server error:', err);
    process.exit(1);
  });

  const shutdown = () => {
    const timer = setTimeout(() => process.exit(0), 5000);
    timer.unref();
    httpServer.close(() => {
      clearTimeout(timer);
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

async function main(): Promise<void> {
  const options = parseCliOptions(process.argv.slice(2));
  if (options.transport === 'http') {
    await startHttpServer(options.port);
  } else {
    await startStdioServer();
  }
}

main().catch((err) => {
  console.error('[pulsegrid-mcp] Fatal startup error:', err);
  process.exit(1);
});
