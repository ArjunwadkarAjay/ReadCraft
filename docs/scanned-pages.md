# Scanned pages, pictures and tables (Sarvam Document AI)

Some PDFs have pages with no usable text: scans, photographed pages, pages
whose text comes out as gibberish (broken font encodings), and charts or
tables that are pictures. ReadCraft can read those pages with
[Sarvam Document AI](https://docs.sarvam.ai/doc-ai/parse/overview) (Parse,
on Sarvam Vision), and only those pages.

## When a page is sent

When a PDF is opened for the first time, every page is checked on this device
(in the background, once per book):

| Page | Sent? |
| --- | --- |
| Has proper text and no large picture | Never |
| Has a picture but (almost) no text: a scan | Offered |
| Has text, but it's mostly unreadable characters | Offered |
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
- PDFs whose text uses an old Indian-language font (for example Kruti Dev)
  look like proper English letters, so they aren't detected; use **Read this
  page with Document AI** on such a page.
