# Search and ask

ReadCraft has one search, in `src/search/`. Every feature that needs to find something
uses it: the library's **Knowledge** hub (search and *Ask library*), the library search
box (*Inside your books and notes*), the reader's **Ask** tab, **Talk to the book**, the
search box in **Notes**, and the `search_library` / `ask_library` browser-agent tools.

## What is searched

- **Book text.** Each book's text is read from its file once (PDF text, or the text of
  EPUB, Kindle, Word and the other formats), kept on the device (`text-<id>`), and split
  into passages of about 150 words, with page numbers.
- **Notes.** Highlights, explanations, summaries, saved answers, rewrites and translations,
  with the quoted passage.

Books only in connected storage (not downloaded yet) are searched by their notes until
they're opened once.

## How

- **Words**: BM25 keyword ranking, always on. No AI, nothing leaves the device.
- **Meaning**: embeddings. Settings → Search picks the service. The default is **Sarvam's
  EmbeddingGemma 2** (`POST https://api.sarvam.ai/v2/embeddings`, model
  `embeddinggemma-2`, 768-dimension vectors, 100+ languages including the Indian ones,
  ₹2 per million tokens). It uses the Sarvam key from AI providers. Any OpenAI-compatible
  embeddings endpoint, or a Hugging Face sentence-embedding model, can be chosen instead.
  - Opt-in per book: *Make books searchable by meaning* first shows the passages,
    requests, tokens and price, and says the text is sent to the service.
  - Vectors are kept on the device (`vec-<id>`), tagged with the model that made them;
    changing the model means indexing again. Notes added later are embedded on the next
    search. Text and vectors are left out of backups and never synced: they are rebuilt
    from the books.
- Results from both are merged with reciprocal rank fusion. A result found by meaning
  carries a *meaning* tag.

## The search box and find bar

**Ctrl+K** (**⌘K** on Apple), or *Search* in the top bar, opens one search box anywhere
(`src/app/Palette.jsx`). It starts where the reader is and says so: the open book, or the
library folder or section on screen; Tab or the buttons widen it to the whole library.
It lists every exact match (`src/search/find.js`), grouped by what it is: books and
folders, book text, translations, explanations, summaries, rewrites, notes, questions and
answers, stories. Case, line breaks, quote and dash styles and end-of-line hyphens don't
matter. When the exact words are rare it adds *Related passages* from the ranked search
above. In a book, a number goes to that page.

Choosing book text opens the find bar in the reader, also on **Ctrl+F** / **⌘F**: every
match is marked on the pages (`src/reader/findMarks.js`), Enter and Shift+Enter (or F3,
Ctrl/⌘+G) step through them. Other results open their card, story or conversation.
Nothing here uses AI, except meaning search for books set up for it.

## Answers with sources

Ask (one book), Ask library (all books) and Talk retrieve the best passages and notes and
send them to the chat model numbered `[S1]`, `[S2]`…, together with the page the reader is
on. The model cites them; in the answer each number opens that book at that page, and
the cited sources are listed under it.
