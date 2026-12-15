"use client"

import Link from "next/link"
import { Text } from "@/components/catalyst/text"
import {
  LEAD_EMAIL_CONSENT_LINK_TEXT,
  LEAD_EMAIL_CONSENT_PREFIX,
  WAITLIST_EMAIL_NOTICE_LINK_TEXT,
  WAITLIST_EMAIL_NOTICE_PREFIX,
} from "@/lib/lead-consent"

export function LeadEmailNotice() {
  return (
    <Text className="mt-1 mb-2 text-xs text-zinc-500 dark:text-zinc-400">
      {LEAD_EMAIL_CONSENT_PREFIX}
      <Link href="/privacy" className="underline underline-offset-2">
        {LEAD_EMAIL_CONSENT_LINK_TEXT}
      </Link>
      .
    </Text>
  )
}

export function WaitlistEmailNotice() {
  return (
    <Text className="mt-1 mb-2 text-xs text-zinc-500 dark:text-zinc-400">
      {WAITLIST_EMAIL_NOTICE_PREFIX}
      <Link href="/privacy" className="underline underline-offset-2">
        {WAITLIST_EMAIL_NOTICE_LINK_TEXT}
      </Link>
      .
    </Text>
  )
}
