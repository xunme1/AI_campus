import dns from 'node:dns/promises'
import type { IncomingMessage } from 'node:http'
import https from 'node:https'
import { BlockList, isIPv4 } from 'node:net'
import { withAbort } from './llm/client'

const forbidden = new BlockList()
// Special-use networks, including shared space, link-local metadata and multicast.
for (const cidr of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12',
  '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16', '198.18.0.0/15',
  '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4',
]) {
  const [address, prefix] = cidr.split('/')
  forbidden.addSubnet(address, Number(prefix))
}
forbidden.addAddress('168.63.129.16') // Azure platform services

const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const localSuffix = /\.(?:localhost|localdomain|local|internal|lan|home|corp|arpa|onion|test|invalid|example)$/

/** Validate the configured endpoint synchronously. Check its DNS answers again on every call. */
export function assertTeamUrl(baseUrl: string): void {
  const invalid = new Error('协作模型仅支持公网域名的 HTTPS 443 地址，不可含凭据、查询或片段。')
  let url: URL
  try { url = new URL(baseUrl) } catch { throw invalid }
  const host = url.hostname
  if (!/^https:\/\/[^/?#@]+(?:\/[^?#]*)?$/i.test(baseUrl) || /[\\\s]/.test(baseUrl) ||
      url.protocol !== 'https:' || url.port || url.username || url.password ||
      isIPv4(host) || host.length > 253 || !host.includes('.') || localSuffix.test(host) ||
      host === 'metadata.tencentyun.com' || host === 'metadata.azure.com' ||
      !host.split('.').every(part => label.test(part))) throw invalid
}

/** Only the JSON POST used by OpenAiCompatibleClient. No proxy, redirects or connection reuse. */
export const teamFetch: typeof fetch = async (input, init) => {
  const endpoint = input instanceof Request ? input.url : String(input)
  assertTeamUrl(endpoint)
  if (init?.method !== 'POST' || typeof init.body !== 'string') throw new Error('模型仅支持 JSON POST。')
  const url = new URL(endpoint)
  const deadline = AbortSignal.timeout(120_000)
  const signal = init.signal ? AbortSignal.any([init.signal, deadline]) : deadline
  const addresses = await withAbort(signal, () => dns.resolve4(url.hostname + '.'))
  signal.throwIfAborted()
  if (!addresses.length || addresses.some(ip => !isIPv4(ip) || forbidden.check(ip))) {
    throw new Error('模型域名必须仅指向公网 IPv4 地址。')
  }

  const authorization = new Headers(init.headers).get('authorization')
  const body = init.body
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    // Pin the validated address for TCP, retaining the original domain for SNI, certificate and Host.
    const request = https.request({
      hostname: addresses[0], servername: url.hostname, port: 443, path: url.pathname,
      rejectUnauthorized: true, agent: false, method: 'POST', signal,
      headers: { Host: url.hostname, 'Content-Type': 'application/json', 'Accept-Encoding': 'identity',
        ...(authorization ? { Authorization: authorization } : {}) },
    }, resolve)
    request.on('error', reject)
    request.end(body)
  })
  const status = response.statusCode!
  if (status >= 300 || status === 204 || status === 205) {
    response.destroy()
    if (status >= 300 && status < 400) throw new Error('模型服务不允许重定向。')
    return new Response(null, { status })
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of response) {
    size += chunk.length
    if (size > 2 * 1024 * 1024) throw new Error('模型响应过大。')
    chunks.push(chunk)
  }
  signal.throwIfAborted()
  return new Response(Buffer.concat(chunks), { status })
}
