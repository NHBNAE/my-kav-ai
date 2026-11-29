// A small Word document (.docx, opens also in Google Docs) built from simple markup, laid out right to left:
// "# " title, "## " chapter, "### " section, "- " list line, "| a | b |" table rows (the first row is the heading).
const zlib = require('zlib');

const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc32 = buf => { let c = 0xFFFFFFFF; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

function zip(files) {
  const parts = [], central = [];
  let offset = 0;
  for (const [name, text] of files) {
    const data = Buffer.from(text, 'utf8'), packed = zlib.deflateRawSync(data), file = Buffer.from(name, 'ascii');
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(8, 8); head.writeUInt16LE(0x21, 12);
    head.writeUInt32LE(crc32(data), 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(file.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); head.copy(entry, 6, 4, 30); entry.writeUInt32LE(offset, 42);
    parts.push(head, file, packed);
    central.push(entry, file);
    offset += 30 + file.length + packed.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
}

const xml = s => String(s).replace(/[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/gu, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const clean = s => String(s).replace(/\*+|`+|__+/g, '').trim();
const run = (text, bold) => '<w:r><w:rPr>' + (bold ? '<w:b/><w:bCs/>' : '') + '<w:rtl/></w:rPr><w:t xml:space="preserve">' + xml(text) + '</w:t></w:r>';
const para = (text, style, bold) => '<w:p><w:pPr>' + (style ? '<w:pStyle w:val="' + style + '"/>' : '') + '<w:bidi/></w:pPr>' + run(text, bold) + '</w:p>';

function table(rows) {
  const cols = Math.min(6, Math.max(...rows.map(r => r.length)));
  const width = Math.floor(9638 / cols);
  const line = side => '<w:' + side + ' w:val="single" w:sz="6" w:space="0" w:color="8EA9C1"/>';
  const cell = (text, head) => '<w:tc><w:tcPr><w:tcW w:w="' + width + '" w:type="dxa"/>' + (head ? '<w:shd w:val="clear" w:color="auto" w:fill="D9E5F1"/>' : '') + '</w:tcPr>' + para(text, 'TableText', head) + '</w:tc>';
  return '<w:tbl><w:tblPr><w:bidiVisual/><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>' + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(line).join('') + '</w:tblBorders>' +
    '<w:tblCellMar><w:left w:w="110" w:type="dxa"/><w:right w:w="110" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>' + ('<w:gridCol w:w="' + width + '"/>').repeat(cols) + '</w:tblGrid>' +
    rows.map((r, i) => '<w:tr>' + (i ? '' : '<w:trPr><w:tblHeader/></w:trPr>') + Array.from({ length: cols }, (_, c) => cell(r[c] || '', !i)).join('') + '</w:tr>').join('') + '</w:tbl>' + para('', 'TableText');
}

function body(markup) {
  const out = [];
  let rows = [];
  const flush = () => { if (rows.length) out.push(table(rows)); rows = []; };
  for (const raw of String(markup).split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('|')) {
      const cells = line.replace(/^\||\|$/g, '').split('|').map(clean);
      // the line of dashes under a heading row is not a row
      if (!cells.every(c => /^:?-*:?$/.test(c))) rows.push(cells);
      continue;
    }
    flush();
    const m = /^(#{1,6}|[-•*])\s+(.*)$/.exec(line);
    const text = clean(m ? m[2] : line);
    if (!text || /^[-_=]{3,}$/.test(line)) continue;
    const style = !m ? '' : m[1] === '#' ? 'Title' : m[1] === '##' ? 'Heading1' : m[1][0] === '#' ? 'Heading2' : 'ListBullet';
    out.push(para(text, style));
  }
  flush();
  return out.join('');
}

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const style = (id, name, pPr, rPr) => '<w:style w:type="paragraph" w:styleId="' + id + '"><w:name w:val="' + name + '"/>' + (id === 'Normal' ? '' : '<w:basedOn w:val="Normal"/><w:next w:val="Normal"/>') + '<w:qFormat/><w:pPr>' + pPr + '</w:pPr><w:rPr>' + rPr + '</w:rPr></w:style>';
const font = (size, color) => '<w:b/><w:bCs/><w:color w:val="' + color + '"/><w:sz w:val="' + size + '"/><w:szCs w:val="' + size + '"/>';
const STYLES = XML + '<w:styles ' + NS + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Arial" w:cs="Arial"/><w:sz w:val="22"/><w:szCs w:val="24"/><w:lang w:val="en-US" w:bidi="he-IL"/></w:rPr></w:rPrDefault>' +
  '<w:pPrDefault><w:pPr><w:bidi/><w:spacing w:after="140" w:line="288" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
  '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
  style('Title', 'Title', '<w:pBdr><w:bottom w:val="single" w:sz="12" w:space="6" w:color="1F4E79"/></w:pBdr><w:spacing w:after="280"/>', font(40, '1F4E79')) +
  style('Heading1', 'heading 1', '<w:keepNext/><w:spacing w:before="280" w:after="120"/><w:outlineLvl w:val="0"/>', font(30, '1F4E79')) +
  style('Heading2', 'heading 2', '<w:keepNext/><w:spacing w:before="180" w:after="80"/><w:outlineLvl w:val="1"/>', font(26, '2E74B5')) +
  style('ListBullet', 'List Bullet', '<w:numPr><w:numId w:val="1"/></w:numPr><w:spacing w:after="60"/>', '') +
  style('TableText', 'Table Text', '<w:spacing w:before="40" w:after="40" w:line="240" w:lineRule="auto"/>', '') + '</w:styles>';
const NUMBERING = XML + '<w:numbering ' + NS + '><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rels = list => XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + list.map(([type, target], i) => '<Relationship Id="rId' + (i + 1) + '" Type="' + REL + '/' + type + '" Target="' + target + '"/>').join('') + '</Relationships>';
const part = (name, type) => '<Override PartName="/word/' + name + '.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.' + type + '+xml"/>';

module.exports = markup => zip([
  ['[Content_Types].xml', XML + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' + part('document', 'document.main') + part('styles', 'styles') + part('numbering', 'numbering') + '</Types>'],
  ['_rels/.rels', rels([['officeDocument', 'word/document.xml']])],
  ['word/_rels/document.xml.rels', rels([['styles', 'styles.xml'], ['numbering', 'numbering.xml']])],
  ['word/styles.xml', STYLES],
  ['word/numbering.xml', NUMBERING],
  ['word/document.xml', XML + '<w:document ' + NS + '><w:body>' + body(markup) + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/><w:bidi/></w:sectPr></w:body></w:document>']
]);
