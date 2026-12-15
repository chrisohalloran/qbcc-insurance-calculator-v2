import { randomUUID } from "node:crypto";
import { db } from "./db";
import { MCP_GA4_EVENT_NAME, sendGa4ServerEvent } from "./ga4-server";
import { getContractValueBand, type ContractValueBand } from "./value-bands";

export interface McpToolLogEntry {
  tool: "premium_calculator" | "premium_table_lookup" | string;
  outcome: "ok" | "error";
  workType?: string;
  valueBand?: ContractValueBand;
  units?: number;
  mcp_client?: string;
  duration_ms: number;
}

export function logMcpToolCall(entry: McpToolLogEntry): void {
  console.info(JSON.stringify({ event: "mcp_tool_call", ...entry }));
}

export async function recordMcpCalcRun(params: {
  workType: string;
  insurableValue: number;
  units: number;
  premium: number;
  qleave: number;
  total: number;
  rateVersion: string;
  mcpClient?: string;
}): Promise<boolean> {
  if (!db.isConfigured()) {
    return false;
  }

  const clientSlug = (params.mcpClient || "client")
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 24);
  const sessionId = `mcp-${clientSlug || "client"}-${randomUUID()}`;

  try {
    return await db.insertCalcRun({
      sessionId,
      workType: params.workType,
      insurableValue: params.insurableValue,
      numUnits: params.units,
      premium: params.premium,
      qleave: params.qleave,
      total: params.total,
      rateVersion: params.rateVersion,
    });
  } catch (error) {
    console.error("MCP calc_run insert failed", { error });
    return false;
  }
}

export function trackMcpToolCall(params: {
  tool: "premium_calculator" | "premium_table_lookup";
  outcome: "ok" | "error";
  workType?: string;
  representativeValue?: number;
  units?: number;
  mcpClient?: string;
  durationMs: number;
}): void {
  const valueBand =
    typeof params.representativeValue === "number" &&
    Number.isFinite(params.representativeValue)
      ? getContractValueBand(params.representativeValue)
      : undefined;

  logMcpToolCall({
    tool: params.tool,
    outcome: params.outcome,
    workType: params.workType,
    valueBand,
    units: params.units,
    mcp_client: params.mcpClient,
    duration_ms: Math.max(0, Math.round(params.durationMs)),
  });

  if (params.outcome === "ok") {
    const formId =
      params.tool === "premium_calculator"
        ? "mcp_premium_calculator"
        : "mcp_premium_table_lookup";
    void sendGa4ServerEvent({
      name: MCP_GA4_EVENT_NAME,
      params: {
        form_id: formId,
        ...(valueBand ? { value_band: valueBand } : {}),
        ...(params.workType ? { work_type: params.workType } : {}),
        ...(params.mcpClient ? { mcp_client: params.mcpClient } : {}),
      },
    });
  }
}
