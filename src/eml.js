// Opens a saved email (.eml) and returns its text and attachments. No mail server is involved.
const bytes = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0) & 255);
const decode = (text, charset = 'utf-8') => {
  try { return new TextDecoder(charset).decode(bytes(text)); } catch { return new TextDecoder().decode(bytes(text)); }
};
const unpack = (text) => { try { return atob(text.replace(/[^A-Za-z0-9+/]/g, '')); } catch { return ''; } };

function split(raw) {
  // A part can start with an empty line, which means it has no headers.
  if (/^\r?\n/.test(raw)) return { headers: {}, body: raw.replace(/^\r?\n/, '') };
  const gap = raw.search(/\r?\n\r?\n/);
  const top = (gap < 0 ? raw : raw.slice(0, gap)).replace(/\r?\n[ \t]+/g, ' ');
  const headers = Object.fromEntries(top.split(/\r?\n/).map((l) => l.match(/^([\w-]+):\s*(.*)$/)).filter(Boolean).map((m) => [m[1].toLowerCase(), m[2]]));
  return { headers, body: gap < 0 ? '' : raw.slice(gap).replace(/^(\r?\n){2}/, '') };
}

// Subjects and names can be encoded, such as =?utf-8?B?...?=
const words = (text = '') => text.replace(/(\?=)\s+(?==\?)/g, '$1').replace(/=\?([^?*]+)[^?]*\?([bq])\?([^?]*)\?=/gi, (_, charset, how, value) =>
  decode(/b/i.test(how) ? unpack(value) : quoted(value.replace(/_/g, ' ')), charset));
const quoted = (text) => text.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
const plainName = (text) => {
  const m = text.match(/^[\w-]*'[\w-]*'(.*)$/);
  try { return m ? decodeURIComponent(m[1]) : text; } catch { return m[1]; }
};
const param = (header = '', name) => plainName(words(header.match(new RegExp(`${name}\\*?=(?:"([^"]*)"|([^;\\s]+))`, 'i'))?.slice(1).find(Boolean) ?? ''));

// Long names are cut into numbered pieces: name*0="September "; name*1="statement.pdf"
const fileName = (header = '', name) => {
  const pieces = [...header.matchAll(new RegExp(`\\b${name}\\*(\\d+)\\*?=(?:"([^"]*)"|([^;\\s]+))`, 'gi'))].sort((a, b) => a[1] - b[1]);
  return pieces.length ? plainName(pieces.map((m) => m[2] ?? m[3]).join('')) : param(header, name);
};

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
  const data = how === 'base64' ? unpack(body.split('=')[0]) : how === 'quoted-printable' ? quoted(body) : body;
  const charset = param(type, 'charset') || 'utf-8', kind = type.match(/^(?:application|text)\/(pdf|csv)\b/i)?.[1];
  // A statement without a name is still a statement.
  const name = fileName(headers['content-disposition'], 'filename') || fileName(type, 'name') || (kind ? `Attachment ${found.files.length + 1}.${kind.toLowerCase()}` : '');
  if (name) found.files.push({ name, data: bytes(data) });
  else if (/^text\/plain/i.test(type)) found.text += (found.text ? '\n\n' : '') + decode(data, charset).trim();
  else if (/^text\/html/i.test(type)) found.html ??= decode(data, charset).replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>|<\/(p|div)>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(n)).replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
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
