import assert from 'node:assert/strict';
import { test } from 'node:test';
import BizError from '../src/error/biz-error.js';
import { handleExternalSend } from '../src/api/external-send.js';

const env = {
	EXTERNAL_SEND_API_KEY: 'test-key-only-not-a-production-secret',
	EXTERNAL_SEND_FROM: 'sender@example.com'
};
const message = { to: 'user@example.net', subject: '�����ʼ�', text: '����' };

function request(body = message, options = {}) {
	return new Request('https://mail.example.com/api/external/send', {
		method: 'POST',
		body: JSON.stringify(body),
		headers: { 'Content-Type': 'application/json', 'X-API-Key': env.EXTERNAL_SEND_API_KEY },
		...options
	});
}

function shouldNotSend() {
	assert.fail('Mail service should not run');
}

test('requires both the API key and sender configuration', async () => {
	for (const config of [{}, { EXTERNAL_SEND_API_KEY: env.EXTERNAL_SEND_API_KEY }, { ...env, EXTERNAL_SEND_API_KEY: 'short' }]) {
		const response = await handleExternalSend(request(), config, shouldNotSend);
		assert.equal(response.status, 404);
	}
});

test('requires a matching API key before reading a request body', async () => {
	for (const headers of [{}, { 'X-API-Key': `${env.EXTERNAL_SEND_API_KEY}-wrong` }, { token: env.EXTERNAL_SEND_API_KEY }]) {
		const incoming = request(undefined, { headers, body: '{' });
		const response = await handleExternalSend(incoming, env, shouldNotSend);
		assert.equal(response.status, 401);
		assert.equal(incoming.bodyUsed, false);
	}
});

test('accepts POST JSON and returns appropriate errors for other requests', async () => {
	const cases = [
		[request(undefined, { method: 'GET', body: undefined }), 405],
		[request(undefined, { headers: { 'X-API-Key': env.EXTERNAL_SEND_API_KEY } }), 415],
		[request(undefined, { body: '{' }), 400],
		[request([], {}), 400],
		[request({ ...message, from: 'different@example.com' }), 403],
		[request({ ...message, to: [] }), 400],
		[request({ ...message, cc: 4 }), 400],
		[request({ ...message, fromName: 'Injected\r\nBcc' }), 400],
		[request({ ...message, text: null }), 400],
		[request({ ...message, attachments: [{ filename: 'test.txt', content: '=bad' }] }), 400]
	];
	for (const [incoming, status] of cases) {
		const response = await handleExternalSend(incoming, env, shouldNotSend);
		assert.equal(response.status, status);
		assert.equal((await response.json()).code, status);
	}
});

test('maps HTML, text, recipients, display name and attachments to the existing send format', async () => {
	const incoming = request({
		...message,
		from: 'SENDER@EXAMPLE.COM',
		fromName: '��֯',
		to: ['user@example.NET', 'USER@example.net'],
		cc: ['User@example.net', 'cc@example.net'],
		bcc: ['cc@example.net', 'bcc@example.net'],
		html: '<p>����</p>',
		attachments: [{ filename: 'note.txt', content: 'aGVsbG8=', contentType: 'text/plain' }]
	});
	let calls = 0;
	const response = await handleExternalSend(incoming, env, async (from, params) => {
		calls++;
		assert.equal(from, env.EXTERNAL_SEND_FROM);
		assert.deepEqual(params, {
			name: '��֯', subject: message.subject, text: message.text, content: '<p>����</p>',
			receiveEmail: ['user@example.net'], ccEmail: ['cc@example.net'], bccEmail: ['bcc@example.net'],
			attachments: [{ filename: 'note.txt', content: 'aGVsbG8=', type: 'text/plain' }]
		});
		return [{ emailId: 12, unrelatedField: 'not returned' }];
	});
	assert.equal(calls, 1);
	assert.equal(response.status, 200);
	assert.deepEqual(await response.json(), { code: 200, message: 'success', data: { emailIds: [12] } });
});

test('rejects large streamed bodies and decoded attachments', async () => {
	const largeBody = request({ ...message, text: 'x'.repeat(8 * 1024 * 1024) });
	assert.equal(largeBody.headers.get('Content-Length'), null);
	const largeAttachment = request({
		...message, attachments: [{ filename: 'large.bin', content: Buffer.alloc(4 * 1024 * 1024 + 1).toString('base64') }]
	});
	for (const incoming of [largeBody, largeAttachment]) {
		const response = await handleExternalSend(incoming, env, shouldNotSend);
		assert.equal(response.status, 413);
	}
});

test('preserves the mail service permission errors and hides unexpected details', async t => {
	const denied = await handleExternalSend(request(), env, () => { throw new BizError('Sending is disabled', 403); });
	assert.equal(denied.status, 403);
	assert.equal((await denied.json()).message, 'Sending is disabled');
	t.mock.method(console, 'error', () => {});
	const failure = await handleExternalSend(request(), env, () => { throw new Error('internal provider detail'); });
	assert.equal(failure.status, 502);
	assert.equal((await failure.json()).message, 'Mail service could not complete the send');
});
