import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { db } from "../lib/db";
import {
  ALTERATIONS_TABLE,
  NEW_HOME_TABLE,
} from "../lib/premium-calculator";
import {
  MCP_RATE_LIMIT,
  MAX_PUBLIC_BODY_BYTES,
  resetPublicRateLimitsForTests,
} from "../lib/request-guards";
import { GET, OPTIONS, POST } from "../app/mcp/route";

const LATEST_PROTOCOL_VERSION = "2025-06-18";

function mcpPost(
  body: unknown,
  options?: { ip?: string; headers?: Record<string, string> },
) {
  return POST(
    new NextRequest("https://www.qbccinsurancecalculator.com.au/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": options?.ip ?? "198.51.100.50",
        ...(options?.headers ?? {}),
      },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

function listCodeFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".next") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listCodeFiles(full));
    } else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

test("AC99.1 & AC99.3 & AC99.9: single table source, shared core imports, and ai-plugin.json removed", () => {
  assert.equal(NEW_HOME_TABLE.length, 2998);
  assert.equal(ALTERATIONS_TABLE.length, 2998);
  assert.equal(
    existsSync(new URL("../app/.well-known/ai-plugin.json", import.meta.url)),
    false,
  );

  const root = path.resolve(process.cwd());
  const codeDirs = ["lib", "app", "components", "scripts"].map((d) =>
    path.join(root, d),
  );
  let row3300NewHomeCount = 0;
  let row3300AlterationsCount = 0;
  for (const dir of codeDirs) {
    if (!existsSync(dir)) continue;
    for (const file of listCodeFiles(dir)) {
      const content = readFileSync(file, "utf8");
      row3300NewHomeCount += (
        content.match(/\{\s*value:\s*3300,\s*premium:\s*194\.25\s*\}/g) ?? []
      ).length;
      row3300AlterationsCount += (
        content.match(/\{\s*value:\s*3300,\s*premium:\s*209\.85\s*\}/g) ?? []
      ).length;
    }
  }
  assert.equal(row3300NewHomeCount, 1);
  assert.equal(row3300AlterationsCount, 1);

  const mcpRouteSource = readFileSync(
    new URL("../app/mcp/route.ts", import.meta.url),
    "utf8",
  );
  const webmcpSource = readFileSync(
    new URL("../lib/webmcp.ts", import.meta.url),
    "utf8",
  );
  assert.match(mcpRouteSource, /from ["']@\/lib\/estimate-tools["']/);
  assert.match(mcpRouteSource, /\bbuildEstimateResult\b/);
  assert.match(webmcpSource, /from ["']\.\/estimate-tools["']/);
  assert.match(webmcpSource, /\bbuildEstimateResult\b/);

  // AC99.7: MCP route imports nothing from lead, email, or db-lead modules
  assert.doesNotMatch(
    mcpRouteSource,
    /from ["'][^"']*(?:lead|email|resend|\/db["'])/i,
  );
});

test("AC99.4 & AC99.8: MCP protocol methods, CORS, 405 GET, 202 notification, and tool metadata", async () => {
  resetPublicRateLimitsForTests();

  const getRes = GET();
  assert.equal(getRes.status, 405);
  assert.equal(getRes.headers.get("allow"), "POST");
  assert.equal(getRes.headers.get("access-control-allow-origin"), "*");
  assert.equal(getRes.headers.get("set-cookie"), null);

  const optRes = OPTIONS();
  assert.equal(optRes.status, 204);
  assert.equal(optRes.headers.get("access-control-allow-origin"), "*");

  const initRes = await mcpPost({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: LATEST_PROTOCOL_VERSION,
      clientInfo: { name: "test-inspector", version: "1.0.0" },
    },
  });
  assert.equal(initRes.status, 200);
  assert.equal(initRes.headers.get("set-cookie"), null);
  const initBody = await initRes.json();
  assert.equal(initBody.result.protocolVersion, LATEST_PROTOCOL_VERSION);
  assert.match(initBody.result.instructions, /1 July 2020/);

  const notifRes = await mcpPost({
    jsonrpc: "2.0",
    method: "notifications/initialized",
  });
  assert.equal(notifRes.status, 202);

  const pingRes = await mcpPost({ jsonrpc: "2.0", id: 2, method: "ping" });
  assert.equal(pingRes.status, 200);
  assert.deepEqual((await pingRes.json()).result, {});

  const listRes = await mcpPost({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/list",
  });
  assert.equal(listRes.status, 200);
  const tools = (await listRes.json()).result.tools;
  assert.deepEqual(
    tools.map((t: { name: string }) => t.name),
    ["premium_calculator", "premium_table_lookup"],
  );
  for (const tool of tools) {
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.equal(tool.annotations.destructiveHint, false);
    assert.equal(tool.annotations.openWorldHint, false);
    assert.match(tool.description, /not affiliated with QBCC/i);
    assert.match(tool.description, /confirm/i);
  }

  const unknownMethod = await mcpPost({
    jsonrpc: "2.0",
    id: 4,
    method: "resources/list",
  });
  assert.equal(unknownMethod.status, 200);
  assert.equal((await unknownMethod.json()).error.code, -32601);

  const unknownTool = await mcpPost({
    jsonrpc: "2.0",
    id: 5,
    method: "tools/call",
    params: { name: "does_not_exist", arguments: {} },
  });
  assert.equal(unknownTool.status, 200);
  assert.equal((await unknownTool.json()).error.code, -32602);
});

test("AC99.5, AC99.6, AC99.27, AC99.28: premium_calculator & premium_table_lookup accuracy, calc_runs, and mcp_tool_call GA4 event", async (t) => {
  resetPublicRateLimitsForTests();
  process.env.GA4_API_SECRET = "test-ga4-secret";

  const gaCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    gaCalls.push({
      url: String(input),
      body: JSON.parse(String(init?.body ?? "{}")),
    });
    return new Response(null, { status: 204 });
  };

  const calcRuns: Array<{ sessionId: string; workType: string }> = [];
  const originalConfigured = db.isConfigured;
  const originalInsertCalcRun = db.insertCalcRun;
  db.isConfigured = () => true;
  db.insertCalcRun = async (record) => {
    calcRuns.push(record);
    return true;
  };

  t.after(() => {
    globalThis.fetch = originalFetch;
    db.isConfigured = originalConfigured;
    db.insertCalcRun = originalInsertCalcRun;
    delete process.env.GA4_API_SECRET;
  });

  // 1. $300,000 new home
  const nh300 = await (
    await mcpPost({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: {
        name: "premium_calculator",
        arguments: {
          workType: "new-construction",
          insurableValue: 300000,
          units: 1,
        },
        _meta: { clientName: "claude-desktop" },
      },
    })
  ).json();
  assert.equal(nh300.result.isError, false);
  assert.equal(nh300.result.structuredContent.premium, 2102.1);
  assert.equal(nh300.result.structuredContent.qleave, 1568.18);
  assert.equal(nh300.result.structuredContent.total, 3670.28);
  assert.equal(nh300.result.structuredContent.qbccEffective, "1 July 2020");
  assert.equal(
    nh300.result.structuredContent.canonicalUrl,
    "https://www.qbccinsurancecalculator.com.au/estimate/new-construction/300000",
  );
  assert.equal(
    nh300.result.structuredContent.openUrl,
    "https://www.qbccinsurancecalculator.com.au/estimate/new-construction/300000?utm_source=mcp&utm_medium=agent&utm_campaign=premium_calculator",
  );
  assert.equal(
    nh300.result.structuredContent.tableRow.insurableValueUpTo,
    300000,
  );
  assert.equal(calcRuns.length, 1);
  assert.match(calcRuns[0].sessionId, /^mcp-/);

  // 2. $1,329,000 new home (exact PDF row) & $1,209,000 renovation (exact PDF row)
  const nh1329 = await (
    await mcpPost({
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: {
        name: "premium_calculator",
        arguments: {
          workType: "new-construction",
          insurableValue: 1329000,
          units: 1,
        },
      },
    })
  ).json();
  assert.equal(nh1329.result.structuredContent.premium, 13115.7);

  const ren1209 = await (
    await mcpPost({
      jsonrpc: "2.0",
      id: 12,
      method: "tools/call",
      params: {
        name: "premium_calculator",
        arguments: {
          workType: "renovation",
          insurableValue: 1209000,
          units: 1,
        },
      },
    })
  ).json();
  assert.equal(ren1209.result.structuredContent.premium, 8712.05);

  // 3. <= $3,300 plain eligibility message
  const atMin = await (
    await mcpPost({
      jsonrpc: "2.0",
      id: 13,
      method: "tools/call",
      params: {
        name: "premium_calculator",
        arguments: {
          workType: "new-construction",
          insurableValue: 3300,
          units: 1,
        },
      },
    })
  ).json();
  assert.equal(atMin.result.structuredContent.premium, 0);
  assert.match(
    atMin.result.content[0].text,
    /No QBCC home warranty insurance premium applies/i,
  );

  // 4. Bad input returns MCP tool error
  const bad = await (
    await mcpPost({
      jsonrpc: "2.0",
      id: 14,
      method: "tools/call",
      params: {
        name: "premium_calculator",
        arguments: {
          workType: "new-construction",
          insurableValue: -10,
          units: 1,
        },
      },
    })
  ).json();
  assert.equal(bad.result.isError, true);
  assert.match(bad.result.content[0].text, /between \$0 and \$1 billion/i);

  // 5. premium_table_lookup single value & range (writes NO calc_runs row)
  const calcRunsBeforeLookup = calcRuns.length;
  const lookupSingle = await (
    await mcpPost({
      jsonrpc: "2.0",
      id: 15,
      method: "tools/call",
      params: {
        name: "premium_table_lookup",
        arguments: { table: "new-construction", insurableValue: 1329000 },
      },
    })
  ).json();
  assert.equal(lookupSingle.result.isError, false);
  assert.equal(lookupSingle.result.structuredContent.rows.length, 3);
  assert.deepEqual(lookupSingle.result.structuredContent.rows[1], {
    insurableValueUpTo: 1329000,
    premium: 13115.7,
  });
  assert.equal(calcRuns.length, calcRunsBeforeLookup);

  const lookupRange = await (
    await mcpPost({
      jsonrpc: "2.0",
      id: 16,
      method: "tools/call",
      params: {
        name: "premium_table_lookup",
        arguments: {
          table: "renovation",
          fromValue: 1205000,
          toValue: 1215000,
          limit: 5,
        },
      },
    })
  ).json();
  assert.equal(lookupRange.result.structuredContent.rows.length, 5);
  assert.equal(lookupRange.result.structuredContent.truncated, true);

  const lookupOor = await (
    await mcpPost({
      jsonrpc: "2.0",
      id: 17,
      method: "tools/call",
      params: {
        name: "premium_table_lookup",
        arguments: { table: "new-construction", insurableValue: 4000000 },
      },
    })
  ).json();
  assert.equal(lookupOor.result.isError, true);
  assert.match(lookupOor.result.content[0].text, /\$3,300 to \$3,000,000/);
  assert.match(lookupOor.result.content[0].text, /\$3\.20/);

  // 6. Verify GA4 events use `mcp_tool_call`, NEVER `generate_lead`, and contain no raw value or PII
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(gaCalls.length >= 2);
  for (const call of gaCalls) {
    const events = call.body.events as Array<{
      name: string;
      params: Record<string, unknown>;
    }>;
    assert.equal(events[0].name, "mcp_tool_call");
    assert.notEqual(events[0].name, "generate_lead");
    assert.equal("insurableValue" in events[0].params, false);
    assert.equal("email" in events[0].params, false);
  }
});

test("AC99.7: MCP rate limit returns 429 on 61st request and oversize body returns 413", async () => {
  resetPublicRateLimitsForTests();
  const ip = "203.0.113.99";

  for (let i = 0; i < MCP_RATE_LIMIT; i++) {
    const res = await mcpPost(
      { jsonrpc: "2.0", id: i, method: "ping" },
      { ip },
    );
    assert.equal(res.status, 200);
  }

  const limitedRes = await mcpPost(
    { jsonrpc: "2.0", id: 999, method: "ping" },
    { ip },
  );
  assert.equal(limitedRes.status, 429);
  assert.equal(limitedRes.headers.get("retry-after"), "60");

  const oversizeRes = await mcpPost("x".repeat(MAX_PUBLIC_BODY_BYTES + 100), {
    ip: "203.0.113.100",
  });
  assert.equal(oversizeRes.status, 413);
});
