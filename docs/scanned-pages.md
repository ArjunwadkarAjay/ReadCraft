# Pages without usable text: scans, old fonts, pictures and tables

Some PDFs have pages with no usable text: scans, photographed pages, pages
whose text comes out as gibberish (broken font encodings), and charts or
tables that are pictures. ReadCraft can read those pages with
[Sarvam Document AI](https://docs.sarvam.ai/doc-ai/parse/overview) (Parse,
on Sarvam Vision), with any model that sees images on an OpenAI-compatible
service, or for free on this device with
[PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) or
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
soon as it is read. The job can be paused and continued from the
reader bar or Jobs, and carries on by itself after the app is reloaded.

The ✕ on the reader bar takes it off the page; the job carries on, and the Jobs
button in the top bar shows how it's going.

**Settings → Features → Reading scanned pages** chooses who reads them:

- **On this device with PaddleOCR**, the default. It has models for Latin-script
  languages, Chinese, Japanese, Hindi, Marathi, Nepali and Sanskrit, Tamil,
  Telugu, Arabic, Urdu and Persian, Korean, Cyrillic, Greek and Thai. Pages in
  languages it has no model for are read with Tesseract by themselves. Settings
  lists those languages from PaddleOCR's model table (`src/reader/paddleModels.js`),
  so the list stays right when a model is added.
- **On this device with Tesseract**: faster on clean pages, much weaker on poor scans.
- **On this device with IBM Docling** ([Granite-Docling 258M](https://huggingface.co/ibm-granite/granite-docling-258M)
  through Transformers.js): finds headings and keeps tables as rows. English and
  other Latin-script languages, Chinese, Japanese and Arabic. It downloads about
  1.3 GB once and takes a few minutes a page, so it needs a computer with 8 GB
  of memory or more. Only the full-precision weights are used: the smaller
  (quantized) ones invented or repeated text in tests. A reading that loops or
  is only numbers counts as unclear. Pages in other languages, or a failed
  download, go on to PaddleOCR or Tesseract.
- **Sarvam AI** (Document AI).
- Any **OpenAI-compatible** connection, with a model that can see images
  (OpenAI, OpenRouter, a local Ollama, ...).

The first time pages are read by hand, a dialog asks once and remembers the
answer. If a job stops with an error, trying it again uses the current choice.

**Settings → Reading → Pages without text** chooses whether pages are read when
a PDF is added (on by default) or only when asked from the reader bar.

Books added before this checked and read the first time they are opened.

## Ways to read

| | On this device | Sarvam Document AI |
| --- | --- | --- |
| Cost | Free | ₹0.50 a page |
| Privacy | Nothing leaves the device | Pages are sent to Sarvam AI |
| Download | PaddleOCR: 18–31 MB; Tesseract: engine (~4 MB) and language (1–10 MB). Once | None |
| Good at | Printed text in all the languages the two read (every major Indian script, Latin, Cyrillic, Arabic, Hebrew, CJK incl. vertical, Thai, Ethiopic, ...) | Also tables, picture descriptions, handwriting, hard scans |
| Speed | A few seconds a page | About a minute for 20 pages |

An OpenAI-compatible model gets one picture per page and costs what that service
charges. It returns text without places on the page, so its text lies over the
page as one block.

### Which one is suggested

Every dialog that asks how to read marks one way **Recommended** and says why,
from the pages and from this computer (memory and processor cores, where the
browser tells them):

1. Most pages have tables or pictures, and a Sarvam key is set: Sarvam.
2. Most pages have tables, the computer is powerful (8+ cores, 8 GB+), and the
   language is one Docling reads: IBM Docling.
3. A small device (under 4 GB or 4 cores): Tesseract, the lightest.
4. PaddleOCR has a model for the language: PaddleOCR.
5. It has none for the language: Tesseract, or Sarvam when a key is set.

Ways that can't run are shown but can't be picked, with the reason ("Not
available for <language>", "Needs at least 8 GB of memory"). When a page is read
again, the way it was read last time is not the suggestion. The language list defaults to the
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
text** and, for any page, **OCR this page…**.

It needs a Sarvam AI key (Settings → AI providers). (For Sarvam.) The page language is the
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
  another provider for those pages.

## The badge on a read page

Every page that was read has a badge in its top corner, with two things in it:

- **Show OCR text** / **Show original page**: switch between the page as it is in the file (the default) and the text that was read, drawn over the page. In both, selecting a passage of a scanned page gives the read words.
- **OCR with another method…**: read that one page again with PaddleOCR, Tesseract, IBM Docling, Sarvam Document AI or the model that sees images chosen in Settings → Features. The text already there stays until the new one arrives, so nothing is lost if it fails.

On a page that couldn't be read clearly, the badge offers the second only.
