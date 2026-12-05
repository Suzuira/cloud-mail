# ����Ӧ�÷���

Star Mail �ṩ `POST /api/external/send`������Ӧ�á������нű��ͱ��غ��ͨ������ͷ `X-API-Key` ��Ȩ��

## ����

��Ŀ�� Worker �������������������Ԥ��������֤��

| ���� | ���� | ֵ |
| --- | --- | --- |
| `EXTERNAL_SEND_API_KEY` | Secret | ���� 32 ���ַ������ֵ������ `openssl rand -hex 32` ���� |
| `EXTERNAL_SEND_FROM` | ���� | Star Mail ���Ѵ��ڵ�һ�������ַ�������û���Ҫ�߱�����Ȩ�� |

��������ǰ���� `wrangler versions secret put EXTERNAL_SEND_API_KEY` ׼���� Secret �İ汾��`wrangler secret put` �����������°汾��ɾ������һ�����ü��ɹرոýӿڡ�

## ����

�� `STAR_MAIL_URL` ��Ϊ Worker �� HTTPS ��ַ���� `STAR_MAIL_API_KEY` ��Ϊͬһ��Կ������Ϊ Bash ʾ����

```bash
curl --fail-with-body "$STAR_MAIL_URL/api/external/send" \
  -H "X-API-Key: $STAR_MAIL_API_KEY" \
  -H 'Content-Type: application/json' \
  --data '{"to":"recipient@example.com","subject":"���Ų���","text":"����ʼ����Ա���Ӧ�á�"}'
```

| �ֶ� | ��ʽ |
| --- | --- |
| `to` | ���һ����ַ���ַ���� |
| `cc`��`bcc` | ��ѡ��һ����ַ���ַ���顣�ռ���ַ�� `to`��`cc`��`bcc` ˳��ȥ�أ��ϼ���� 50 �� |
| `subject` | ���1 �� 200 ���ַ������� |
| `text`��`html` | ������һ�����ͬʱ�ṩ��HTML �������ù���ͼƬ���ļ���ͨ�� `attachments` �ϴ� |
| `from` | ��ѡ���ṩʱ���� `EXTERNAL_SEND_FROM` ��ͬ |
| `fromName` | ��ѡ����������ʾ������� 100 ���ַ���ʡ��ʱʹ�������� |
| `attachments` | ��ѡ����� 10 ������ϼ���� 4 MiB��ÿ��Ϊ `{ "filename": "note.txt", "content": "aGVsbG8=", "contentType": "text/plain" }`��`content` Ϊ��׼ Base64��`contentType` ȱʡʱΪ `application/octet-stream` |

JSON ��������� 8 MiB���ʼ�����Ҳ�������Լ��Ĵ�С���ռ������ơ���ԿӦ�����ڵ��ö˵Ļ���������ƾ�ݴ洢�С�

## ��Ӧ

�ɹ����� HTTP 200 �� `{"code":200,"message":"success","data":{"emailIds":[123]}}`������ `emailIds` �� Star Mail �ķ�����¼ ID��վ��Ͷ�ݺ�վ���������� Star Mail ���������á�

| HTTP ״̬ | ���� |
| --- | --- |
| 400 | JSON ���ʼ��ֶβ�����Ҫ�� |
| 401 | ȱ����Կ����Կ��ƥ�� |
| 403 | ������ַδ��Ȩ���� Star Mail ����Ȩ�ޡ���ȡ�վ�����ƾܾ������� |
| 404 | �ӿ�δ���� |
| 405 | ���󷽷���Ч |
| 413 | ������򸽼����� |
| 415 | �����岻�� `application/json` |
| 502 | ���ŷ���δ���������������ʱ�� 502 ���Ȳ鿴������¼��������־�����ԣ������ظ�Ͷ�� |

���ؼ����ڲֿ��Ŀ¼���� `node --test mail-worker/test/external-send.test.mjs`��ʹ�� Node.js 22 ����°汾��
