import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import PrivacyPage, { metadata } from "../app/privacy/page";

function visibleText(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

test("privacy policy names the overseas email and database processors and matches Tom's legal redlines", () => {
  const html = renderToStaticMarkup(PrivacyPage());
  const text = visibleText(html);

  assert.match(text, /Last updated 15 December 2026/);
  assert.match(text, /Resend processes quote emails in the United States/);
  assert.match(
    text,
    /Neon may store this data outside Australia, including in the United States/,
  );
  assert.match(
    text,
    /Analytics data is processed by Google \(Analytics and Tag Manager\), PostHog, and Vercel/,
  );
  assert.doesNotMatch(text, /connected webhook/);
  assert.doesNotMatch(text, /TODO/);
  assert.match(text, /operated by Leva Solutions/);
  assert.ok(
    text.includes(
      "The registered legal entity is Leva Solutions Pty Ltd (ABN 80 692 829 299).",
    ),
  );
  assert.ok(
    text.includes(
      "If you start a quote or waitlist form and leave without sending it, we may save the calculator details you entered, but not your name, email or phone number, so we can see where the form isn't working. We don't contact you about a form you didn't send.",
    ),
  );
  assert.ok(
    text.includes(
      "Email you the estimate you ask for, once. We only email you again if you reply to us or ask us to.",
    ),
  );
  assert.ok(
    text.includes(
      "Email you when lodging opens, if you join the waitlist. Every email has an unsubscribe link.",
    ),
  );
  assert.ok(
    text.includes(
      "Keep details from a form you started but didn't send, but not your name, email or phone number, for up to 90 days, to fix problems with the form.",
    ),
  );
  assert.ok(
    text.includes(
      "We keep waitlist emails for up to 2 years, then delete them. You can ask us to delete yours at any time by emailing chris@levasolutions.com.au.",
    ),
  );
  assert.ok(
    text.includes(
      "If you do not want us to save or use your email, do not enter it in the form.",
    ),
  );
  assert.match(text, /delete those details after 90 days/);
  assert.match(text, /keep quote requests you send for 2 years/);
  assert.match(html, /chris@levasolutions\.com\.au/);
  assert.doesNotMatch(html, /Striking/i);
  assert.doesNotMatch(html, /strikinggroup/i);
  assert.match(String(metadata.description), /Leva Solutions/);
  assert.doesNotMatch(String(metadata.description), /Striking|strikinggroup/i);
});
