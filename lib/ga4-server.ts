import { randomUUID } from "node:crypto";

export const GA4_MEASUREMENT_ID =
  process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID?.trim() || "G-HFTV8CW3HR";

// Moneypenny override (15 Dec 2026): MCP tool calls log as their own GA4 event
// `mcp_tool_call`, never `generate_lead`, so they do not inflate human lead key events.
export const MCP_GA4_EVENT_NAME = "mcp_tool_call" as const;
export const LEAD_CAPTURED_SERVER_EVENT_NAME = "lead_captured_server" as const;

const GA4_MP_ENDPOINT = "https://www.google-analytics.com/mp/collect";
const GA4_TIMEOUT_MS = 2000;

const BLOCKED_PARAM_KEY =
  /^(email|phone|name|insurable.?value|contract.?value|raw.?value|.*distinct.?id)$/i;

export function sanitizeGa4ServerParams(
  params: Record<string, unknown> = {},
): Record<string, string | number | boolean> {
  const safe: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(params)) {
    if (BLOCKED_PARAM_KEY.test(key)) continue;
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      safe[key] = value;
    }
  }
  return safe;
}

export async function sendGa4ServerEvent(options: {
  name: string;
  params?: Record<string, unknown>;
  clientId?: string;
}): Promise<{ sent: boolean; reason?: string }> {
  const apiSecret = process.env.GA4_API_SECRET?.trim();
  if (!apiSecret) {
    console.info(
      JSON.stringify({
        event: "ga4_server_noop",
        ga4_event: options.name,
        reason: "GA4_API_SECRET is not set",
      }),
    );
    return { sent: false, reason: "missing_secret" };
  }

  const measurementId =
    process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID?.trim() || GA4_MEASUREMENT_ID;
  const url = `${GA4_MP_ENDPOINT}?measurement_id=${encodeURIComponent(measurementId)}&api_secret=${encodeURIComponent(apiSecret)}`;
  const body = {
    client_id: options.clientId?.trim() || randomUUID(),
    events: [
      {
        name: options.name,
        params: sanitizeGa4ServerParams(options.params),
      },
    ],
  };

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(GA4_TIMEOUT_MS),
    });
    if (!response.ok) {
      return { sent: false, reason: `http_${response.status}` };
    }
    return { sent: true };
  } catch {
    return { sent: false, reason: "network_or_timeout" };
  }
}
