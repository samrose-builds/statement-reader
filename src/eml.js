// Opens a saved email (.eml) and returns its text and attachments. No mail server is involved.
const bytes = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0) & 255);
const utf8 = (text) => new TextDecoder().decode(bytes(text));

function split(raw) {
  const gap = raw.search(/\r?\n\r?\n/);
  const top = (gap < 0 ? raw : raw.slice(0, gap)).replace(/\r?\n[ \t]+/g, ' ');
  const headers = Object.fromEntries(top.split(/\r?\n/).map((l) => l.match(/^([\w-]+):\s*(.*)$/)).filter(Boolean).map((m) => [m[1].toLowerCase(), m[2]]));
  return { headers, body: gap < 0 ? '' : raw.slice(gap).replace(/^(\r?\n){2}/, '') };
}

// Subjects and names can be encoded, such as =?utf-8?B?...?=
const words = (text = '') => text.replace(/=\?[^?]+\?([bq])\?([^?]*)\?=\s*/gi, (_, how, value) =>
  utf8(/b/i.test(how) ? atob(value) : quoted(value.replace(/_/g, ' '))));
const quoted = (text) => text.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
const plainName = (text) => {
  const m = text.match(/^[\w-]*'[\w-]*'(.*)$/);
  try { return m ? decodeURIComponent(m[1]) : text; } catch { return m[1]; }
};
const param = (header = '', name) => plainName(words(header.match(new RegExp(`${name}\\*?=(?:"([^"]*)"|([^;\\s]+))`, 'i'))?.slice(1).find(Boolean) ?? ''));

function walk(raw, found) {
  const { headers, body } = split(raw);
  const type = headers['content-type'] ?? 'text/plain', edge = param(type, 'boundary');
  if (/^multipart\//i.test(type) && edge) {
    body.split(`--${edge}`).slice(1).filter((part) => !part.startsWith('--')).forEach((part) => walk(part.replace(/^\r?\n/, ''), found));
    return;
  }
  // A forwarded message is an email inside an email.
  if (/^message\/rfc822/i.test(type)) { walk(body, found); return; }
  const how = (headers['content-transfer-encoding'] ?? '').toLowerCase();
  const data = how === 'base64' ? atob(body.replace(/[^A-Za-z0-9+/=]/g, '')) : how === 'quoted-printable' ? quoted(body) : body;
  const name = param(headers['content-disposition'], 'filename') || param(type, 'name');
  if (name) found.files.push({ name, data: bytes(data) });
  else if (/^text\/plain/i.test(type)) found.text += (found.text ? '\n\n' : '') + utf8(data).trim();
  else if (/^text\/html/i.test(type)) found.html ??= utf8(data).replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>|<\/(p|div)>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();
}

export function readEmail(data) {
  // One character per byte, so attachments survive untouched.
  let raw = '';
  for (let i = 0; i < data.length; i += 8192) raw += String.fromCharCode(...data.subarray(i, i + 8192));
  const { headers } = split(raw), found = { text: '', files: [] };
  walk(raw, found);
  const from = words(headers.from);
  return { from: from.replace(/\s*<.*$/, '').replace(/"/g, '').trim(), subject: words(headers.subject), text: found.text || (found.html ?? ''), files: found.files };
}
