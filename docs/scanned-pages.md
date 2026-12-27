# Pages without usable text: scans, old fonts, pictures and tables

Some PDFs have pages with no usable text: scans, photographed pages, pages
whose text comes out as gibberish (broken font encodings), and charts or
tables that are pictures. ReadCraft can read those pages with
[Sarvam Document AI](https://docs.sarvam.ai/doc-ai/parse/overview) (Parse,
on Sarvam Vision) or for free on this device with
[Tesseract](https://github.com/tesseract-ocr/tesseract) (through
[tesseract.js](https://github.com/naptha/tesseract.js)), and only those pages.

## Old Indian-language fonts

Many Hindi, Marathi and Sanskrit PDFs were typeset with fonts made before
Unicode (Kruti Dev, Chanakya, Walkman, DevLys, ...). They put Devanagari shapes
on Latin character codes, so the page looks right but its text is
`ÒU, ¡Ò,Ê ÁΣ§` or `Hkkjr ljdkj`. Every PDF reader (Acrobat, Chrome, pdf.js)
shows such pages fine and copies them as nonsense, because there is no real
Hindi text in the file. The fixes are a converter for that exact font, or
reading the page as a picture (OCR). There are dozens of such fonts, each with
its own mapping, so ReadCraft reads the page: it is detected as "old font" and
offered for reading, and highlights made on it before are corrected from the
text that was read.

## When pages are read

When a PDF is added, a **Read pages** job (see Jobs) checks every page and reads
the ones without usable text, in the background and one book at a time. The
book opens straight away; each page shows a small label (*No usable text*,
*Waiting to be read*, *Reading this page…*, *✓ Text read*) and gets its text as
soon as it is read. The job can be paused, resumed or cancelled from the
reader bar or Jobs, and carries on by itself after the app is reloaded.

Settings → Reading → **Pages without text** chooses:

- **Read them when a PDF is added** (on by default). Off: the reader bar offers
  reading when such a book is opened.
- **On this device** (default) or **Sarvam Document AI**. The first time pages are read by hand, the dialog asks once and remembers the answer; after that (or once it is set here) it is not asked again.
- The language for on-device reading: automatic (the book language, or Hindi
  for an old-font book set to English) or any of the 123 languages.

Books added before this checked and read the first time they are opened.

## Two ways to read

| | On this device | Sarvam Document AI |
| --- | --- | --- |
| Cost | Free | ₹0.50 a page |
| Privacy | Nothing leaves the device | Pages are sent to Sarvam AI |
| Download | Engine (~4 MB) and the language model (1–10 MB), once | None |
| Good at | Printed text in all 123 languages Tesseract reads (every major Indian script, Latin, Cyrillic, Arabic, Hebrew, CJK incl. vertical, Thai, Ethiopic, ...) | Also tables, picture descriptions, handwriting, hard scans |
| Speed | A few seconds a page | About a minute for 20 pages |

The dialog picks the device for text pages and Document AI when most pages are
pictures or tables (if a Sarvam key is set). The language list defaults to the
book's language, or Hindi for an old-font book whose language is English.

## When a page is sent

When a PDF is opened for the first time, every page is checked on this device
(in the background, once per book):

| Page | Sent? |
| --- | --- |
| Has proper text and no large picture | Never |
| Has a picture but (almost) no text: a scan | Offered |
| Has text, but it's mostly unreadable characters, or an old non-Unicode font | Offered |
| Has text, plus a picture covering a quarter of the page or more (a chart, a photographed table, a diagram) | Offered |
| An already-OCR'd scan (a full-page picture under plenty of text) | Never |

If any page qualifies, a bar at the top of the reader says how many, with
**Read them**. Nothing is sent until you confirm the dialog, which shows the
number of pages and the price (₹0.50 a page on pay as you go). **Not now**
hides the bar for that book; the zoom menu still has **Read pages without
text** and, for any page, **Read this page with Document AI**.

It needs a Sarvam AI key (Settings → AI providers). The page language is the
book language in the reader settings, when Document AI supports it.

## What you get

- The page's text in reading order, with tables kept as rows
  (`cell | cell | cell`) and pictures as `[Chart: …]`, `[Picture: …]`
  descriptions. Page numbers are left out.
- Explain, Translate, Listen, Ask, Talk, many-page jobs and search all use it.
- Scanned pages get an invisible text layer over the words, so you can select,
  highlight and explain text on them like on any other page.

The result is kept on this device (`docai-<book id>`), is included in backups,
and is removed when the book is deleted. Pages are sent 20 at a time (Parse's
limit per request), and each batch is kept as soon as it's back, so stopping
halfway keeps what was read.

## Not covered yet

- E-books (EPUB, Kindle, comics): only PDFs are checked.
- On-device reading doesn't describe pictures or keep tables as rows; use
  Document AI for those pages.

## Seeing the original page

Pages are always shown as they are in the file. Every page that was read has a badge in its top corner (✓ Text read ▾). Tap it to choose how the viewer shows that page:

- **Original page** (the default): exactly as in the file, with its own text.
- **Select the read text**: the page as scanned, with the text that was read under it, so selecting a passage gives the read words.
- **Show the read text**: the text that was read is drawn over the page, to check it.

Whatever the view, search, read aloud, Explain, Translate and Ask use the text that was read.

The same menu reads that one page again with Sarvam Document AI. The text already read stays until Sarvam's reading arrives, so nothing is lost if it fails. On a page that couldn't be read clearly, the badge offers Sarvam for that page.
