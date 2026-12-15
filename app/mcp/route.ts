import { NextRequest, NextResponse } from "next/server";
import {
  buildEstimateResult,
  ESTIMATE_TOOL_INPUT_SCHEMA,
  formatEstimateText,
  lookupPremiumTable,
  PREMIUM_TABLE_LOOKUP_INPUT_SCHEMA,
  type PremiumTableLookupInput,
} from "@/lib/estimate-tools";
import { recordMcpCalcRun, trackMcpToolCall } from "@/lib/mcp-telemetry";
import { getOfficialRateTable, type WorkType } from "@/lib/quote";
import {
  limited,
  MAX_PUBLIC_BODY_BYTES,
  requestIp,
} from "@/lib/request-guards";

export const runtime = "nodejs";

const SUPPORTED_PROTOCOL_VERSIONS = [
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
] as const;
const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

const SERVER_INFO = {
  name: "qbcc-insurance-calculator",
  version: "1.0.0",
};

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Accept, MCP-Protocol-Version, Mcp-Session-Id",
};

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const MCP_TOOLS = [
  {
    name: "premium_calculator",
    title: "QBCC Home Warranty Insurance & QLeave Calculator",
    description:
      "Calculate Queensland QBCC home warranty insurance premium and QLeave levy estimates for new home construction or renovations/alterations. Read-only estimator operated independently by Leva Solutions (not affiliated with QBCC). Returns an estimate only; confirm final figures and eligibility with QBCC and QLeave.",
    inputSchema: ESTIMATE_TOOL_INPUT_SCHEMA,
    annotations: READ_ONLY_ANNOTATIONS,
  },
  {
    name: "premium_table_lookup",
    title: "QBCC Official Premium Table Lookup",
    description:
      "Look up official Queensland QBCC home warranty insurance premium table rows ($3,300 to $3,000,000) by exact insurable value or value range for new home construction or renovations/alterations. Read-only estimator operated independently by Leva Solutions (not affiliated with QBCC). Confirm the final premium with QBCC.",
    inputSchema: PREMIUM_TABLE_LOOKUP_INPUT_SCHEMA,
    annotations: READ_ONLY_ANNOTATIONS,
  },
] as const;

interface JsonRpcRequest {
  jsonrpc?: unknown;
  id?: string | number | null;
  method?: unknown;
  params?: Record<string, unknown>;
}

function jsonRpcResult(id: string | number | null, result: unknown, status = 200) {
  return NextResponse.json(
    { jsonrpc: "2.0", id, result },
    { status, headers: CORS_HEADERS },
  );
}

function jsonRpcError(
  id: string | number | null,
  code: number,
  message: string,
  status = 200,
) {
  return NextResponse.json(
    { jsonrpc: "2.0", id, error: { code, message } },
    { status, headers: CORS_HEADERS },
  );
}

function buildInstructions(): string {
  const official = getOfficialRateTable();
  return [
    `Read-only Queensland QBCC Home Warranty Insurance and QLeave levy estimator operated independently by Leva Solutions (not affiliated with QBCC).`,
    `Uses the official QBCC premium tables effective ${official.effectiveDate} (exact $1,000 bands from $3,300 to $3,000,000, plus $3.20 per $1,000 over $3,000,000) and QLeave 0.575% levy from $150,000 excl. GST.`,
    `All outputs are estimates only — always confirm final amounts and eligibility with QBCC and QLeave.`,
  ].join(" ");
}

function extractMcpClient(
  request: NextRequest,
  params?: Record<string, unknown>,
): string | undefined {
  const clientInfo = params?.clientInfo as { name?: unknown } | undefined;
  if (typeof clientInfo?.name === "string" && clientInfo.name.trim()) {
    return clientInfo.name.trim().slice(0, 64);
  }
  const metaClient = (params?._meta as { clientName?: unknown } | undefined)
    ?.clientName;
  if (typeof metaClient === "string" && metaClient.trim()) {
    return metaClient.trim().slice(0, 64);
  }
  const headerClient = request.headers.get("x-mcp-client")?.trim();
  if (headerClient) {
    return headerClient.slice(0, 64);
  }
  return undefined;
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export function GET() {
  return NextResponse.json(
    { error: "Method not allowed. Use POST for MCP JSON-RPC requests." },
    {
      status: 405,
      headers: { ...CORS_HEADERS, Allow: "POST" },
    },
  );
}

export async function POST(request: NextRequest) {
  if (limited(requestIp(request), "mcp")) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32029,
          message: "Too many requests. Please try again in a minute.",
        },
      },
      {
        status: 429,
        headers: { ...CORS_HEADERS, "Retry-After": "60" },
      },
    );
  }

  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > MAX_PUBLIC_BODY_BYTES) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Request body too large" },
      },
      { status: 413, headers: CORS_HEADERS },
    );
  }

  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return jsonRpcError(null, -32700, "Failed to read request body", 400);
  }

  if (Buffer.byteLength(raw, "utf8") > MAX_PUBLIC_BODY_BYTES) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Request body too large" },
      },
      { status: 413, headers: CORS_HEADERS },
    );
  }

  let payload: JsonRpcRequest;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return jsonRpcError(null, -32600, "Invalid JSON-RPC request object", 400);
    }
    payload = parsed as JsonRpcRequest;
  } catch {
    return jsonRpcError(null, -32700, "Parse error: invalid JSON", 400);
  }

  if (payload.jsonrpc !== "2.0" || typeof payload.method !== "string") {
    return jsonRpcError(
      payload.id ?? null,
      -32600,
      "Invalid Request: jsonrpc must be '2.0' and method must be a string",
      400,
    );
  }

  const id = payload.id ?? null;
  const method = payload.method;
  const params =
    payload.params && typeof payload.params === "object"
      ? payload.params
      : undefined;

  if (method === "notifications/initialized" || method.startsWith("notifications/")) {
    return new NextResponse(null, { status: 202, headers: CORS_HEADERS });
  }

  if (method === "initialize") {
    const requestedVersion =
      typeof params?.protocolVersion === "string"
        ? params.protocolVersion
        : undefined;
    const protocolVersion =
      requestedVersion &&
      (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(
        requestedVersion,
      )
        ? requestedVersion
        : LATEST_PROTOCOL_VERSION;

    return jsonRpcResult(id, {
      protocolVersion,
      capabilities: {
        tools: { listChanged: false },
      },
      serverInfo: SERVER_INFO,
      instructions: buildInstructions(),
    });
  }

  if (method === "ping") {
    return jsonRpcResult(id, {});
  }

  if (method === "tools/list") {
    return jsonRpcResult(id, { tools: MCP_TOOLS });
  }

  if (method === "tools/call") {
    const toolName = typeof params?.name === "string" ? params.name : "";
    const args =
      params?.arguments && typeof params.arguments === "object"
        ? (params.arguments as Record<string, unknown>)
        : {};
    const mcpClient = extractMcpClient(request, params);
    const started = Date.now();

    if (toolName === "premium_calculator") {
      const workType = args.workType as WorkType;
      const insurableValue = args.insurableValue as number;
      const units =
        args.units === undefined ? 1 : (args.units as number);
      const qleaveCostExGst = args.qleaveCostExGst as number | undefined;

      try {
        const result = buildEstimateResult({
          workType,
          insurableValue,
          units,
          qleaveCostExGst,
        });

        await recordMcpCalcRun({
          workType: result.workType,
          insurableValue: result.insurableValue,
          units: result.units,
          premium: result.premium,
          qleave: result.qleave,
          total: result.total,
          rateVersion: result.rateVersion,
          mcpClient,
        });

        trackMcpToolCall({
          tool: "premium_calculator",
          outcome: "ok",
          workType: result.workType,
          representativeValue: result.insurableValue,
          units: result.units,
          mcpClient,
          durationMs: Date.now() - started,
        });

        return jsonRpcResult(id, {
          content: [{ type: "text", text: formatEstimateText(result) }],
          structuredContent: result,
          isError: false,
        });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Invalid calculation input.";
        trackMcpToolCall({
          tool: "premium_calculator",
          outcome: "error",
          workType: typeof workType === "string" ? workType : undefined,
          representativeValue:
            typeof insurableValue === "number" ? insurableValue : undefined,
          units: typeof units === "number" ? units : undefined,
          mcpClient,
          durationMs: Date.now() - started,
        });
        return jsonRpcResult(id, {
          content: [{ type: "text", text: message }],
          isError: true,
        });
      }
    }

    if (toolName === "premium_table_lookup") {
      const lookupInput: PremiumTableLookupInput = {
        table: args.table as WorkType,
        insurableValue: args.insurableValue as number | undefined,
        fromValue: args.fromValue as number | undefined,
        toValue: args.toValue as number | undefined,
        limit: args.limit as number | undefined,
      };

      try {
        const result = lookupPremiumTable(lookupInput);
        const repValue =
          lookupInput.insurableValue ??
          lookupInput.fromValue ??
          result.rows[0]?.insurableValueUpTo;

        trackMcpToolCall({
          tool: "premium_table_lookup",
          outcome: "ok",
          workType: result.table,
          representativeValue: repValue,
          mcpClient,
          durationMs: Date.now() - started,
        });

        const textLines = [
          `Official QBCC Premium Table — ${result.tableLabel} (effective ${result.qbccEffective})`,
          ...result.rows.map(
            (r) =>
              `Up to $${r.insurableValueUpTo.toLocaleString("en-AU")}: $${r.premium.toFixed(2)}`,
          ),
          ...(result.truncated
            ? [
                `Showing ${result.rows.length} of ${result.totalMatchingRows} matching rows.`,
              ]
            : []),
          `Source PDF: ${result.sourceUrl}`,
          `Full guide: ${result.tableUrl}`,
          "Independent estimator operated by Leva Solutions (not affiliated with QBCC). Confirm final figures with QBCC.",
        ];

        return jsonRpcResult(id, {
          content: [{ type: "text", text: textLines.join("\n") }],
          structuredContent: result,
          isError: false,
        });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Invalid table lookup input.";
        trackMcpToolCall({
          tool: "premium_table_lookup",
          outcome: "error",
          workType:
            typeof lookupInput.table === "string"
              ? lookupInput.table
              : undefined,
          representativeValue:
            typeof lookupInput.insurableValue === "number"
              ? lookupInput.insurableValue
              : undefined,
          mcpClient,
          durationMs: Date.now() - started,
        });
        return jsonRpcResult(id, {
          content: [{ type: "text", text: message }],
          isError: true,
        });
      }
    }

    return jsonRpcError(id, -32602, `Unknown tool: ${toolName || "(empty)"}`);
  }

  return jsonRpcError(id, -32601, `Method not found: ${method}`);
}
