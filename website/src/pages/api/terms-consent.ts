/**
 * Terms & Conditions consent record endpoint.
 *
 * Records first-time visitor acceptance as a JSON record (both structured log
 * and local JSON file when writable, e.g. self-hosted / local dev).
 */
import type { APIRoute } from 'astro'
import { z } from 'zod'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { clientIp, country, deviceClass, fail, ok } from '@/lib/frappe/guard'

export const prerender = false

const DATA_DIR = join(process.cwd(), 'data')
const CONSENT_FILE = join(DATA_DIR, 'terms-consents.json')

const schema = z.object({
  version: z.string().trim().min(1).max(32),
  acceptedAt: z.string().trim().min(1).max(64),
  visitorId: z.string().trim().min(1).max(80),
  page: z.string().trim().max(200).default('/'),
  locale: z.string().trim().max(40).optional(),
  timezone: z.string().trim().max(80).optional(),
})

export interface TermsConsentRecord {
  visitorId: string
  version: string
  accepted: true
  acceptedAt: string
  recordedAt: string
  page: string
  locale?: string
  timezone?: string
  ip: string
  country?: string
  device: string
}

async function readRecords(): Promise<TermsConsentRecord[]> {
  try {
    const raw = await readFile(CONSENT_FILE, 'utf8')
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export const GET: APIRoute = async () => {
  const records = await readRecords()
  return ok({ count: records.length, records })
}

export const POST: APIRoute = async ({ request }) => {
  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    return fail('Invalid JSON payload.')
  }

  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    return fail('Invalid consent payload.', 422)
  }

  const record: TermsConsentRecord = {
    visitorId: parsed.data.visitorId,
    version: parsed.data.version,
    accepted: true,
    acceptedAt: parsed.data.acceptedAt,
    recordedAt: new Date().toISOString(),
    page: parsed.data.page,
    locale: parsed.data.locale,
    timezone: parsed.data.timezone,
    ip: clientIp(request),
    country: country(request),
    device: deviceClass(request),
  }

  console.info('[terms-consent]', JSON.stringify(record))

  try {
    await mkdir(DATA_DIR, { recursive: true })
    const records = await readRecords()
    records.push(record)
    await writeFile(CONSENT_FILE, JSON.stringify(records, null, 2), 'utf8')
  } catch {
    // Serverless environments (e.g. Vercel) have a read-only filesystem;
    // structured log + client localStorage still preserve the JSON record.
  }

  return ok({ stored: true, record })
}
