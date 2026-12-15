import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  PartialLeadDeliveryError,
  assertDeliverableLead,
} from "../lib/lead-delivery";
import { persistInsightEvent } from "../lib/insights-event";
import { db } from "../lib/db";

test("partial leads are refused by every outbound delivery path", () => {
  assert.throws(
    () => assertDeliverableLead({ status: "partial" }),
    PartialLeadDeliveryError,
  );
  assert.doesNotThrow(() => assertDeliverableLead({ status: "submitted" }));
  assert.doesNotThrow(() => assertDeliverableLead({}));

  const route = readFileSync(new URL("../app/api/leads/route.ts", import.meta.url), "utf8");
  for (const fn of [
    "async function sendLeadWebhook",
    "async function sendLeadEmails",
    "async function appendLead",
    "async function sendNotificationEmail",
  ]) {
    const start = route.indexOf(fn);
    assert.ok(start >= 0, fn);
    const body = route.slice(start, route.indexOf("\nasync function ", start + fn.length));
    assert.match(body, /assertDeliverableLead\(/);
  }
});

test("a partial lead event is stored and never emailed or exported", async (t) => {
  const originalUpsert = db.upsertLead;
  const originalConfigured = db.isConfigured;
  const calls: Array<{ status: string; email: string; name?: string; phone?: string }> = [];
  db.isConfigured = () => true;
  db.upsertLead = async (record) => {
    calls.push({
      status: record.status,
      email: record.email,
      name: record.name,
      phone: record.phone,
    });
    return true;
  };
  const originalFetch = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = (async () => {
    fetches += 1;
    throw new Error("partial lead delivery attempted");
  }) as typeof fetch;
  t.after(() => {
    db.upsertLead = originalUpsert;
    db.isConfigured = originalConfigured;
    globalThis.fetch = originalFetch;
  });

  const stored = await persistInsightEvent({
    event: "lead_partial",
    session_id: "session-partial-1",
    name: "Sam",
    phone: "0400 111 222",
    source: "post-calculation",
    work_type: "renovation",
    insurable_value: 80000,
    num_units: 1,
    premium: 500,
    total: 500,
  });

  assert.equal(stored, true);
  assert.deepEqual(calls, [
    { status: "partial", email: "", name: "Sam", phone: "0400 111 222" },
  ]);
  assert.equal(fetches, 0);

  const modalSource = readFileSync(
    new URL("../components/lead-capture-modal.tsx", import.meta.url),
    "utf8",
  );
  const partialFnStart = modalSource.indexOf("const sendPartialLead");
  const partialFnEnd = modalSource.indexOf("const trackDismissed", partialFnStart);
  const partialFnBody = modalSource.slice(partialFnStart, partialFnEnd);
  assert.doesNotMatch(partialFnBody, /email:/);

  const insights = readFileSync(
    new URL("../lib/insights-event.ts", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(insights, /resend|webhook|sequence|instantly/i);
});
