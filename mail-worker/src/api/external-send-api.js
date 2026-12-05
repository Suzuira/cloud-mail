import { Hono } from 'hono';
import { parseHTML } from 'linkedom';
import { handleExternalSend } from './external-send.js';
import BizError from '../error/biz-error';
import { isDel, userConst } from '../const/entity-const';
import accountService from '../service/account-service';
import attService from '../service/att-service';
import emailService from '../service/email-service';
import permService from '../service/perm-service';
import proxyService from '../service/proxy-service';
import settingService from '../service/setting-service';
import userService from '../service/user-service';
import domainUtils from '../utils/domain-uitls';
import emailUtils from '../utils/email-utils';

const app = new Hono();

app.all('/api/external/send', c => handleExternalSend(c.req.raw, c.env, async (from, params) => {
	const account = await accountService.selectByEmailIncludeDel(c, from);
	if (!account || account.isDel !== isDel.NORMAL) {
		throw new BizError('Configured sender is unavailable', 403);
	}
	const user = await userService.selectById(c, account.userId);
	if (!user || user.status !== userConst.status.NORMAL) {
		throw new BizError('Configured sender is unavailable', 403);
	}
	if (user.email !== c.env.admin) {
		const permissions = await permService.userPermKeys(c, user.userId);
		if (!permissions.includes('email:send')) {
			throw new BizError('Configured sender lacks permission to send', 403);
		}
	}

	if (params.content.trim()) {
		await checkInlineImages(c, params.content);
		params.text ||= emailUtils.htmlToText(params.content);
	} else {
		const escapedText = params.text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
		params.content = `<div>${escapedText.replace(/\r\n|\r|\n/g, '<br>')}</div>`;
	}

	return emailService.send(c, { ...params, accountId: account.accountId }, user.userId);
}));

async function checkInlineImages(c, html) {
	const { document } = parseHTML(proxyService.restoreHtml(html));
	const images = document.querySelectorAll('img[src]');
	if (!images.length) return;

	// External callers can attach their own files. Do not let HTML look up an existing stored object.
	const { r2Domain } = await settingService.query(c);
	const storageOrigin = domainUtils.toOssDomain(r2Domain);
	for (const img of images) {
		const source = img.getAttribute('src');
		if (attService.fromAttSrc(source) || (storageOrigin && source.startsWith(storageOrigin))) {
			throw new BizError('Use attachment content for files stored by Cloud Mail', 400);
		}
	}
}

export default app;
