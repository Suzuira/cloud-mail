import BizError from '../error/biz-error.js';
import result from '../model/result.js';
import verifyUtils from '../utils/verify-utils.js';

const maxBodyBytes = 8 * 1024 * 1024;
const maxAttachmentBytes = 4 * 1024 * 1024;
const maxRecipients = 50;
const encoder = new TextEncoder();
const hmac = { name: 'HMAC', hash: 'SHA-256' };
const controlCharacters = /[\u0000-\u001f\u007f]/;

export async function handleExternalSend(request, env, send) {
	const key = env.EXTERNAL_SEND_API_KEY;
	const from = normalizeAddress(env.EXTERNAL_SEND_FROM);
	if (typeof key !== 'string' || key.length < 32 || !from) {
		return fail(404, 'External send API is disabled');
	}
	if (request.method !== 'POST') {
		return fail(405, 'Use POST', { Allow: 'POST' });
	}
	const providedKey = request.headers.get('X-API-Key');
	if (!providedKey || !await keysMatch(key, providedKey)) {
		return fail(401, 'Invalid API key');
	}
	if (request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
		return fail(415, 'Use application/json');
	}

	try {
		const body = await readJson(request);
		const params = normalizeMessage(body, from);
		const emails = await send(from, params);
		return Response.json(result.ok({ emailIds: emails.map(email => email.emailId) }), {
			headers: { 'Cache-Control': 'no-store' }
		});
	} catch (error) {
		if (error instanceof BizError && error.code >= 400 && error.code < 500) {
			return fail(error.code, error.message);
		}
		console.error('External mail send failed', error?.name);
		return fail(502, 'Mail service could not complete the send');
	}
}

async function keysMatch(expected, provided) {
	const expectedBytes = encoder.encode(expected);
	const key = await crypto.subtle.importKey('raw', expectedBytes, hmac, false, ['sign', 'verify']);
	const signature = await crypto.subtle.sign('HMAC', key, expectedBytes);
	return crypto.subtle.verify('HMAC', key, signature, encoder.encode(provided));
}

async function readJson(request) {
	if (Number(request.headers.get('Content-Length')) > maxBodyBytes) {
		throw new BizError('Request exceeds 8 MiB', 413);
	}
	if (!request.body) {
		throw new BizError('Request body must be valid JSON', 400);
	}

	const reader = request.body.getReader();
	const decoder = new TextDecoder();
	let bytesRead = 0;
	let json = '';
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			bytesRead += value.byteLength;
			if (bytesRead > maxBodyBytes) {
				await reader.cancel();
				throw new BizError('Request exceeds 8 MiB', 413);
			}
			json += decoder.decode(value, { stream: true });
		}
		return JSON.parse(json + decoder.decode());
	} catch (error) {
		if (error instanceof BizError) throw error;
		throw new BizError('Request body must be valid JSON', 400);
	} finally {
		reader.releaseLock();
	}
}

function normalizeMessage(body, from) {
	if (!body || typeof body !== 'object' || Array.isArray(body)) {
		throw new BizError('Request body must be a JSON object', 400);
	}
	if (body.from !== undefined && normalizeAddress(body.from)?.toLowerCase() !== from.toLowerCase()) {
		throw new BizError('Sender is not allowed for this API key', 403);
	}
	if (!validHeader(body.subject, 200)) {
		throw new BizError('subject must contain 1 to 200 characters without line breaks', 400);
	}
	if (body.fromName !== undefined && (!validHeader(body.fromName, 100) || /[<>,"\\]/.test(body.fromName))) {
		throw new BizError('fromName must be a plain display name of up to 100 characters', 400);
	}
	const { text = '', html = '' } = body;
	if (typeof text !== 'string' || typeof html !== 'string' || (!text.trim() && !html.trim())) {
		throw new BizError('Provide text, html, or both as strings', 400);
	}

	const seen = new Set();
	const receiveEmail = addresses(body.to, 'to', seen);
	const ccEmail = addresses(body.cc, 'cc', seen);
	const bccEmail = addresses(body.bcc, 'bcc', seen);
	if (!receiveEmail.length || seen.size > maxRecipients) {
		throw new BizError('Provide at least one to address and at most 50 unique recipients', 400);
	}

	return {
		name: body.fromName?.trim(),
		subject: body.subject.trim(),
		receiveEmail,
		ccEmail,
		bccEmail,
		text,
		content: html,
		attachments: normalizeAttachments(body.attachments)
	};
}

function validHeader(value, maxLength) {
	return typeof value === 'string' && value.length <= maxLength && value.trim() && !controlCharacters.test(value);
}

function normalizeAddress(value) {
	if (typeof value !== 'string' || !verifyUtils.isEmail(value.trim())) return null;
	const [local, domain] = value.trim().split('@');
	return `${local}@${domain.toLowerCase()}`;
}

function addresses(value, field, seen) {
	const values = typeof value === 'string' ? [value] : value ?? [];
	if (!Array.isArray(values) || values.length > maxRecipients) {
		throw new BizError(`${field} must be an email address or a list of up to 50 addresses`, 400);
	}
	const unique = [];
	for (const item of values) {
		const address = normalizeAddress(item);
		if (!address) throw new BizError(`${field} contains an invalid email address`, 400);
		const key = address.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		unique.push(address);
	}
	return unique;
}

function normalizeAttachments(attachments = []) {
	if (!Array.isArray(attachments) || attachments.length > 10) {
		throw new BizError('attachments must be a list of up to 10 items', 400);
	}
	let totalBytes = 0;
	return attachments.map(item => {
		const { filename, content, contentType = 'application/octet-stream' } = item ?? {};
		if (!validHeader(filename, 255) || /["/\\;]/.test(filename)) {
			throw new BizError('Attachment filename must be a plain filename', 400);
		}
		if (typeof contentType !== 'string' || !/^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/i.test(contentType)) {
			throw new BizError('Attachment contentType must be a MIME type', 400);
		}
		if (typeof content !== 'string' || !content.length || content.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(content)) {
			throw new BizError('Attachment content must be standard base64', 400);
		}
		try {
			totalBytes += atob(content).length;
		} catch {
			throw new BizError('Attachment content must be standard base64', 400);
		}
		if (totalBytes > maxAttachmentBytes) {
			throw new BizError('Attachments exceed 4 MiB combined', 413);
		}
		return { filename: filename.trim(), content, type: contentType.toLowerCase() };
	});
}

function fail(status, message, headers) {
	return Response.json(result.fail(message, status), {
		status,
		headers: { 'Cache-Control': 'no-store', ...headers }
	});
}
