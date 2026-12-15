import test from 'node:test'
import assert from 'node:assert/strict'
import { NextRequest } from 'next/server'
import { db } from '../lib/db'

test('provider acceptance, partial email failure and idempotent retry report truthful receipts',async(t)=>{
  process.env.VERCEL='1'; process.env.LEADS_STORAGE_MODE=''; process.env.LEADS_WEBHOOK_URL=''
  process.env.RESEND_API_KEY='test-only-never-sent'; process.env.LEAD_NOTIFICATION_EMAIL='operator@example.com'
  process.env.DATABASE_URL=''; process.env.POSTGRES_URL=''
  const original=globalThis.fetch
  let failCustomer=false
  const calls:any[]=[]
  globalThis.fetch=async(_url,options)=>{
    const body=JSON.parse(String(options?.body)); calls.push(body)
    return new Response('{}',{status:failCustomer && body.to==='customer@example.com' ? 503 : 200})
  }
  t.after(()=>{globalThis.fetch=original})
  const {POST}=await import('../app/api/leads/route')
  const request=(key:string)=>new NextRequest('https://www.qbccinsurancecalculator.com.au/api/leads',{method:'POST',headers:{'content-type':'application/json','idempotency-key':key},body:JSON.stringify({source:'post-calculation',email:'customer@example.com',workType:'new-construction',insurableValue:165000,units:1,premium:1,qleave:1})})
  const first=await POST(request('controlled-email-test-01')); assert.equal(first.status,200)
  const sent=await first.json(); assert.equal(sent.data.deliveryStatus,'sent')
  assert.ok(calls[1].html.includes('$1,809.10'))
  const repeated=await (await POST(request('controlled-email-test-01'))).json()
  assert.equal(repeated.data.leadReference,sent.data.leadReference);assert.equal(calls.length,2)
  failCustomer=true
  const partial=await POST(request('controlled-email-test-02')); assert.equal(partial.status,200)
  assert.equal((await partial.json()).data.deliveryStatus,'saved')
})

test('AC99.24: two POSTs to /api/leads with the same Idempotency-Key send one customer email and create one lead', async (t) => {
  process.env.VERCEL = '1'
  process.env.LEADS_STORAGE_MODE = ''
  process.env.LEADS_WEBHOOK_URL = ''
  process.env.RESEND_API_KEY = 'test-only-never-sent'
  process.env.LEAD_NOTIFICATION_EMAIL = 'operator@example.com'

  const originalFetch = globalThis.fetch
  const originalConfigured = db.isConfigured
  const originalUpsert = db.upsertLead

  const emailCalls: Array<{ to: string; subject: string; idempotencyKey: string | null }> = []
  const upserts: Array<{ email: string; status: string; consent?: boolean }> = []

  globalThis.fetch = async (url, options) => {
    const urlStr = String(url)
    if (urlStr.includes('api.resend.com')) {
      const body = JSON.parse(String(options?.body ?? '{}')) as { to: string; subject: string }
      const headers = new Headers(options?.headers)
      emailCalls.push({
        to: body.to,
        subject: body.subject,
        idempotencyKey: headers.get('Idempotency-Key'),
      })
    }
    return new Response('{}', { status: 200 })
  }
  db.isConfigured = () => true
  db.upsertLead = async (record) => {
    upserts.push({ email: record.email, status: record.status, consent: record.consent })
    return true
  }

  t.after(() => {
    globalThis.fetch = originalFetch
    db.isConfigured = originalConfigured
    db.upsertLead = originalUpsert
  })

  const { POST } = await import('../app/api/leads/route')
  const makeRequest = () =>
    new NextRequest('https://www.qbccinsurancecalculator.com.au/api/leads', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': 'ac99-24-dedupe-key-0001',
        'x-forwarded-for': '203.0.113.240',
      },
      body: JSON.stringify({
        source: 'post-calculation',
        email: 'ac99-24-customer@example.com',
        workType: 'new-construction',
        insurableValue: 450000,
        units: 1,
      }),
    })

  const firstRes = await POST(makeRequest())
  const secondRes = await POST(makeRequest())

  assert.equal(firstRes.status, 200)
  assert.equal(secondRes.status, 200)

  const firstBody = await firstRes.json()
  const secondBody = await secondRes.json()

  assert.equal(firstBody.data.deliveryStatus, 'sent')
  assert.equal(secondBody.data.deliveryStatus, 'sent')
  assert.equal(secondBody.data.leadReference, firstBody.data.leadReference)

  const customerEmails = emailCalls.filter((c) => c.to === 'ac99-24-customer@example.com')
  const operatorEmails = emailCalls.filter((c) => c.to === 'operator@example.com')
  assert.equal(customerEmails.length, 1)
  assert.equal(operatorEmails.length, 1)
  assert.equal(customerEmails[0].idempotencyKey, `${firstBody.data.leadReference}-customer`)
  assert.equal(upserts.length, 1)
  assert.equal(upserts[0].email, 'ac99-24-customer@example.com')
  assert.equal(upserts[0].status, 'submitted')
  assert.equal(upserts[0].consent, true)
})
