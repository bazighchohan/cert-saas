"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useRouter } from "next/navigation";
import { Button, Input, useToast } from "@/components/ui";
import {
  computeQrFieldBoxPt,
  computeSnapToCenter,
  computeTextFieldBoxPt,
  detectTemplateFieldWarnings,
  extractLegacyColumnsFromFields,
  getTemplateLayerDisplayMeta,
  resolveTemplateFields,
  type TemplateField,
  type TemplateSampleAttendee,
  type TemplateTextField,
} from "@/lib/certificates/fields";
import {
  clampQrSizePt,
  MAX_QR_SIZE_PT,
  MIN_QR_SIZE_PT,
  ptToCm,
} from "@/lib/certificates/serial";
import type { CertificateTypeRow } from "@/lib/dashboard-data";
import {
  CURATED_FONTS,
  checkClientFontGlyphSupport,
  getFontFileForStyle,
  pdfPointToScreenPx,
  resolveCuratedFont,
  type CuratedFontId,
} from "@/lib/fonts";
import { saveNamePlacementAction } from "./template-actions";

const SAMPLE_NAME_PRESETS = [
  { label: "Standard", value: "Bazigh Ali" },
  { label: "Long Name", value: "Muhammad Abdul Rehman Chaudhry" },
  { label: "Urdu / Arabic", value: "محمد عبدالرحمٰن چوہدری" },
];

const COLOR_PRESETS = [
  { label: "Navy", hex: "#0B2A4F" },
  { label: "Charcoal", hex: "#1E293B" },
  { label: "Gold", hex: "#854D0E" },
  { label: "Royal Blue", hex: "#1D4ED8" },
  { label: "Crimson", hex: "#991B1B" },
];

type DragState =
  | { kind: "none" }
  | {
    kind: "move";
    fieldId: string;
    startMouseXPx: number;
    startMouseYPx: number;
    startXPt: number;
    startYPt: number;
  }
  | {
    kind: "resize-text-left" | "resize-text-right";
    fieldId: string;
    align: "left" | "center" | "right";
    startMouseXPx: number;
    startMaxWidthPt: number;
  }
  | {
    kind: "resize-qr";
    fieldId: string;
    startMouseXPx: number;
    startSizePt: number;
  };

function isPdfTemplate(row: CertificateTypeRow): boolean {
  if (!row.templatePath) return true;
  if (row.templateMime === "application/pdf") return true;
  if (row.templatePath.toLowerCase().endsWith(".pdf")) return true;
  return false;
}

function getFieldSampleText(
  field: TemplateTextField,
  samples: { name: string; identifier: string; serial: string },
): string {
  switch (field.kind) {
    case "name":
      return samples.name || "Sample Attendee";
    case "identifier":
      return samples.identifier || "REG-2026-0042";
    case "serial":
      return samples.serial || "CERT-7K3M-9QXA";
    case "custom":
      return field.text ?? "Custom Text";
  }
}

export default function NamePlacementEditor({
  eventId,
  certType,
  previewBustKey = 0,
  identifierLabel = "Identifier",
  sampleAttendees = [],
}: {
  eventId: string;
  certType: CertificateTypeRow;
  previewBustKey?: number;
  identifierLabel?: string;
  sampleAttendees?: TemplateSampleAttendee[];
}) {
  const router = useRouter();
  const { showToast } = useToast();

  const pageWidthPt = certType.pageWidthPt ?? 843.75;
  const pageHeightPt = certType.pageHeightPt ?? 597.75;

  const initialFields = useMemo(
    () =>
      resolveTemplateFields(
        {
          label: certType.label,
          nameX: certType.nameX,
          nameY: certType.nameY,
          maxNameWidth: certType.maxNameWidth,
          nameFont: certType.nameFont,
          nameBold: certType.nameBold,
          nameSize: certType.nameSize,
          nameColor: certType.nameColor,
          nameAlign: certType.nameAlign,
          showQr: certType.showQr,
          qrPosition: certType.qrPosition,
          qrSizePt: certType.qrSizePt,
          qrXPt: certType.qrXPt,
          qrYPt: certType.qrYPt,
          fields: certType.fields,
        },
        pageWidthPt,
        pageHeightPt,
      ),
    [certType, pageWidthPt, pageHeightPt],
  );

  const [fields, setFields] = useState<TemplateField[]>(initialFields);
  const [savedJson, setSavedJson] = useState<string>(() =>
    JSON.stringify(initialFields),
  );
  const [selectedFieldId, setSelectedFieldId] = useState<string>(
    initialFields[0]?.id ?? "field-name",
  );

  // Live sample values + optional real imported attendee selector
  const [previewAttendeeId, setPreviewAttendeeId] =
    useState<string>("placeholder");
  const [sampleName, setSampleName] = useState<string>(
    "Muhammad Abdul Rehman Chaudhry",
  );
  const [sampleIdentifier, setSampleIdentifier] =
    useState<string>("REG-2026-0042");
  const [sampleSerial, setSampleSerial] = useState<string>("CERT-7K3M-9QXA");

  function handleSelectPreviewAttendee(nextId: string) {
    setPreviewAttendeeId(nextId);
    if (nextId === "placeholder") {
      setSampleName("Muhammad Abdul Rehman Chaudhry");
      setSampleIdentifier("REG-2026-0042");
      setSampleSerial("CERT-7K3M-9QXA");
      return;
    }
    const found = sampleAttendees.find((a) => a.id === nextId);
    if (found) {
      setSampleName(found.fullName);
      setSampleIdentifier(found.identifier);
      setSampleSerial(found.serialNumber || "CERT-7K3M-9QXA");
    }
  }

  // Zoom & layout state
  const [zoomMode, setZoomMode] = useState<number | "fit">("fit");
  const [containerWidthPx, setContainerWidthPx] = useState<number>(680);
  const [mobileSheetOpen, setMobileSheetOpen] = useState<boolean>(false);
  const [rightTab, setRightTab] = useState<"properties" | "layers" | "samples">(
    "properties",
  );

  // Active snap guides while dragging
  const [snapGuides, setSnapGuides] = useState<{ x: boolean; y: boolean }>({
    x: false,
    y: false,
  });

  // Loading & font status
  const [saving, setSaving] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [bgStatus, setBgStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [bgError, setBgError] = useState<string | null>(null);
  const [fontsLoadedTick, setFontsLoadedTick] = useState(0);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<DragState>({ kind: "none" });
  const loadedFontsRef = useRef<Set<string>>(new Set());

  const isDirty = useMemo(
    () => JSON.stringify(fields) !== savedJson,
    [fields, savedJson],
  );

  const selectedField =
    fields.find((f) => f.id === selectedFieldId) ?? fields[0] ?? null;

  const samples = useMemo(
    () => ({
      name: sampleName,
      identifier: sampleIdentifier,
      serial: sampleSerial,
    }),
    [sampleName, sampleIdentifier, sampleSerial],
  );

  // Measure available canvas container width
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const w = el.clientWidth;
      if (w > 120) setContainerWidthPx(w);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scale = useMemo(() => {
    if (zoomMode === "fit") {
      return Math.max(0.25, Math.min(1.5, (containerWidthPx - 16) / pageWidthPt));
    }
    return zoomMode;
  }, [zoomMode, containerWidthPx, pageWidthPt]);

  const canvasWidthPx = Math.round(pageWidthPt * scale);
  const canvasHeightPx = Math.round(pageHeightPt * scale);

  const templateIsPdf = isPdfTemplate(certType);
  const previewUrl = `/api/dashboard/templates/${certType.id}/preview?v=${encodeURIComponent(
    `${certType.updatedAt}-${certType.pageIndex}-${previewBustKey}`,
  )}`;

  // Load curated TTF webfonts for every text field in use
  useEffect(() => {
    let cancelled = false;
    const textFields = fields.filter(
      (f): f is TemplateTextField => f.kind !== "qr",
    );

    async function loadFonts() {
      let loadedAny = false;
      for (const f of textFields) {
        const fontFile = getFontFileForStyle(f.font, f.bold);
        const family = `CertFont_${f.font}_${f.bold ? "B" : "R"}`;
        if (loadedFontsRef.current.has(family)) continue;
        try {
          const face = new FontFace(family, `url(/fonts/${fontFile})`);
          await face.load();
          if (cancelled) return;
          document.fonts.add(face);
          loadedFontsRef.current.add(family);
          loadedAny = true;
        } catch {
          // Ignore fallback
        }
      }
      if (!cancelled && loadedAny) {
        setFontsLoadedTick((t) => t + 1);
      }
    }

    void loadFonts();
    return () => {
      cancelled = true;
    };
  }, [fields]);

  // Render PDF background using pdfjs-dist
  useEffect(() => {
    if (!templateIsPdf) {
      let cancelled = false;
      void Promise.resolve().then(() => {
        if (!cancelled) setBgStatus("ready");
      });
      return () => {
        cancelled = true;
      };
    }

    let cancelled = false;
    async function renderPdfBg() {
      setBgStatus("loading");
      setBgError(null);
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        const loadingTask = pdfjs.getDocument({ url: previewUrl });
        const pdfDoc = await loadingTask.promise;
        if (cancelled) return;

        const targetPageNum = Math.min(
          Math.max(1, certType.pageIndex + 1),
          pdfDoc.numPages,
        );
        const page = await pdfDoc.getPage(targetPageNum);
        if (cancelled) return;

        const canvas = bgCanvasRef.current;
        if (!canvas) return;

        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const viewport = page.getViewport({ scale: scale * dpr });
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        canvas.style.width = `${canvasWidthPx}px`;
        canvas.style.height = `${canvasHeightPx}px`;

        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        await page.render({ canvasContext: ctx, canvas, viewport }).promise;
        if (!cancelled) setBgStatus("ready");
      } catch (err) {
        if (!cancelled) {
          setBgStatus("error");
          setBgError(
            err instanceof Error
              ? err.message
              : "Failed to render PDF preview.",
          );
        }
      }
    }

    void renderPdfBg();
    return () => {
      cancelled = true;
    };
  }, [
    templateIsPdf,
    previewUrl,
    certType.pageIndex,
    scale,
    canvasWidthPx,
    canvasHeightPx,
  ]);

  // Measure text width in PDF points for a given text field
  const measureFieldWidthPt = useCallback(
    (field: TemplateTextField, text: string, fontSizePt: number): number => {
      const def = resolveCuratedFont(field.font);
      const family = `CertFont_${def.id}_${field.bold ? "B" : "R"}`;
      const fallback =
        def.category === "script"
          ? "cursive"
          : def.category === "sans"
            ? "sans-serif"
            : "serif";

      if (typeof document === "undefined") {
        return text.length * fontSizePt * 0.52;
      }
      const c = document.createElement("canvas");
      const ctx = c.getContext("2d");
      if (!ctx) return text.length * fontSizePt * 0.52;
      ctx.font = `${fontSizePt}px "${family}", ${fallback}`;
      return ctx.measureText(text || " ").width;
    },
    [],
  );

  // Update helper for a single field
  const updateField = useCallback(
    (fieldId: string, updater: (f: TemplateField) => TemplateField) => {
      setFields((prev) =>
        prev.map((f) => (f.id === fieldId ? updater(f) : f)),
      );
    },
    [],
  );

  // Arrow-key nudging (1 pt, Shift+Arrow = 10 pt)
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (
        e.key !== "ArrowUp" &&
        e.key !== "ArrowDown" &&
        e.key !== "ArrowLeft" &&
        e.key !== "ArrowRight"
      ) {
        return;
      }
      if (!selectedField) return;
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const dx = e.key === "ArrowRight" ? step : e.key === "ArrowLeft" ? -step : 0;
      const dy = e.key === "ArrowUp" ? step : e.key === "ArrowDown" ? -step : 0;

      updateField(selectedField.id, (f) => ({
        ...f,
        xPt: Number(
          Math.max(0, Math.min(pageWidthPt, f.xPt + dx)).toFixed(2),
        ),
        yPt: Number(
          Math.max(0, Math.min(pageHeightPt, f.yPt + dy)).toFixed(2),
        ),
      }));
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedField, pageWidthPt, pageHeightPt, updateField]);

  // Warnings: overflow, QR overlap, QR too small
  const warnings = useMemo(
    () => detectTemplateFieldWarnings(fields, pageWidthPt, pageHeightPt),
    [fields, pageWidthPt, pageHeightPt],
  );

  // Urdu/Arabic glyph check for selected text field
  const selectedGlyphCheck = useMemo(() => {
    if (!selectedField || selectedField.kind === "qr") return { supported: true };
    const text = getFieldSampleText(selectedField, samples);
    return checkClientFontGlyphSupport(text, selectedField.font);
  }, [selectedField, samples]);

  // Draw interactive overlay canvas with all enabled fields + handles + center snap guides
  useEffect(() => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(canvasWidthPx * dpr);
    canvas.height = Math.round(canvasHeightPx * dpr);
    canvas.style.width = `${canvasWidthPx}px`;
    canvas.style.height = `${canvasHeightPx}px`;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, canvasWidthPx, canvasHeightPx);

    // 1. Center snap guides when active
    if (snapGuides.x) {
      const cx = (pageWidthPt / 2) * scale;
      ctx.strokeStyle = "#4F46E5";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(cx, 0);
      ctx.lineTo(cx, canvasHeightPx);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (snapGuides.y) {
      const cy = (pageHeightPt / 2) * scale;
      ctx.strokeStyle = "#4F46E5";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(0, cy);
      ctx.lineTo(canvasWidthPx, cy);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // 2. Render each enabled field
    for (const field of fields) {
      if (!field.enabled) continue;
      const isSelected = field.id === selectedField?.id;

      if (field.kind === "qr") {
        const { qrBoxPt, totalBoxPt } = computeQrFieldBoxPt(
          field,
          pageWidthPt,
          pageHeightPt,
          true,
        );
        const qrLeftPx = qrBoxPt.x * scale;
        const qrTopPx = (pageHeightPt - qrBoxPt.y - qrBoxPt.height) * scale;
        const qrSizePx = qrBoxPt.width * scale;
        const totalLeftPx = totalBoxPt.x * scale;
        const totalTopPx =
          (pageHeightPt - totalBoxPt.y - totalBoxPt.height) * scale;
        const totalW = totalBoxPt.width * scale;
        const totalH = totalBoxPt.height * scale;

        ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
        ctx.fillRect(totalLeftPx, totalTopPx, totalW, totalH);
        ctx.strokeStyle = isSelected ? "#4F46E5" : "#64748B";
        ctx.lineWidth = isSelected ? 2 : 1;
        ctx.setLineDash(isSelected ? [] : [4, 3]);
        ctx.strokeRect(totalLeftPx, totalTopPx, totalW, totalH);
        ctx.setLineDash([]);

        // Stylized QR grid preview
        ctx.fillStyle = "#0F172A";
        const cell = qrSizePx / 7;
        for (let r = 0; r < 7; r++) {
          for (let c = 0; c < 7; c++) {
            const isCorner =
              (r < 2 && c < 2) || (r < 2 && c > 4) || (r > 4 && c < 2);
            if (isCorner || (r + c) % 2 === 0) {
              ctx.fillRect(
                qrLeftPx + c * cell + 1,
                qrTopPx + r * cell + 1,
                Math.max(1, cell - 1.5),
                Math.max(1, cell - 1.5),
              );
            }
          }
        }

        // Serial beside QR
        ctx.fillStyle = "#334155";
        ctx.font = `600 ${Math.max(7, Math.round(7.5 * scale))}px monospace`;
        ctx.textBaseline = "middle";
        ctx.textAlign = "left";
        ctx.fillText(
          sampleSerial || "CERT-7K3M-9QXA",
          qrLeftPx + qrSizePx + 4 * scale,
          qrTopPx + qrSizePx / 2,
        );

        // Bottom-right resize handle for QR
        if (isSelected) {
          ctx.fillStyle = "#4F46E5";
          ctx.fillRect(qrLeftPx + qrSizePx - 5, qrTopPx + qrSizePx - 5, 10, 10);
        }
        continue;
      }

      // Text field
      const text = getFieldSampleText(field, samples);
      const { boxPt, textDrawXPt, baselineYPt, effectiveFontSizePt } =
        computeTextFieldBoxPt(field, (sz) => measureFieldWidthPt(field, text, sz));

      const boxLeftPx = boxPt.x * scale;
      const boxTopPx = (pageHeightPt - boxPt.y - boxPt.height) * scale;
      const boxWidthPx = boxPt.width * scale;
      const boxHeightPx = boxPt.height * scale;
      const baselineYPx = (pageHeightPt - baselineYPt) * scale;
      const fontSizePx = effectiveFontSizePt * scale;

      ctx.fillStyle = isSelected
        ? "rgba(79, 70, 229, 0.08)"
        : "rgba(15, 23, 42, 0.03)";
      ctx.fillRect(boxLeftPx, boxTopPx, boxWidthPx, boxHeightPx);

      ctx.strokeStyle = isSelected ? "#4F46E5" : "rgba(100, 116, 139, 0.45)";
      ctx.lineWidth = isSelected ? 1.75 : 1;
      ctx.setLineDash(isSelected ? [] : [4, 4]);
      ctx.strokeRect(boxLeftPx, boxTopPx, boxWidthPx, boxHeightPx);
      ctx.setLineDash([]);

      // Draw text on exact alphabetic baseline
      const def = resolveCuratedFont(field.font);
      const family = `CertFont_${def.id}_${field.bold ? "B" : "R"}`;
      const fallback =
        def.category === "script"
          ? "cursive"
          : def.category === "sans"
            ? "sans-serif"
            : "serif";
      ctx.font = `${fontSizePx}px "${family}", ${fallback}`;
      ctx.fillStyle = /^#[0-9A-Fa-f]{6}$/.test(field.color)
        ? field.color
        : "#0B2A4F";
      ctx.textBaseline = "alphabetic";
      ctx.textAlign = "left";
      ctx.fillText(text, textDrawXPt * scale, baselineYPx);

      if (isSelected) {
        // Baseline line
        ctx.strokeStyle = "rgba(79, 70, 229, 0.45)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(boxLeftPx, baselineYPx);
        ctx.lineTo(boxLeftPx + boxWidthPx, baselineYPx);
        ctx.stroke();

        // Left & right width resize handles
        const handleW = 8;
        const handleH = Math.min(22, Math.max(12, boxHeightPx * 0.65));
        const handleY = boxTopPx + (boxHeightPx - handleH) / 2;
        ctx.fillStyle = "#4F46E5";
        ctx.beginPath();
        ctx.roundRect(boxLeftPx - handleW / 2, handleY, handleW, handleH, 3);
        ctx.roundRect(
          boxLeftPx + boxWidthPx - handleW / 2,
          handleY,
          handleW,
          handleH,
          3,
        );
        ctx.fill();

        // Anchor dot
        const anchor = pdfPointToScreenPx(
          field.xPt,
          field.yPt,
          pageHeightPt,
          scale,
        );
        ctx.fillStyle = "#DC2626";
        ctx.beginPath();
        ctx.arc(anchor.xPx, anchor.yPx, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }, [
    fields,
    selectedField,
    samples,
    sampleSerial,
    snapGuides,
    canvasWidthPx,
    canvasHeightPx,
    pageWidthPt,
    pageHeightPt,
    scale,
    fontsLoadedTick,
    measureFieldWidthPt,
  ]);

  // Pointer hit-testing & drag handlers
  const handlePointerDown = useCallback(
    (e: ReactPointerEvent<HTMLCanvasElement>) => {
      const canvas = overlayCanvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const mouseXPx = e.clientX - rect.left;
      const mouseYPx = e.clientY - rect.top;

      // Check selected field's resize handles first
      if (selectedField && selectedField.enabled) {
        if (selectedField.kind === "qr") {
          const { qrBoxPt } = computeQrFieldBoxPt(
            selectedField,
            pageWidthPt,
            pageHeightPt,
            true,
          );
          const hx = (qrBoxPt.x + qrBoxPt.width) * scale;
          const hy = (pageHeightPt - qrBoxPt.y) * scale;
          if (Math.abs(mouseXPx - hx) <= 12 && Math.abs(mouseYPx - hy) <= 12) {
            dragRef.current = {
              kind: "resize-qr",
              fieldId: selectedField.id,
              startMouseXPx: mouseXPx,
              startSizePt: selectedField.sizePt,
            };
            canvas.setPointerCapture(e.pointerId);
            return;
          }
        } else {
          const text = getFieldSampleText(selectedField, samples);
          const { boxPt } = computeTextFieldBoxPt(selectedField, (sz) =>
            measureFieldWidthPt(selectedField, text, sz),
          );
          const leftPx = boxPt.x * scale;
          const rightPx = (boxPt.x + boxPt.width) * scale;
          const topPx = (pageHeightPt - boxPt.y - boxPt.height) * scale;
          const botPx = (pageHeightPt - boxPt.y) * scale;

          if (mouseYPx >= topPx - 6 && mouseYPx <= botPx + 6) {
            if (Math.abs(mouseXPx - leftPx) <= 10) {
              dragRef.current = {
                kind: "resize-text-left",
                fieldId: selectedField.id,
                align: selectedField.align,
                startMouseXPx: mouseXPx,
                startMaxWidthPt: selectedField.maxWidthPt,
              };
              canvas.setPointerCapture(e.pointerId);
              return;
            }
            if (Math.abs(mouseXPx - rightPx) <= 10) {
              dragRef.current = {
                kind: "resize-text-right",
                fieldId: selectedField.id,
                align: selectedField.align,
                startMouseXPx: mouseXPx,
                startMaxWidthPt: selectedField.maxWidthPt,
              };
              canvas.setPointerCapture(e.pointerId);
              return;
            }
          }
        }
      }

      // Hit-test all enabled fields (top-most / last in list first)
      for (let i = fields.length - 1; i >= 0; i--) {
        const f = fields[i];
        if (!f.enabled) continue;

        let leftPx: number;
        let rightPx: number;
        let topPx: number;
        let botPx: number;

        if (f.kind === "qr") {
          const { totalBoxPt } = computeQrFieldBoxPt(
            f,
            pageWidthPt,
            pageHeightPt,
            true,
          );
          leftPx = totalBoxPt.x * scale;
          rightPx = (totalBoxPt.x + totalBoxPt.width) * scale;
          topPx = (pageHeightPt - totalBoxPt.y - totalBoxPt.height) * scale;
          botPx = (pageHeightPt - totalBoxPt.y) * scale;
        } else {
          const text = getFieldSampleText(f, samples);
          const { boxPt } = computeTextFieldBoxPt(f, (sz) =>
            measureFieldWidthPt(f, text, sz),
          );
          leftPx = boxPt.x * scale;
          rightPx = (boxPt.x + boxPt.width) * scale;
          topPx = (pageHeightPt - boxPt.y - boxPt.height) * scale;
          botPx = (pageHeightPt - boxPt.y) * scale;
        }

        if (
          mouseXPx >= leftPx - 4 &&
          mouseXPx <= rightPx + 4 &&
          mouseYPx >= topPx - 4 &&
          mouseYPx <= botPx + 4
        ) {
          setSelectedFieldId(f.id);
          dragRef.current = {
            kind: "move",
            fieldId: f.id,
            startMouseXPx: mouseXPx,
            startMouseYPx: mouseYPx,
            startXPt: f.xPt,
            startYPt: f.yPt,
          };
          canvas.setPointerCapture(e.pointerId);
          return;
        }
      }
    },
    [fields, selectedField, samples, pageWidthPt, pageHeightPt, scale, measureFieldWidthPt],
  );

  const handlePointerMove = useCallback(
    (e: ReactPointerEvent<HTMLCanvasElement>) => {
      const drag = dragRef.current;
      if (drag.kind === "none") return;
      const canvas = overlayCanvasRef.current;
      if (!canvas) return;

      const rect = canvas.getBoundingClientRect();
      const mouseXPx = e.clientX - rect.left;
      const mouseYPx = e.clientY - rect.top;

      if (drag.kind === "move") {
        const dxPt = (mouseXPx - drag.startMouseXPx) / scale;
        const dyPt = (mouseYPx - drag.startMouseYPx) / scale;
        const rawX = Math.max(0, Math.min(pageWidthPt, drag.startXPt + dxPt));
        const rawY = Math.max(0, Math.min(pageHeightPt, drag.startYPt - dyPt));
        const snapped = computeSnapToCenter(
          rawX,
          rawY,
          pageWidthPt,
          pageHeightPt,
          6,
        );
        setSnapGuides({ x: snapped.snappedX, y: snapped.snappedY });
        updateField(drag.fieldId, (f) => ({
          ...f,
          xPt: snapped.xPt,
          yPt: snapped.yPt,
        }));
        return;
      }

      if (drag.kind === "resize-qr") {
        const dxPt = (mouseXPx - drag.startMouseXPx) / scale;
        const nextSize = clampQrSizePt(drag.startSizePt + dxPt);
        updateField(drag.fieldId, (f) =>
          f.kind === "qr" ? { ...f, sizePt: nextSize } : f,
        );
        return;
      }

      const dxPt = (mouseXPx - drag.startMouseXPx) / scale;
      const factor = drag.align === "center" ? 2 : 1;
      const deltaW =
        drag.kind === "resize-text-right" ? dxPt * factor : -dxPt * factor;
      const nextW = Number(
        Math.max(40, Math.min(pageWidthPt, drag.startMaxWidthPt + deltaW)).toFixed(
          2,
        ),
      );
      updateField(drag.fieldId, (f) =>
        f.kind !== "qr" ? { ...f, maxWidthPt: nextW } : f,
      );
    },
    [pageWidthPt, pageHeightPt, scale, updateField],
  );

  const handlePointerUp = useCallback(
    (e: ReactPointerEvent<HTMLCanvasElement>) => {
      if (dragRef.current.kind !== "none") {
        dragRef.current = { kind: "none" };
        setSnapGuides({ x: false, y: false });
        try {
          overlayCanvasRef.current?.releasePointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
      }
    },
    [],
  );

  function handleAddCustomField() {
    const idx =
      fields.filter((f) => f.kind === "custom").length + 1;
    const id = `field-custom-${Date.now()}`;
    const nextField: TemplateTextField = {
      id,
      kind: "custom",
      label: `Custom Text ${idx}`,
      enabled: true,
      xPt: Number((pageWidthPt / 2).toFixed(2)),
      yPt: Number((pageHeightPt * 0.25).toFixed(2)),
      maxWidthPt: 300,
      font: "lato",
      bold: false,
      sizePt: 14,
      color: "#334155",
      align: "center",
      text: "Issued on November 15, 2026",
    };
    setFields((prev) => [...prev, nextField]);
    setSelectedFieldId(id);
    setRightTab("properties");
  }

  function handleDeleteCustomField(fieldId: string) {
    setFields((prev) => prev.filter((f) => f.id !== fieldId));
    if (selectedFieldId === fieldId) {
      setSelectedFieldId(fields[0]?.id ?? "field-name");
    }
  }

  async function handleSave() {
    setSaving(true);
    try {
      const legacy = extractLegacyColumnsFromFields(fields);
      const res = await saveNamePlacementAction({
        eventId,
        certTypeId: certType.id,
        ...legacy,
        fields,
      });
      if (res.error) {
        showToast(res.error, "error");
        return;
      }
      setSavedJson(JSON.stringify(fields));
      showToast(`Saved template layout for "${certType.label}".`, "success");
      router.refresh();
    } catch {
      showToast("Failed to save template layout.", "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleDownloadTestPdf() {
    setDownloadingPdf(true);
    try {
      const legacy = extractLegacyColumnsFromFields(fields);
      const res = await fetch(
        `/api/dashboard/templates/${certType.id}/test-pdf`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sampleName,
            sampleIdentifier,
            sampleSerial,
            ...legacy,
            fields,
          }),
        },
      );
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        showToast(err.error || "Failed to generate test PDF.", "error");
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `test-${certType.key || "template"}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast("Downloaded test PDF with live field layout.", "success");
    } catch {
      showToast("Network error while generating test PDF.", "error");
    } finally {
      setDownloadingPdf(false);
    }
  }

  // Shared right-panel / mobile bottom-sheet content
  const panelContent = (
    <div className="space-y-4">
      {/* Sub-tabs: Properties / Layers / Samples */}
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1 text-xs font-semibold">
        {(
          [
            { id: "properties", label: "Properties" },
            { id: "layers", label: `Layers (${fields.length})` },
            { id: "samples", label: "Samples" },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setRightTab(tab.id)}
            className={`rounded-lg py-1.5 transition ${rightTab === tab.id
              ? "bg-white text-indigo-700 shadow-2xs"
              : "text-slate-600 hover:text-slate-900"
              }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* LAYERS LIST */}
      {rightTab === "layers" && (
        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-slate-700">
              Template Layers
            </p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleAddCustomField}
            >
              + Custom Text
            </Button>
          </div>
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
            {fields.map((f) => {
              const selected = f.id === selectedField?.id;
              const meta = getTemplateLayerDisplayMeta(f, identifierLabel);
              return (
                <li
                  key={f.id}
                  className={`flex items-center justify-between gap-2 px-3 py-2.5 text-xs ${selected ? "bg-indigo-50/70" : ""
                    }`}
                >
                  <div className="flex min-w-0 items-start gap-2">
                    <input
                      type="checkbox"
                      aria-label={`Enable ${meta.displayLabel}`}
                      checked={f.enabled}
                      onChange={(e) =>
                        updateField(f.id, (cur) => ({
                          ...cur,
                          enabled: e.target.checked,
                        }))
                      }
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedFieldId(f.id);
                        setRightTab("properties");
                      }}
                      className="min-w-0 text-left"
                    >
                      <span className="block truncate font-semibold text-slate-900 hover:text-indigo-600">
                        {meta.displayLabel}
                      </span>
                      <span className="block truncate text-[10px] font-medium text-slate-500">
                        {meta.sourceTag}
                      </span>
                    </button>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium uppercase text-slate-500">
                      {f.kind}
                    </span>
                    {f.kind === "custom" && (
                      <button
                        type="button"
                        onClick={() => handleDeleteCustomField(f.id)}
                        className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-red-600 hover:bg-red-50"
                      >
                        ✕
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* LIVE SAMPLE VALUES */}
      {rightTab === "samples" && (
        <div className="space-y-3">
          <div>
            <Input
              id="sample-name-input"
              label="Sample attendee name"
              value={sampleName}
              onChange={(e) => setSampleName(e.target.value)}
            />
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {SAMPLE_NAME_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setSampleName(p.value)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
          <Input
            id="sample-identifier-input"
            label="Sample identifier"
            value={sampleIdentifier}
            onChange={(e) => setSampleIdentifier(e.target.value)}
          />
          <Input
            id="sample-serial-input"
            label="Sample serial"
            value={sampleSerial}
            onChange={(e) => setSampleSerial(e.target.value)}
          />
        </div>
      )}

      {/* SELECTED FIELD PROPERTIES */}
      {rightTab === "properties" && selectedField && (
        <div className="space-y-3.5">
          <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
            <div>
              <p className="text-xs font-bold text-slate-900">
                {selectedField.label}
              </p>
              <p className="text-[11px] text-slate-500">
                Drag on canvas or use Arrow keys (Shift = 10 pt)
              </p>
            </div>
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={selectedField.enabled}
                onChange={(e) =>
                  updateField(selectedField.id, (cur) => ({
                    ...cur,
                    enabled: e.target.checked,
                  }))
                }
                className="h-4 w-4 rounded border-slate-300 text-indigo-600"
              />
              Visible
            </label>
          </div>

          {selectedField.kind === "qr" ? (
            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between text-xs">
                  <label className="font-semibold text-slate-700">
                    QR size (min 2.0 cm / {MIN_QR_SIZE_PT} pt)
                  </label>
                  <span className="font-mono font-bold text-indigo-700">
                    {selectedField.sizePt} pt ({ptToCm(selectedField.sizePt)} cm)
                  </span>
                </div>
                <input
                  type="range"
                  min={MIN_QR_SIZE_PT}
                  max={MAX_QR_SIZE_PT}
                  value={selectedField.sizePt}
                  onChange={(e) =>
                    updateField(selectedField.id, (cur) =>
                      cur.kind === "qr"
                        ? { ...cur, sizePt: clampQrSizePt(Number(e.target.value)) }
                        : cur,
                    )
                  }
                  className="mt-1 w-full accent-indigo-600"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <Input
                  label="X (pt)"
                  type="number"
                  value={selectedField.xPt}
                  onChange={(e) =>
                    updateField(selectedField.id, (cur) => ({
                      ...cur,
                      xPt: Number(e.target.value) || 0,
                    }))
                  }
                />
                <Input
                  label="Y (pt)"
                  type="number"
                  value={selectedField.yPt}
                  onChange={(e) =>
                    updateField(selectedField.id, (cur) => ({
                      ...cur,
                      yPt: Number(e.target.value) || 0,
                    }))
                  }
                />
              </div>

              <div>
                <p className="mb-1 text-[11px] font-semibold text-slate-600">
                  Quick corner snap
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { label: "Bottom-Right", x: pageWidthPt - selectedField.sizePt - 26, y: 26 },
                      { label: "Bottom-Left", x: 26, y: 26 },
                      { label: "Top-Right", x: pageWidthPt - selectedField.sizePt - 26, y: pageHeightPt - selectedField.sizePt - 26 },
                      { label: "Top-Left", x: 26, y: pageHeightPt - selectedField.sizePt - 26 },
                    ] as const
                  ).map((pos) => (
                    <button
                      key={pos.label}
                      type="button"
                      onClick={() =>
                        updateField(selectedField.id, (cur) => ({
                          ...cur,
                          xPt: Number(Math.max(0, pos.x).toFixed(2)),
                          yPt: Number(Math.max(0, pos.y).toFixed(2)),
                        }))
                      }
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      {pos.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {selectedField.kind === "custom" && (
                <Input
                  label="Custom text"
                  value={selectedField.text ?? ""}
                  onChange={(e) =>
                    updateField(selectedField.id, (cur) =>
                      cur.kind === "custom"
                        ? { ...cur, text: e.target.value }
                        : cur,
                    )
                  }
                  maxLength={200}
                />
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Font
                </label>
                <select
                  value={selectedField.font}
                  onChange={(e) =>
                    updateField(selectedField.id, (cur) =>
                      cur.kind !== "qr"
                        ? { ...cur, font: e.target.value as CuratedFontId }
                        : cur,
                    )
                  }
                  className="mt-1 block w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900"
                >
                  {CURATED_FONTS.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </div>

              {!selectedGlyphCheck.supported && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900">
                  <p>{selectedGlyphCheck.warning}</p>
                  <button
                    type="button"
                    onClick={() =>
                      updateField(selectedField.id, (cur) =>
                        cur.kind !== "qr" ? { ...cur, font: "amiri" } : cur,
                      )
                    }
                    className="mt-1.5 rounded-lg bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                  >
                    Switch to Amiri Naskh (Urdu / Arabic)
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <Input
                  label="Font size (pt)"
                  type="number"
                  min={6}
                  max={200}
                  value={selectedField.sizePt}
                  onChange={(e) =>
                    updateField(selectedField.id, (cur) =>
                      cur.kind !== "qr"
                        ? {
                          ...cur,
                          sizePt: Math.max(
                            6,
                            Math.min(200, Number(e.target.value) || 14),
                          ),
                        }
                        : cur,
                    )
                  }
                />
                <Input
                  label="Max width (pt)"
                  type="number"
                  min={40}
                  max={Math.round(pageWidthPt)}
                  value={selectedField.maxWidthPt}
                  onChange={(e) =>
                    updateField(selectedField.id, (cur) =>
                      cur.kind !== "qr"
                        ? {
                          ...cur,
                          maxWidthPt: Math.max(
                            40,
                            Math.min(
                              pageWidthPt,
                              Number(e.target.value) || 200,
                            ),
                          ),
                        }
                        : cur,
                    )
                  }
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  {(["left", "center", "right"] as const).map((al) => (
                    <button
                      key={al}
                      type="button"
                      onClick={() =>
                        updateField(selectedField.id, (cur) =>
                          cur.kind !== "qr" ? { ...cur, align: al } : cur,
                        )
                      }
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold capitalize ${selectedField.align === al
                        ? "border-indigo-600 bg-indigo-50 text-indigo-700"
                        : "border-slate-200 bg-white text-slate-600"
                        }`}
                    >
                      {al}
                    </button>
                  ))}
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={selectedField.bold}
                    onChange={(e) =>
                      updateField(selectedField.id, (cur) =>
                        cur.kind !== "qr"
                          ? { ...cur, bold: e.target.checked }
                          : cur,
                      )
                    }
                    className="h-4 w-4 rounded border-slate-300 text-indigo-600"
                  />
                  Bold
                </label>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Color
                </label>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <input
                    type="color"
                    value={selectedField.color}
                    onChange={(e) =>
                      updateField(selectedField.id, (cur) =>
                        cur.kind !== "qr"
                          ? { ...cur, color: e.target.value.toUpperCase() }
                          : cur,
                      )
                    }
                    className="h-8 w-10 cursor-pointer rounded border border-slate-300"
                  />
                  {COLOR_PRESETS.map((c) => (
                    <button
                      key={c.hex}
                      type="button"
                      title={c.label}
                      onClick={() =>
                        updateField(selectedField.id, (cur) =>
                          cur.kind !== "qr" ? { ...cur, color: c.hex } : cur,
                        )
                      }
                      className="h-6 w-6 rounded-full border border-slate-300"
                      style={{ backgroundColor: c.hex }}
                    />
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <Input
                  label="X (pt)"
                  type="number"
                  value={selectedField.xPt}
                  onChange={(e) =>
                    updateField(selectedField.id, (cur) => ({
                      ...cur,
                      xPt: Number(e.target.value) || 0,
                    }))
                  }
                />
                <Input
                  label="Y (pt)"
                  type="number"
                  value={selectedField.yPt}
                  onChange={(e) =>
                    updateField(selectedField.id, (cur) => ({
                      ...cur,
                      yPt: Number(e.target.value) || 0,
                    }))
                  }
                />
              </div>

              <button
                type="button"
                onClick={() =>
                  updateField(selectedField.id, (cur) => ({
                    ...cur,
                    xPt: Number((pageWidthPt / 2).toFixed(2)),
                  }))
                }
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                ↔ Center Horizontally
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <section className="space-y-4 pb-20 lg:pb-0">
      {/* Sticky Top Action Bar */}
      <div className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white/95 px-4 py-3 shadow-xs backdrop-blur">
        <div className="flex flex-wrap items-center gap-2.5">
          <h3 className="text-sm font-bold text-slate-900">
            {certType.label}
          </h3>
          {isDirty ? (
            <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 ring-1 ring-amber-200">
              Unsaved changes
            </span>
          ) : (
            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
              Saved
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {sampleAttendees.length > 0 && (
            <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
              <span className="text-slate-500">Preview with:</span>
              <select
                aria-label="Preview with attendee"
                value={previewAttendeeId}
                onChange={(e) => handleSelectPreviewAttendee(e.target.value)}
                className="max-w-[190px] bg-transparent font-semibold text-slate-900 focus:outline-none"
              >
                <option value="placeholder">Sample Placeholder</option>
                {sampleAttendees.map((att) => (
                  <option key={att.id} value={att.id}>
                    {att.fullName} ({att.identifier})
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="hidden items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-semibold sm:flex">
            {(["fit", 0.75, 1, 1.25] as const).map((z) => (
              <button
                key={String(z)}
                type="button"
                onClick={() => setZoomMode(z)}
                className={`rounded-lg px-2 py-1 ${zoomMode === z
                  ? "bg-white text-indigo-700 shadow-2xs"
                  : "text-slate-600"
                  }`}
              >
                {z === "fit" ? "Fit" : `${Math.round(z * 100)}%`}
              </button>
            ))}
          </div>

          <Button
            type="button"
            variant="secondary"
            size="sm"
            loading={downloadingPdf}
            onClick={handleDownloadTestPdf}
          >
            Download test
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            loading={saving}
            onClick={handleSave}
          >
            Save
          </Button>
        </div>
      </div>

      {/* Warnings Banner (overflow / QR overlap) */}
      {warnings.length > 0 && (
        <div
          role="alert"
          className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950"
        >
          <p className="font-bold">Layout warnings:</p>
          <ul className="mt-1 list-disc pl-4 space-y-0.5">
            {warnings.map((w) => (
              <li key={`${w.fieldId}-${w.code}`}>{w.message}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Main Split Layout: Always-visible Canvas Left + Properties Right */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
        {/* LEFT: Interactive Canvas */}
        <div
          ref={containerRef}
          className="lg:sticky lg:top-20 rounded-2xl border border-slate-200 bg-slate-100/90 p-3 shadow-xs overflow-auto"
        >
          <div
            className="relative mx-auto bg-white shadow-sm ring-1 ring-slate-300"
            style={{ width: canvasWidthPx, height: canvasHeightPx }}
          >
            {templateIsPdf ? (
              <canvas
                ref={bgCanvasRef}
                className="block"
                style={{ width: canvasWidthPx, height: canvasHeightPx }}
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={previewUrl}
                alt={`${certType.label} template`}
                className="block h-full w-full object-fill select-none"
                draggable={false}
              />
            )}

            <canvas
              ref={overlayCanvasRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              className="absolute inset-0 cursor-move touch-none"
            />

            {bgStatus === "loading" && (
              <div className="absolute inset-0 flex items-center justify-center bg-white/80 text-xs font-semibold text-slate-600">
                Rendering template canvas…
              </div>
            )}
            {bgStatus === "error" && (
              <div className="absolute inset-0 flex items-center justify-center bg-red-50/90 p-4 text-center text-xs text-red-700">
                {bgError || "Could not load template preview."}
              </div>
            )}
          </div>
          <p className="mt-2 text-center text-[11px] text-slate-500">
            Tap any field to select · Drag to position (snaps to center) · Drag edges to resize · Arrow keys to nudge
          </p>
        </div>

        {/* RIGHT (Desktop): Properties, Layers & Samples Panel */}
        <aside className="hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-xs lg:block">
          {panelContent}
        </aside>
      </div>

      {/* MOBILE (< lg): Bottom-Sheet Panel */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white shadow-2xl lg:hidden">
        <button
          type="button"
          onClick={() => setMobileSheetOpen((o) => !o)}
          className="flex w-full items-center justify-between px-4 py-3 text-xs font-bold text-slate-800"
        >
          <span>
            {selectedField ? `Editing: ${selectedField.label}` : "Template Controls"}
          </span>
          <span className="text-indigo-600">
            {mobileSheetOpen ? "Hide panel ▼" : "Open properties & layers ▲"}
          </span>
        </button>
        {mobileSheetOpen && (
          <div className="max-h-[60dvh] overflow-y-auto border-t border-slate-100 p-4">
            {panelContent}
          </div>
        )}
      </div>
    </section>
  );
}
