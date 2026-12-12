import assert from 'node:assert/strict'
import dns from 'node:dns/promises'
import { EventEmitter } from 'node:events'
import type { IncomingMessage } from 'node:http'
import https, { type RequestOptions } from 'node:https'
import { Readable } from 'node:stream'
import test, { type TestContext } from 'node:test'
import { assertTeamUrl, teamFetch } from '../teamFetch'

const endpoint = 'https://api.example.com/custom/v1/chat/completions'
const post = { method: 'POST', body: '{"model":"demo"}',
  headers: { Authorization: 'Bearer test-only', Host: 'wrong.example.com', Cookie: 'omit' } }

test('team model endpoints require HTTPS public host names and a clean authority', () => {
  for (const url of ['https://api.openai.com/v1', 'https://api.deepseek.com:443',
    'https://dashscope.aliyuncs.com/compatible-mode/v1', endpoint]) assert.doesNotThrow(() => assertTeamUrl(url))
  for (const url of [
    'http://api.example.com', 'https://api.example.com:8443', 'https://user:abc@api.example.com',
    'https://api.example.com/v1?key=a', 'https://api.example.com/#', 'https://api.example.com?',
    'https://127.1', 'https://0x7f000001', 'https://2130706433', 'https://[::ffff:127.0.0.1]',
    'https://8.8.8.8', 'https://169.254.169.254', 'https://localhost', 'https://a.localhost',
    'https://metadata.google.internal', 'https://metadata.tencentyun.com', 'https://metadata.azure.com',
    'https://server.local', 'https://', 'https://foo..com',
  ]) assert.throws(() => assertTeamUrl(url), /公网域名/)
})

test('no socket on mixed, non-public or empty DNS answers', async t => {
  let answers: string[] = []
  t.mock.method(dns, 'resolve4', async () => answers)
  const outbound = t.mock.method(https, 'request', () => assert.fail('unexpected request'))
  await assert.rejects(teamFetch(endpoint, post), /公网 IPv4/)
  for (const ip of ['0.0.0.0', '127.0.0.2', '10.2.1.1', '100.100.100.200', '169.254.169.254', '168.63.129.16',
    '172.31.255.254', '192.168.1.1', '192.0.2.1', '198.18.1.1', '198.51.100.1', '203.0.113.1',
    '224.0.0.1', '255.255.255.255', '::1']) {
    answers = ['8.8.8.8', ip]
    await assert.rejects(teamFetch(endpoint, post), /公网 IPv4/)
  }
  assert.equal(outbound.mock.callCount(), 0)
})

function fakeProvider(t: TestContext, status = 200, chunks = [Buffer.from('{"ok":true}')]) {
  const lookups = t.mock.method(dns, 'resolve4', async (name: string) => {
    assert.equal(name, 'api.example.com.')
    return ['8.8.8.8']
  })
  const requests = t.mock.method(https, 'request', (options: RequestOptions, done: (r: IncomingMessage) => void) => {
    assert.equal(options.hostname, '8.8.8.8')
    assert.equal(options.servername, 'api.example.com')
    assert.equal(options.rejectUnauthorized, true)
    assert.equal(options.agent, false)
    assert.equal(options.port, 443)
    assert.equal(options.path, '/custom/v1/chat/completions')
    assert.equal(options.method, 'POST')
    assert.ok(options.signal instanceof AbortSignal)
    assert.deepEqual(options.headers, { Host: 'api.example.com', 'Content-Type': 'application/json',
      'Accept-Encoding': 'identity', Authorization: 'Bearer test-only' })
    return Object.assign(new EventEmitter(), {
      end(body: string) {
        assert.equal(body, post.body)
        done(Object.assign(Readable.from(chunks), { statusCode: status,
          headers: { location: 'https://other.example.com' } }) as IncomingMessage)
      },
    })
  })
  return { lookups, requests }
}

test('pin each connection to one validated answer, preserving Host and TLS identity', async t => {
  const { lookups, requests } = fakeProvider(t)
  const response = await teamFetch(endpoint, post)
  assert.deepEqual(await response.json(), { ok: true })
  assert.equal(lookups.mock.callCount(), 1)
  lookups.mock.mockImplementation(async () => ['127.0.0.1'])
  await assert.rejects(teamFetch(endpoint, post), /公网 IPv4/)
  assert.equal(requests.mock.callCount(), 1)
})

test('reject redirects and oversized replies, preserve HTTP error codes for fallback', async t => {
  const { requests } = fakeProvider(t, 307)
  await assert.rejects(teamFetch(endpoint, post), /重定向/)
  assert.equal(requests.mock.callCount(), 1)
  t.mock.restoreAll()
  fakeProvider(t, 422)
  const response = await teamFetch(endpoint, post)
  assert.equal(response.status, 422)
  assert.equal(response.body, null)
  t.mock.restoreAll()
  fakeProvider(t, 200, [Buffer.alloc(2 * 1024 * 1024), Buffer.from('!')])
  await assert.rejects(teamFetch(endpoint, post), /响应过大/)
})

test('an aborted lookup cannot initiate a late model request', async t => {
  const { requests } = fakeProvider(t)
  const controller = new AbortController()
  const pending = teamFetch(endpoint, { ...post, signal: controller.signal })
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(requests.mock.callCount(), 0)
})
