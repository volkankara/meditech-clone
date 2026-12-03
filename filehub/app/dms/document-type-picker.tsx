"use client";

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { normalizeSearchText } from "../../server/dms/domain";

const resultLimit = 40;

/** Searches the managed catalogue without turning arbitrary text into a document type. */
export function DocumentTypePicker({ types, value, disabled, onChange }: { types: string[]; value: string; disabled?: boolean; onChange: (value: string) => void }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState({ above: false, maxHeight: 220 });
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const catalogue = useMemo(() => [...new Set(types)].map((name) => ({ name, search: normalizeSearchText(name) })), [types]);
  const needle = normalizeSearchText(query.trim());
  const matches = catalogue.filter((item) => item.search.includes(needle));
  const visible = matches.slice(0, resultLimit);
  const activeIndex = Math.min(active, Math.max(0, visible.length - 1));
  const expanded = open && !disabled;
  const placeMenu = () => {
    const control = input.current;
    if (!control) return;
    const bounds = control.getBoundingClientRect();
    const modal = control.closest('[role="dialog"]')?.getBoundingClientRect();
    const below = Math.min(window.innerHeight, modal?.bottom ?? window.innerHeight) - bounds.bottom - 12;
    const above = bounds.top - Math.max(0, modal?.top ?? 0) - 12;
    const flip = below < 310 && above > below;
    setPlacement({ above: flip, maxHeight: Math.max(40, Math.min(220, (flip ? above : below) - 90)) });
  };
  useEffect(() => {
    if (!expanded) return;
    const resize = () => placeMenu();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [expanded]);
  const openMenu = () => { placeMenu(); setOpen(true); setQuery(""); setActive(0); };
  const choose = (type: string) => { onChange(type); setOpen(false); setQuery(""); };
  const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape" && expanded) {
      // Capture runs before the containing modal's native Escape listener.
      event.preventDefault(); event.stopPropagation(); setOpen(false); setQuery("");
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!expanded) openMenu();
      else setActive(event.key === "ArrowDown" ? Math.max(0, Math.min(activeIndex + 1, visible.length - 1)) : Math.max(0, activeIndex - 1));
    } else if (expanded && (event.key === "Home" || event.key === "End") && !event.ctrlKey && !event.metaKey) {
      event.preventDefault(); setActive(event.key === "Home" ? 0 : Math.max(0, visible.length - 1));
    } else if (expanded && event.key === "Enter") {
      event.preventDefault();
      if (visible[activeIndex]) choose(visible[activeIndex].name);
    }
  };
  return <div className="dms-type-picker">
    <label htmlFor={id}>Belge türü *</label>
    <div className="dms-type-anchor">
    <input ref={input} id={id} className="dms-input" name="type" type="text" role="combobox" required autoComplete="off" disabled={disabled}
      aria-autocomplete="list" aria-expanded={expanded} aria-controls={`${id}-options`} aria-describedby={`${id}-hint`}
      aria-activedescendant={expanded && visible.length ? `${id}-option-${activeIndex}` : undefined}
      placeholder="Belge türü ara ve seç" value={expanded ? query : value}
      onFocus={openMenu}
      onClick={() => { if (!expanded) openMenu(); }}
      onChange={(event) => { placeMenu(); setQuery(event.target.value); setActive(0); setOpen(true); }}
      onBlur={() => { setOpen(false); setQuery(""); }} onKeyDownCapture={keyDown} />
    {expanded && <div className={`dms-type-menu${placement.above ? " above" : ""}`}>
      <div id={`${id}-options`} role="listbox" aria-label="Belge türü seçenekleri" className="dms-type-options" style={{ maxHeight: placement.maxHeight }}>
        {visible.map((item, index) => <button key={item.name} id={`${id}-option-${index}`} type="button" role="option" tabIndex={-1}
          aria-selected={item.name === value} className={index === activeIndex ? "active" : undefined}
          ref={(element) => { if (element && index === activeIndex) element.scrollIntoView({ block: "nearest" }); }}
          onPointerDown={(event) => event.preventDefault()} onClick={() => choose(item.name)}>{item.name}</button>)}
      </div>
      <p className="dms-type-result" role="status">{matches.length ? `${matches.length} eşleşme${matches.length > resultLimit ? ` · İlk ${resultLimit} gösteriliyor; aramayı daraltın.` : ""}` : "Eşleşen tür yok. Yeni türü yönetici, Belge türlerini yönet ekranından tanımlayabilir."}</p>
    </div>}
    </div>
    <small id={`${id}-hint`} className="dms-muted">Seçili: {value || "Yok"} · {catalogue.length} tür. Yazın ve listeden seçin.</small>
  </div>;
}
