import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { LeadEmailNotice } from "../components/lead-capture-modal";
import { WaitlistEmailNotice } from "../components/lead-email-notice";
import {
  LEAD_EMAIL_CONSENT_TEXT,
  WAITLIST_EMAIL_NOTICE_TEXT,
} from "../lib/lead-consent";

const EXPECTED_NOTICE =
  "We'll email you this estimate once and won't add you to a mailing list. We keep your email with the estimate for up to 2 years. If you start typing and don't send, we may keep what you entered, but not your name, email or phone number, for up to 90 days. See our privacy policy.";

const EXPECTED_WAITLIST_NOTICE =
  "We'll email you when lodging opens, and only about that. Every email has an unsubscribe link. See our privacy policy.";

test("shared consent constant matches Tom's exact legal wording and links to /privacy", () => {
  assert.equal(LEAD_EMAIL_CONSENT_TEXT, EXPECTED_NOTICE);

  const html = renderToStaticMarkup(LeadEmailNotice());
  const text = html.replace(/<[^>]+>/g, "").replace(/&#x27;|&apos;/g, "'");
  assert.equal(text, EXPECTED_NOTICE);
  assert.match(html, /href="\/privacy"/);
  assert.doesNotMatch(html, /No spam, ever/i);
});

test("both lead form components place LeadEmailNotice before the email input and omit 'No spam, ever.'", () => {
  for (const relPath of [
    "../components/lead-capture-modal.tsx",
    "../components/estimate-lead-capture.tsx",
  ]) {
    const source = readFileSync(new URL(relPath, import.meta.url), "utf8");
    assert.doesNotMatch(source, /No spam, ever/i, relPath);

    const fieldStart = source.indexOf("<Field>");
    const noticeIndex = source.indexOf("<LeadEmailNotice />", fieldStart);
    const inputIndex = source.indexOf("<Input", fieldStart);
    assert.ok(noticeIndex !== -1, `missing LeadEmailNotice in ${relPath}`);
    assert.ok(inputIndex !== -1, `missing Input in ${relPath}`);
    assert.ok(
      noticeIndex < inputIndex,
      `LeadEmailNotice must appear before email Input in ${relPath}`,
    );
  }
});

test("waitlist notice renders Legal's exact wording with /privacy link before the waitlist email input", () => {
  assert.equal(WAITLIST_EMAIL_NOTICE_TEXT, EXPECTED_WAITLIST_NOTICE);

  const html = renderToStaticMarkup(WaitlistEmailNotice());
  const text = html.replace(/<[^>]+>/g, "").replace(/&#x27;|&apos;/g, "'");
  assert.equal(text, EXPECTED_WAITLIST_NOTICE);
  assert.match(html, /href="\/privacy"/);

  const source = readFileSync(
    new URL("../components/lodge-waitlist-modal.tsx", import.meta.url),
    "utf8",
  );
  const fieldStart = source.indexOf("<Field>");
  const noticeIndex = source.indexOf("<WaitlistEmailNotice />", fieldStart);
  const inputIndex = source.indexOf("<Input", fieldStart);
  assert.ok(noticeIndex !== -1, "missing WaitlistEmailNotice in lodge-waitlist-modal.tsx");
  assert.ok(inputIndex !== -1, "missing Input in lodge-waitlist-modal.tsx");
  assert.ok(
    noticeIndex < inputIndex,
    "WaitlistEmailNotice must appear before email Input in lodge-waitlist-modal.tsx",
  );
});
