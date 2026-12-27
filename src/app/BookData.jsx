// Export a book's data (notes, highlights, translations, rewrites, stories,
// chats), all of it or chosen parts, and import such a file back.
import { useEffect, useRef, useState } from "react";
import { PARTS, counts, countPart, exportData, exportMarkdown, importData, readData } from "../features/bookData.js";
import { download, slugify } from "../features/knowledge.js";
import { local } from "../storage/local.js";
import { t } from "../i18n/index.js";
import { app, confirmAsk, toast, useStore } from "./store.js";
import { bookChanged, reloadLibrary, viewer } from "./actions.js";
import { Modal } from "./Overlays.jsx";
import { Btn, Icon, IconBtn, Switch } from "./ui.jsx";

export const openBookData = (mode, bookId = app.get().book?.id) => bookId && app.set({ bookData: { mode, bookId }, toolbar: null });

// The open book, or a stored one (from the library).
async function loadBook(id) {
  return app.get().book?.id === id ? app.get().book : local.getBook(id);
}
async function saveBook(book) {
  if (app.get().book?.id === book.id) {
    app.set({ chat: book.chat || [], talk: book.talk || [] });
    viewer?.marks.set(book.marks || []);
    await bookChanged();
  }
  else await local.putBook(book);
  await reloadLibrary();
}

function PartList({ have, chosen, setChosen, source }) {
  const toggle = (p) => setChosen((c) => (c.includes(p) ? c.filter((x) => x !== p) : [...c, p]));
  const all = PARTS.map(([p]) => p).filter((p) => have[p]);
  return (
    <div className="bd-parts">
      <div className="bd-parts-head">
        <span className="field-label">{t(source ? "bd.inFile" : "bd.what")}</span>
        <button type="button" className="btn ghost sm" onClick={() => setChosen(chosen.length === all.length ? [] : all)}>
          {t(chosen.length === all.length ? "bd.none" : "bd.all")}
        </button>
      </div>
      <ul>
        {PARTS.map(([p, ic]) => (
          <li key={p}>
            <label className={`bd-part${have[p] ? "" : " bd-none"}`} data-part={p}>
              <input type="checkbox" checked={chosen.includes(p)} disabled={!have[p]} onChange={() => toggle(p)} />
              <span className="bd-icon">
                <Icon name={ic} size={17} />
              </span>
              <span className="bd-text">
                <strong>{t(`bd.part.${p}`)}</strong>
                <small>{t(`bd.part.${p}.hint`)}</small>
              </span>
              <span className="bd-count">{have[p] || "—"}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ExportView({ book, close }) {
  const have = counts(book);
  const [chosen, setChosen] = useState(() => PARTS.map(([p]) => p).filter((p) => have[p]));
  const [format, setFormat] = useState("json");
  const hasPictures = book.stories?.some((s) => s.panels?.some((x) => x.image));
  const [pictures, setPictures] = useState(true);
  const name = slugify(book.title);
  const go = () => {
    if (format === "json") download(`${name}.readcraft.json`, JSON.stringify(exportData(book, chosen, { pictures }), null, 2), "application/json");
    else download(`${name}.notes.md`, exportMarkdown(book, chosen), "text/markdown");
    toast(t("bd.exported"), "success");
    close();
  };
  const total = chosen.reduce((s, p) => s + (have[p] || 0), 0);
  return (
    <>
      <div className="bd-body">
        <PartList have={have} chosen={chosen} setChosen={setChosen} />
        <div className="field">
          <span className="field-label">{t("bd.format")}</span>
          <div className="seg wide" role="radiogroup" id="bd-format">
            {["json", "md"].map((f) => (
              <button key={f} type="button" role="radio" data-format={f} aria-checked={format === f} className={format === f ? "active" : ""} onClick={() => setFormat(f)}>
                {t(`bd.format.${f}`)}
              </button>
            ))}
          </div>
          <small className="field-hint">{t(`bd.format.${format}.hint`)}</small>
        </div>
        {format === "json" && hasPictures && chosen.includes("stories") && <Switch checked={pictures} onChange={setPictures} label={t("bd.pictures")} />}
      </div>
      <footer className="job-foot">
        <small className="field-hint">{t("bd.items", { n: total })}</small>
        <Btn className="primary" id="bd-export" icon="download" label={t("bd.download")} disabled={!chosen.length} onClick={go} />
      </footer>
    </>
  );
}

function ImportView({ book, close }) {
  const [file, setFile] = useState(null); // { name, data }
  const [chosen, setChosen] = useState([]);
  const [mode, setMode] = useState("merge");
  const input = useRef(null);
  const pickFile = async (f) => {
    if (!f) return;
    try {
      const data = readData(await f.text(), book);
      const have = Object.fromEntries(PARTS.map(([p]) => [p, countPart(data.parts?.[p])]));
      setFile({ name: f.name, data, have });
      setChosen(PARTS.map(([p]) => p).filter((p) => have[p]));
    } catch (e) {
      toast(t(e.message === "not-in-backup" ? "bd.notInBackup" : "bd.badFile"), "error");
    }
  };
  const other = file && file.data.book && file.data.book.id !== book.id && file.data.book.title !== book.title;
  const go = async () => {
    if (mode === "replace" && !(await confirmAsk({ title: t("bd.replaceTitle"), message: t("bd.replaceMsg", { parts: chosen.map((p) => t(`bd.part.${p}`)).join(", ") }), ok: t("bd.replace"), danger: true }))) return;
    const target = await loadBook(book.id);
    const added = importData(target, file.data, chosen, mode);
    await saveBook(target);
    toast(t("bd.imported", { n: added }), "success");
    close();
  };
  return (
    <>
      <div className="bd-body">
        <input ref={input} type="file" accept=".json,application/json" hidden id="bd-file" onChange={(e) => pickFile(e.target.files[0])} />
        <button
          type="button"
          className="dropzone bd-drop"
          onClick={() => input.current.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            pickFile(e.dataTransfer.files[0]);
          }}
        >
          <Icon name="upload" size={22} />
          <strong>{file ? file.name : t("bd.choose")}</strong>
          <small className="field-hint">{file ? t("bd.fileFrom", { title: file.data.book?.title || "?", date: (file.data.exportedAt || "").slice(0, 10) }) : t("bd.chooseHint")}</small>
        </button>
        {other && (
          <p className="bd-warn">
            <Icon name="alert" size={16} /> {t("bd.otherBook", { title: file.data.book.title })}
          </p>
        )}
        {file && (
          <>
            <PartList have={file.have} chosen={chosen} setChosen={setChosen} source />
            <div className="field">
              <span className="field-label">{t("bd.how")}</span>
              <div className="seg wide" role="radiogroup" id="bd-mode">
                {["merge", "replace"].map((m) => (
                  <button key={m} type="button" role="radio" data-mode={m} aria-checked={mode === m} className={mode === m ? "active" : ""} onClick={() => setMode(m)}>
                    {t(`bd.mode.${m}`)}
                  </button>
                ))}
              </div>
              <small className="field-hint">{t(`bd.mode.${mode}.hint`)}</small>
            </div>
          </>
        )}
      </div>
      <footer className="job-foot">
        <small className="field-hint">{file ? t("bd.items", { n: chosen.reduce((s, p) => s + (file.have[p] || 0), 0) }) : ""}</small>
        <Btn className="primary" id="bd-import" icon="upload" label={t("bd.import")} disabled={!file || !chosen.length} onClick={go} />
      </footer>
    </>
  );
}

export function BookDataDialog() {
  const bd = useStore((s) => s.bookData);
  useStore((s) => s.rev);
  const [book, setBook] = useState(null);
  useEffect(() => {
    setBook(null);
    if (bd) loadBook(bd.bookId).then(setBook);
  }, [bd?.bookId, bd?.mode]);
  const close = () => app.set({ bookData: null });
  const mode = bd?.mode;
  return (
    <Modal open={Boolean(bd)} onClose={close} className="modal jobs-dialog bd-dialog" id="book-data" labelledBy="bd-title">
      <header className="modal-head">
        <div>
          <h2 id="bd-title">{t(mode === "import" ? "bd.importTitle" : "bd.exportTitle")}</h2>
          <p className="field-hint">{book?.title.replace(/\.(pdf|epub|mobi|azw3?|prc|docx|fb2|x?html?|md|markdown|txt|cbz)$/i, "")}</p>
        </div>
        <div className="seg sm" role="tablist">
          {["export", "import"].map((m) => (
            <button key={m} type="button" role="tab" data-bd={m} aria-selected={mode === m} className={mode === m ? "active" : ""} onClick={() => app.set({ bookData: { ...bd, mode: m } })}>
              {t(`bd.${m}`)}
            </button>
          ))}
        </div>
        <IconBtn icon="x" tip={t("common.close")} onClick={close} />
      </header>
      {book && (mode === "import" ? <ImportView key={book.id} book={book} close={close} /> : <ExportView key={book.id} book={book} close={close} />)}
    </Modal>
  );
}
