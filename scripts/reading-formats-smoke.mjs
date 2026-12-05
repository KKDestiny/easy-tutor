import { createRequire } from 'node:module';
import { parseReadingFile } from '../server/src/readingImport.js';
import { decodeTextBuffer } from '../server/src/textEncoding.js';
import { splitChapters } from '../server/src/ingest.js';

const require = createRequire(new URL('../server/package.json', import.meta.url));
const AdmZip = require('adm-zip');

let passed = 0;
function ok(cond, label, detail = '') {
  if (!cond) {
    console.error(`失败: ${label}${detail ? ` — ${detail}` : ''}`);
    process.exitCode = 1;
    throw new Error(label);
  }
  passed += 1;
  console.log(`通过: ${label}`);
}

// 1. GBK 文本
const gbkHex = 'b5dad2bbd5c220d0c7c7f20ad0a1cdf5d7d3d7a1d4dabadcd0a1b5c4d0c7c7f2c9cfa3acc3bfccecb8f8c3b5b9e5bdbdcbaea1a30a0ab5dab6fed5c220b3f6b7a20acbfbc0ebbfaad0c7c7f2a3acc8a5b0ddb7c3b1f0b5c4d0c7c7f2a1a30a';
const gbk = decodeTextBuffer(Buffer.from(gbkHex, 'hex'));
ok(gbk.encoding === 'gb18030', 'GBK 识别', gbk.encoding);
ok(gbk.text.includes('小王子'), 'GBK 解码正确', JSON.stringify(gbk.text.slice(0, 30)));

// 2. UTF-16LE（带 BOM）
const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('第一章 星球\n小王子住在星球上。', 'utf16le')]);
const decoded16 = decodeTextBuffer(utf16);
ok(decoded16.encoding === 'utf-16le', 'UTF-16LE 识别', decoded16.encoding);
ok(decoded16.text.includes('小王子'), 'UTF-16LE 解码正确');

// 空白正文不应生成空章节（扫描版 PDF 没有文字层）
ok(splitChapters('   \n\n').chapters.length === 0, '空白文本不产生空章节');
const blankBook = await parseReadingFile(Buffer.from('   \n\n'), 'blank.txt', 'txt');
ok(blankBook.chapters.length === 0, '空白 TXT 不生成章节');

// 3. TXT 分章
const gbkBook = await parseReadingFile(Buffer.from(gbkHex, 'hex'), 'book.txt', 'txt');
ok(gbkBook.chapters.length === 2, 'TXT 分成两章', String(gbkBook.chapters.length));
ok(gbkBook.chapters[0].title.includes('第一章'), 'TXT 章节标题正确', gbkBook.chapters[0].title);

// 4. HTML
const html = '<html><body><h1>第一章 星球</h1><p>小王子住在很小的星球上。</p><h1>第二章 出发</h1><p>他离开星球。</p></body></html>';
const htmlBook = await parseReadingFile(Buffer.from(html), 'book.html', 'html');
ok(htmlBook.chapters.length >= 2, 'HTML 分章成功', String(htmlBook.chapters.length));
ok(htmlBook.chapters[0].text.includes('小王子'), 'HTML 正文正确');

// 5. FB2
const fb2 = `<?xml version="1.0" encoding="utf-8"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><body>
<section><title><p>第一章 星球</p></title><p>小王子住在很小的星球上。</p></section>
<section><title><p>第二章 出发</p></title><p>他离开星球。</p></section>
</body></FictionBook>`;
const fb2Book = await parseReadingFile(Buffer.from(fb2), 'book.fb2', 'fb2');
ok(fb2Book.chapters.length >= 2, 'FB2 分章成功', String(fb2Book.chapters.length));

// 6. EPUB（最小可用结构）
const zip = new AdmZip();
zip.addFile('mimetype', Buffer.from('application/epub+zip'));
zip.addFile('META-INF/container.xml', Buffer.from(
  '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">'
  + '<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
));
zip.addFile('OEBPS/content.opf', Buffer.from(
  '<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="bid">'
  + '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>测试书</dc:title><dc:language>zh</dc:language>'
  + '<dc:identifier id="bid">test-1</dc:identifier></metadata><manifest>'
  + '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>'
  + '<item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/>'
  + '<item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/>'
  + '</manifest><spine toc="ncx"><itemref idref="c1"/><itemref idref="c2"/></spine></package>',
));
zip.addFile('OEBPS/toc.ncx', Buffer.from(
  '<?xml version="1.0" encoding="utf-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">'
  + '<head/><docTitle><text>测试书</text></docTitle><navMap>'
  + '<navPoint id="n1" playOrder="1"><navLabel><text>第一章 开始</text></navLabel><content src="c1.xhtml"/></navPoint>'
  + '<navPoint id="n2" playOrder="2"><navLabel><text>第二章 继续</text></navLabel><content src="c2.xhtml"/></navPoint>'
  + '</navMap></ncx>',
));
zip.addFile('OEBPS/c1.xhtml', Buffer.from(
  '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>第一章</title></head><body>'
  + '<h1>第一章 开始</h1><p>小王子住在很小的星球上。</p><p>他每天给玫瑰浇水。</p></body></html>',
));
zip.addFile('OEBPS/c2.xhtml', Buffer.from(
  '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>第二章</title></head><body>'
  + '<h1>第二章 继续</h1><p>他离开星球，去拜访别的星球。</p></body></html>',
));
const epubBook = await parseReadingFile(zip.toBuffer(), 'book.epub', 'epub');
ok(epubBook.ebook === true, 'EPUB 标记为原版电子书');
ok(epubBook.chapters.length === 2, 'EPUB 按 spine 分章', String(epubBook.chapters.length));
ok(epubBook.chapters[0].title === '第一章 开始', 'EPUB 目录标题映射', epubBook.chapters[0].title);
ok(epubBook.chapters[0].text.includes('小王子'), 'EPUB 正文去标签正确');

console.log(`\n通过 ${passed} 项，失败 0 项`);
