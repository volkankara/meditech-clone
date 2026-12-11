import { useEffect, useId, useRef, useState, type PointerEvent } from 'react';
import {
  BriefcaseBusiness,
  Building2,
  GripVertical,
  Network,
  Plus,
  Trash2,
  Unlink,
  Users,
} from 'lucide-react';
import { orderedSteps, stepMode, stepModeLabels, type FlowGraph, type FlowTarget } from '@portal/contracts';
export const kindLabels: Record<FlowTarget['kind'], string> = {
  department: 'Portal departmanı',
  erp: 'ERP departmanı',
  title: 'Görev unvanı',
  role: 'Portal rolü',
  group: 'Özel rol',
  person: 'Kişi',
};
function layers(graph: FlowGraph) {
  const levels = new Map<string, number>(), rows: FlowGraph['nodes'][] = [];
  for (const node of orderedSteps(graph, false)) {
    const level = Math.max(0, ...graph.edges.filter((e) => e.to === node.id).map((e) => levels.get(e.from)! + 1));
    levels.set(node.id, level);
    (rows[level] ??= []).push(node);
  }
  return rows;
}
function arranged(graph: FlowGraph): FlowGraph {
  const rows = layers(graph);
  return { ...graph, nodes: rows.flatMap((row, i) => row.map((node, col) => ({
    ...node, x: row.length === 1 ? .5 : (col + .5) / row.length, y: rows.length === 1 ? .5 : i / (rows.length - 1),
  }))) };
}
type Hand = {
  pointer: number;
  kind: 'add' | 'move' | 'wire';
  key: string;
  x: number;
  y: number;
  moved: boolean;
};
export function FlowCanvas({
  graph,
  targets,
  change,
  disabled = false,
}: {
  graph: FlowGraph;
  targets: FlowTarget[];
  change: (g: FlowGraph) => void;
  disabled?: boolean;
}) {
  const board = useRef<HTMLDivElement>(null),
    hand = useRef<Hand | null>(null),
    suppress = useRef<{ key: string; until: number } | null>(null);
  const [width, setWidth] = useState(500),
    [armed, setArmed] = useState(''),
    [selected, setSelected] = useState(''),
    [note, setNote] = useState(''),
    [search, setSearch] = useState(''),
    [kind, setKind] = useState(''),
    [bulk, setBulk] = useState(false), [recipients, pick] = useState<string[]>([]),
    [source, setSource] = useState(''), [bulkMode, setBulkMode] = useState<'ACK'|'VIEW'|'EDIT'>('VIEW'),
    [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const rows = layers(graph), widest = Math.max(1, ...rows.map((row) => row.length));
  const parallel = graph.edges.some((e, i) => graph.edges.slice(0, i).some((v) => v.from === e.from || v.to === e.to)) || (!!graph.parallelStart && widest > 1);
  const marker = 'arrow' + useId().replaceAll(':', ''),
    height = Math.max(382, Math.ceil(graph.nodes.length / 2) * 124 + 146, parallel ? rows.length * 110 : 0),
    half = Math.min(106, (width - 32) / 2);
  const labels = new Map(targets.map((t) => [t.key, t]));
  const name = (key: string) => labels.get(key)?.label ?? 'Dizinde bulunmayan kart · ' + key;
  const pos = (n: FlowGraph['nodes'][number]) => ({
    x: half + 12 + n.x * Math.max(1, width - 2 * (half + 12)),
    y: 51 + n.y * (height - 102),
  });
  const point = (x: number, y: number) => {
    const b = board.current!.getBoundingClientRect();
    return { x: x - b.left, y: y - b.top };
  };
  const norm = (p: { x: number; y: number }) => ({
    x: Math.max(0, Math.min(1, (p.x - half - 12) / Math.max(1, width - 2 * (half + 12)))),
    y: Math.max(0, Math.min(1, (p.y - 51) / (height - 102))),
  });
  useEffect(() => {
    if (!board.current) return;
    const ro = new ResizeObserver(() => setWidth(board.current?.clientWidth ?? 500));
    ro.observe(board.current);
    return () => ro.disconnect();
  }, []);
  const ordered = () => {
    try {
      return orderedSteps(graph, true);
    } catch {
      return [];
    }
  };
  function add(key: string, p?: { x: number; y: number }) {
    if (disabled) return;
    if (graph.nodes.length >= 64) {
      setNote('Bir şablonda en fazla 64 adım olabilir.');
      return;
    }
    const n = graph.nodes.length,
      id = crypto.randomUUID();
    // Keyboard insertion finds a free position without moving cards already arranged by the designer.
    const slots = Array.from({ length: Math.max(6, n + 1) }, (_, i) => ({
      x: i % 2 ? 0.75 : 0.25,
      y: (Math.floor(i / 2) + 0.5) / Math.max(3, Math.ceil((n + 1) / 2)),
    }));
    const best = slots.reduce((a, b) => {
      const distance = (s: typeof a) =>
        Math.min(...graph.nodes.map((v) => Math.hypot((s.x - v.x) * width, (s.y - v.y) * height)));
      return distance(b) > distance(a) ? b : a;
    });
    const nodes = [...graph.nodes, { id, key, ...(p ? norm(p) : best) }];
    change({ ...graph, nodes });
    setSelected(id);
    setNote(name(key) + ' eklendi.');
  }
  function link(from: string, to: string) {
    if (disabled) return;
    const g = { ...graph, edges: [...graph.edges, { from, to }] };
    try {
      orderedSteps(g, false);
      change(g);
      setNote('Kartlar bağlandı.');
    } catch (e) {
      setNote((e as Error).message);
    }
    setArmed('');
    setPointer(null);
  }
  function addRecipients() {
    if (!recipients.length || disabled || graph.nodes.length + recipients.length > 64) return;
    const parent = graph.nodes.find((node) => node.id === source);
    const additions = recipients.map((key, i) => ({ id: crypto.randomUUID(), key, mode: bulkMode,
      x: (i + .5) / recipients.length, y: parent ? Math.min(1, parent.y + .35) : .1 }));
    const combined = { ...graph, nodes: [...graph.nodes, ...additions],
      parallelStart: graph.parallelStart || (!parent && (graph.nodes.length > 0 || additions.length > 1)),
      edges: [...graph.edges, ...(parent ? additions.map((n) => ({ from: parent.id, to: n.id })) : [])] };
    const layout = arranged(combined);
    const placed = new Map(layout.nodes.map((n) => [n.id,n]));
    change({ ...combined, nodes: [...graph.nodes, ...additions.map((n) => placed.get(n.id)!)] });
    setNote(additions.length + ' alıcı eklendi.'); setBulk(false); pick([]); setArmed('');
  }
  function down(e: PointerEvent<HTMLElement>, type: Hand['kind'], key: string) {
    if (disabled || e.button !== 0 || !e.isPrimary) return;
    hand.current = { pointer: e.pointerId, kind: type, key, x: e.clientX, y: e.clientY, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
    if (type === 'wire') {
      setArmed(key);
      setNote('Hedef kartın girişini seçin.');
    } else if (type === 'move') {
      setSelected(key);
    }
  }
  function move(e: PointerEvent) {
    const h = hand.current;
    if (!h || h.pointer !== e.pointerId) return;
    if (Math.hypot(e.clientX - h.x, e.clientY - h.y) < 5 && !h.moved) return;
    h.moved = true;
    const p = point(e.clientX, e.clientY);
    if (h.kind === 'move')
      change({ ...graph, nodes: graph.nodes.map((n) => (n.id === h.key ? { ...n, ...norm(p) } : n)) });
    else setPointer(p);
  }
  function up(e: PointerEvent) {
    const h = hand.current;
    if (!h || h.pointer !== e.pointerId) return;
    hand.current = null;
    setPointer(null);
    if (!h.moved) return;
    suppress.current = { key: h.key, until: Date.now() + 450 };
    const p = point(e.clientX, e.clientY);
    if (h.kind === 'add') {
      if (p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height) add(h.key, p);
      else setNote('Kart eklenmedi. Kartı şemaya bırakın.');
    }
    if (h.kind === 'wire') {
      const t = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-in]');
      if (t?.dataset.in && board.current?.contains(t)) link(h.key, t.dataset.in);
      else {
        setArmed('');
        setNote('Bağlantı kurulmadı. Hedef kartın girişine bırakın.');
      }
    }
  }
  const clicked = (key: string, detail: number) =>
    !detail || suppress.current?.key !== key || Date.now() > suppress.current.until;
  const renderPath = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    'M ' +
    a.x +
    ' ' +
    (a.y + 31) +
    ' C ' +
    a.x +
    ' ' +
    (a.y + b.y) / 2 +
    ' ' +
    b.x +
    ' ' +
    (a.y + b.y) / 2 +
    ' ' +
    b.x +
    ' ' +
    (b.y - 33);
  const selectedNode = graph.nodes.find((n) => n.id === selected),
    chain = ordered();
  const shown = targets.filter(
    (t) =>
      (!kind || kind === t.kind) && t.label.toLocaleLowerCase('tr').includes(search.toLocaleLowerCase('tr')),
  );
  return (
    <div
      className="flow-editor"
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => {
        hand.current = null;
        setPointer(null);
        setArmed('');
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          hand.current = null;
          setArmed('');
          setPointer(null);
        }
      }}
    >
      <aside className="flow-palette">
        <h3>
          <Network size={17} /> Organizasyon
        </h3>
        <button type="button" className="flow-bulk-toggle" aria-expanded={bulk} disabled={disabled}
          onClick={() => { setBulk(!bulk); setSource(selected); pick([]); setArmed(''); }}>
          <Users size={16} /> Çoklu atama
        </button>
        {bulk && <div className="flow-bulk">
          <label>Alıcıları nereye bağlayalım?
            <select aria-label="Bağlantı kaynağı" value={source} onChange={(e) => setSource(e.target.value)}>
              <option value="">Akışın başlangıcına</option>
              {graph.nodes.map((n, i) => <option key={n.id} value={n.id}>{i + 1}. {name(n.key)}</option>)}
            </select></label>
          <label>Seçilenlerin işlemi<select aria-label="Seçilenlerin işlemi" value={bulkMode} onChange={(e) => setBulkMode(stepMode.parse(e.target.value))}>
            {stepMode.options.map((m) => <option key={m} value={m}>{stepModeLabels[m]}</option>)}</select></label>
          <p>Aşağıdaki listeden alıcıları seçin. Her biri için ayrı bir kart eklenir.</p>
        </div>}
        <label>
          Kart ara
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Kişi, departman, unvan veya rol"
          />
        </label>
        <label>
          Kart türü
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="">Tüm kartlar</option>
            {Object.entries(kindLabels).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <div className="flow-palette-list">
          {shown.map((t) => (
            <button
              className="flow-tile"
              key={t.key}
              type="button"
              disabled={disabled || (bulk && !recipients.includes(t.key) && graph.nodes.length + recipients.length >= 64)}
              data-target={t.key}
              aria-label={t.label + (bulk ? ' seç · ' : ' kartını ekle · ') + kindLabels[t.kind]}
              aria-pressed={bulk ? recipients.includes(t.key) : undefined}
              onPointerDown={(e) => { if (!bulk) down(e, 'add', t.key); }}
              onClick={(e) => {
                if (bulk) pick((old) => old.includes(t.key) ? old.filter((k) => k !== t.key) : [...old,t.key]);
                else if (clicked(t.key, e.detail)) add(t.key);
              }}
            >
              <GripVertical size={15} />
              <span>
                <b>{t.label}</b>
                <small>
                  {kindLabels[t.kind]} · {t.members} kişi
                </small>
              </span>
              <Plus size={14} />
            </button>
          ))}
          {!shown.length && <p>Eşleşen kart yok.</p>}
        </div>
        {bulk && <button type="button" className="flow-primary" disabled={disabled || !recipients.length} onClick={addRecipients}>
          {recipients.length ? recipients.length + ' alıcıyı ekle' : 'Alıcıları seçin'}
        </button>}
      </aside>
      <div className="flow-drawing">
        <div className="flow-instruction">
          Bir kartın çıkışını birden fazla kartın girişine bağlayabilirsiniz. Birleşen kart her önceki kararı bekler.
        </div>
        <label className="flow-parallel-start"><input type="checkbox" checked={!!graph.parallelStart} disabled={disabled}
          onChange={(e) => change({ ...graph, parallelStart: e.target.checked })}/> Birden fazla kart birlikte başlasın</label>
        <div className="flow-scroll">
          <div className="flow-board" ref={board} style={{ height, minWidth: parallel ? widest * 250 + 210 : undefined }} role="group" aria-label="Akış şeması">
            <svg aria-hidden="true" width="100%" height={height}>
              <defs>
                <marker
                  id={marker}
                  viewBox="0 0 9 9"
                  refX="8"
                  refY="4.5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto"
                >
                  <path d="M1 1 L8 4.5 L1 8" fill="none" stroke="currentColor" />
                </marker>
              </defs>
              {graph.edges.map((e) => {
                const a = graph.nodes.find((n) => n.id === e.from),
                  b = graph.nodes.find((n) => n.id === e.to);
                return a && b ? (
                  <path
                    key={e.from + ':' + e.to}
                    data-edge={e.from + ':' + e.to}
                    d={renderPath(pos(a), pos(b))}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    markerEnd={'url(#' + marker + ')'}
                  />
                ) : null;
              })}
              {pointer && armed && graph.nodes.some((n) => n.id === armed) && (
                <path
                  d={renderPath(pos(graph.nodes.find((n) => n.id === armed)!), {
                    x: pointer.x,
                    y: pointer.y + 33,
                  })}
                  fill="none"
                  stroke="currentColor"
                  strokeDasharray="5 4"
                />
              )}
            </svg>
            {!graph.nodes.length && (
              <span className="flow-placeholder">
                <Network size={27} /> İlk kartı buraya bırakın
              </span>
            )}
            {graph.nodes.map((n) => {
              const p = pos(n),
                t = labels.get(n.key),
                Icon =
                  t?.kind === 'department' || t?.kind === 'erp'
                    ? Building2
                    : t?.kind === 'title'
                      ? BriefcaseBusiness
                      : Users;
              return (
                <div
                  key={n.id}
                  data-node={n.id}
                  className={'flow-node' + (selected === n.id ? ' selected' : '')}
                  style={{ left: p.x, top: p.y, width: half * 2 }}
                >
                  <button
                    type="button"
                    className="flow-port in"
                    aria-label={name(n.key) + ' giriş'}
                    data-in={n.id}
                    disabled={disabled}
                    onClick={() => {
                      if (armed) link(armed, n.id);
                      else setNote('Önce önceki kartın çıkışını seçin.');
                    }}
                  >
                    <i />
                  </button>
                  <button
                    type="button"
                    className="flow-node-face"
                    aria-label={name(n.key) + ' kartını seç'}
                    onPointerDown={(e) => down(e, 'move', n.id)}
                    onClick={() => setSelected(n.id)}
                  >
                    <Icon size={19} />
                    <span>
                      <b>{name(n.key)}</b>
                      <small>
                        {chain.length ? (parallel ? 'Kart ' + (chain.findIndex((v) => v.id === n.id) + 1) : (chain.findIndex((v) => v.id === n.id) + 1) + '. adım') + ' · ' : ''}
                        {stepModeLabels[n.mode ?? 'ACK']}
                      </small>
                    </span>
                  </button>
                  <button
                    type="button"
                    className={'flow-port out' + (armed === n.id ? ' armed' : '')}
                    aria-pressed={armed === n.id}
                    aria-label={name(n.key) + ' çıkış'}
                    data-out={n.id}
                    disabled={disabled}
                    onPointerDown={(e) => down(e, 'wire', n.id)}
                    onClick={(e) => {
                      if (clicked(n.id, e.detail)) {
                        setArmed(n.id);
                        setNote('Hedef kartın girişini seçin.');
                      }
                    }}
                  >
                    <i />
                  </button>
                </div>
              );
            })}
            {pointer && hand.current?.kind === 'add' && (
              <span
                aria-hidden="true"
                className="flow-float"
                style={{
                  left: Math.max(4, Math.min(width - 110, pointer.x)),
                  top: Math.max(4, Math.min(height - 30, pointer.y)),
                }}
              >
                {name(hand.current.key)}
              </span>
            )}
          </div>
        </div>
        <div className="flow-canvas-tools">
          <span role="status">
            {note ||
              (chain.length ? parallel ? chain.length + ' kart · ' + graph.edges.length + ' bağlantı' : chain.map((n) => name(n.key)).join(' → ') : 'Bağlantılar henüz tamamlanmadı.')}
          </span>
          {graph.nodes.length > 1 && <button type="button" disabled={disabled} onClick={() => change(arranged(graph))}><Network size={14}/> Şemayı düzenle</button>}
          {selectedNode && !disabled && (
            <div>
              <label>
                Seçili kartın işlemi
                <select
                  aria-label="Seçili kartın işlemi"
                  value={selectedNode.mode ?? 'ACK'}
                  onChange={(e) =>
                    change({
                      ...graph,
                      nodes: graph.nodes.map((n) =>
                        n.id === selected ? { ...n, mode: stepMode.parse(e.target.value) } : n,
                      ),
                    })
                  }
                >
                  {stepMode.options.map((m) => (
                    <option key={m} value={m}>
                      {stepModeLabels[m]}
                    </option>
                  ))}
                </select>
              </label>
              {graph.edges.filter((e) => e.from === selected || e.to === selected).length > 1 && <details>
                <summary>Tek bağlantı kaldır</summary>
                {graph.edges.filter((e) => e.from === selected || e.to === selected).map((edge) => <button key={edge.from + edge.to} type="button"
                  onClick={() => change({ ...graph, edges: graph.edges.filter((e) => e !== edge) })}><Unlink size={13}/>
                  {name(graph.nodes.find((n) => n.id === edge.from)!.key)} → {name(graph.nodes.find((n) => n.id === edge.to)!.key)}
                </button>)}
              </details>}
              <button
                type="button"
                onClick={() => {
                  change({
                    ...graph,
                    edges: graph.edges.filter((e) => e.from !== selected && e.to !== selected),
                  });
                  setArmed('');
                  setNote('Seçili kartın bağlantıları kaldırıldı.');
                }}
              >
                <Unlink size={14} />
                Bağlantıları kaldır
              </button>
              <button
                type="button"
                onClick={() => {
                  change({
                    ...graph,
                    nodes: graph.nodes.filter((n) => n.id !== selected),
                    edges: graph.edges.filter((e) => e.from !== selected && e.to !== selected),
                  });
                  setSelected('');
                  setArmed('');
                  setNote('Kart kaldırıldı.');
                }}
              >
                <Trash2 size={14} />
                Kartı kaldır
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
