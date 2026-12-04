import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { DEFAULT_DECK_COVER, getDeckCoverCrop, MAX_DECK_COVER_ZOOM, VERTICAL_DECK_COVER_ASPECT } from "../domain/deckCover";
import { getCardImagePath } from "../services/cardImageService";
import { fileToDataUrl } from "../services/deckService";
import type { Card } from "../types/Card";
import type { DeckCover, DeckCoverOrientation } from "../types/Deck";
import ArchiveIcon from "./ArchiveIcon";
import ModalDialog from "./ModalDialog";
import styles from "./DeckCoverCropper.module.scss";

interface DeckCoverCropperProps {
  cards: Card[];
  image: string | null;
  cover?: DeckCover;
  fallback?: string;
  horizontalAspect: number;
  onClose: () => void;
  onApply: (image: string | null, cover?: DeckCover) => void;
}

interface CropDrag {
  pointer: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  travelX: number;
  travelY: number;
}

const coverFormats = [
  { value: "horizontal", label: "Horizontal" },
  { value: "vertical", label: "Vertical" },
] as const satisfies readonly { value: DeckCoverOrientation; label: string }[];

function positionPercent(value: number) {
  return Math.round(Math.max(0, Math.min(100, value)));
}

export default function DeckCoverCropper({ cards, image, cover, fallback, horizontalAspect, onClose, onApply }: DeckCoverCropperProps) {
  const titleId = useId();
  const instructionsId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  const pickerButton = useRef<HTMLButtonElement>(null);
  const imageFrame = useRef<HTMLDivElement>(null);
  const drag = useRef<CropDrag | null>(null);
  const [draftImage, setDraftImage] = useState(image);
  const [draftCover, setDraftCover] = useState(cover);
  const [loaded, setLoaded] = useState<{ source: string; ratio: number | null }>();
  const [reading, setReading] = useState(false);
  const [uploadError, setUploadError] = useState(false);
  const [choosingCard, setChoosingCard] = useState(false);
  const [search, setSearch] = useState("");
  const framing = draftCover ?? DEFAULT_DECK_COVER;
  const orientation = framing.orientation ?? "horizontal";
  const defaultFraming = framing.orientation ? { ...DEFAULT_DECK_COVER, orientation } : undefined;
  const isAdjusted = framing.zoom !== DEFAULT_DECK_COVER.zoom
    || framing.x !== DEFAULT_DECK_COVER.x || framing.y !== DEFAULT_DECK_COVER.y;
  const card = cards.find(card => card.id.toLowerCase() === framing.cardId?.toLowerCase());
  const source = card ? getCardImagePath(card, "full") : draftImage || fallback;
  const loadedRatio = loaded?.source === source ? loaded?.ratio : undefined;
  const cropAspect = orientation === "vertical" ? VERTICAL_DECK_COVER_ASPECT : horizontalAspect;
  const crop = loadedRatio ? getDeckCoverCrop(framing, loadedRatio, cropAspect) : undefined;

  useEffect(() => {
    (choosingCard ? picker.current : pickerButton.current)?.focus();
  }, [choosingCard]);

  const closePicker = () => setChoosingCard(false);
  const selectCard = (selected: Card) => {
    closePicker();
    if (selected.id === card?.id) return;
    setDraftCover({ ...(defaultFraming ?? DEFAULT_DECK_COVER), cardId: selected.id });
    setDraftImage(null);
    if (getCardImagePath(selected, "full") !== source) setLoaded(undefined);
    setUploadError(false);
  };
  const query = search.trim().toLowerCase();
  const matchingCards = choosingCard
    ? cards.filter(card => [card.name, card.setId, card.id].some(value => value.toLowerCase().includes(query)))
    : [];

  const setPosition = (x: number, y: number) => {
    setDraftCover({ ...framing, x: positionPercent(x), y: positionPercent(y) });
  };
  const startDrag = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || drag.current || !crop || !imageFrame.current) return;
    const bounds = imageFrame.current.getBoundingClientRect();
    drag.current = {
      pointer: event.pointerId, startX: event.clientX, startY: event.clientY,
      x: framing.x, y: framing.y,
      travelX: bounds.width * (1 - crop.width), travelY: bounds.height * (1 - crop.height),
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const start = drag.current;
    if (!start || start.pointer !== event.pointerId) return;
    const dx = start.travelX ? (event.clientX - start.startX) / start.travelX * 100 : 0;
    const dy = start.travelY ? (event.clientY - start.startY) / start.travelY * 100 : 0;
    setPosition(start.x + dx, start.y + dy);
  };

  const readFile = async (file: File) => {
    setReading(true);
    setUploadError(false);
    try {
      const nextImage = await fileToDataUrl(file);
      setDraftImage(nextImage);
      setDraftCover(defaultFraming);
      if (nextImage !== source) setLoaded(undefined);
    } catch {
      setUploadError(true);
    } finally {
      setReading(false);
    }
  };

  return <ModalDialog title={choosingCard ? "Choose a cover card" : "Crop deck cover"} ariaId={titleId} className={styles.dialog}
    onClose={choosingCard ? closePicker : onClose}
    primary={choosingCard ? undefined : { label: "Apply crop", disabled: reading || Boolean(source && !crop), onClick: () => onApply(draftImage, draftCover) }}
    secondary={choosingCard ? { label: "Back to crop", onClick: closePicker } : { label: "Cancel", onClick: onClose }}>
    {choosingCard ? <div ref={picker} className={styles.picker} tabIndex={-1}>
      <label className={styles.search}>
        <ArchiveIcon name="search" size={17} />
        <input type="search" value={search} aria-label="Search deck cards" placeholder="Search by name or card ID"
          onChange={event => setSearch(event.currentTarget.value)} />
      </label>
      {matchingCards.length ? <ul className={styles.cardGrid}>
        {matchingCards.map(option => <li key={option.id}>
          <button type="button" className={styles.cardOption} aria-pressed={option.id === card?.id} onClick={() => selectCard(option)}>
            <img src={getCardImagePath(option, "thumb")} alt="" loading="lazy" decoding="async" width={160} height={224} draggable={false} />
            {option.id === card?.id && <span className={styles.selected}><ArchiveIcon name="check" size={14} /></span>}
            <span className={styles.cardCaption}><strong>{option.name}</strong><small>{option.setId}</small></span>
          </button>
        </li>)}
      </ul> : <p className={styles.noCards} role="status">No cards match your search.</p>}
    </div> : <div className={styles.layout}>
      <div className={styles.source}>
        <button ref={pickerButton} type="button" className={styles.pickCard} disabled={!cards.length || reading}
          onClick={() => { setSearch(""); setChoosingCard(true); }}>
          {card ? <img src={getCardImagePath(card, "thumb")} alt="" width={28} height={39} />
            : <ArchiveIcon name="cards" size={20} />}
          <span>
            {card && <strong>{card.name}</strong>}
            {card ? "Change card" : "Choose a deck card"}
          </span>
          <ArchiveIcon name="arrow" size={15} />
        </button>
        {!cards.length && <p className={styles.noDeckCards}>Add a card to the deck to use it as the cover.</p>}
        <div className={styles.actions}>
          <button type="button" disabled={reading} onClick={() => fileInput.current?.click()}>{reading ? "Reading image…" : "Upload image"}</button>
          <button type="button" disabled={reading || (!draftImage && !card && !isAdjusted)} onClick={() => {
            if (source !== fallback) setLoaded(undefined);
            setDraftImage(null);
            setDraftCover(defaultFraming);
            setUploadError(false);
          }}>Use default cover</button>
        </div>
        <input ref={fileInput} type="file" accept="image/*" hidden onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void readFile(file);
        }} />
        {uploadError && <p className={styles.error} role="alert">Could not read the file. Try another image.</p>}
      </div>
      <div className={styles.stage}>
        {source && loadedRatio !== null && <div ref={imageFrame} className={styles.image}
          style={{ "--image-ratio": loadedRatio ?? 1 } as CSSProperties}>
          <img key={source} src={source} alt={card?.name ?? "Deck cover image"} draggable={false}
            onLoad={event => {
              const { naturalWidth, naturalHeight } = event.currentTarget;
              setLoaded({ source, ratio: naturalWidth / naturalHeight });
            }}
            onError={() => setLoaded({ source, ratio: null })} />
          {crop && <button type="button" className={styles.crop} aria-label="Move crop area" aria-describedby={instructionsId}
            style={{ left: `${crop.left * 100}%`, top: `${crop.top * 100}%`, width: `${crop.width * 100}%`, height: `${crop.height * 100}%` }}
            onPointerDown={startDrag} onPointerMove={moveDrag} onLostPointerCapture={() => { drag.current = null; }}
            onKeyDown={event => {
              const dx = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
              const dy = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
              if (!dx && !dy) return;
              event.preventDefault();
              const step = event.shiftKey ? 10 : 2;
              setPosition(framing.x + (crop.width < 1 ? dx * step : 0), framing.y + (crop.height < 1 ? dy * step : 0));
            }} />}
        </div>}
        {loadedRatio === null && <p className={styles.error} role="alert">Could not load this image.</p>}
        {source && loadedRatio === undefined && <p className={styles.loading} role="status">Loading image…</p>}
      </div>
      <div className={styles.controls}>
        <div className={styles.format} role="group" aria-label="Cover orientation">
          {coverFormats.map(format => <button key={format.value} type="button" aria-pressed={orientation === format.value} disabled={reading}
            onClick={() => setDraftCover({ ...framing, orientation: format.value })}>
            <span className={styles[format.value]} aria-hidden="true" />
            {format.label}
          </button>)}
        </div>
        <label className={styles.zoom}>
          <span>Zoom</span>
          <output aria-hidden="true">{framing.zoom}%</output>
          <input type="range" min={100} max={MAX_DECK_COVER_ZOOM} value={framing.zoom} disabled={!crop || reading}
            aria-valuetext={`${framing.zoom}%`} onChange={event => setDraftCover({ ...framing, zoom: event.currentTarget.valueAsNumber })} />
        </label>
        <p id={instructionsId}>Drag the frame or use the arrow keys to position the crop.</p>
        <button type="button" disabled={!crop || reading || !isAdjusted}
          onClick={() => setDraftCover({ ...framing, ...DEFAULT_DECK_COVER })}>Reset crop</button>
      </div>
    </div>}
  </ModalDialog>;
}
