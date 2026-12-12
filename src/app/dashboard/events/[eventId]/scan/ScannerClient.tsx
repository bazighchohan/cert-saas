"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { Button, Input } from "@/components/ui";
import {
  getDocumentLabels,
  type DocumentLabelOverrides,
  type DocumentLabels,
  type DocumentType,
} from "@/lib/document-labels";
import type {
  ScanApiResponse,
  ScanBanner,
  ScanMode,
} from "@/lib/scanner";

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue?: string }>>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (options?: {
      formats?: string[];
    }) => BarcodeDetectorLike;
  }
}

const DEBOUNCE_REPEAT_MS = 3000;

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function playFeedback(banner: ScanBanner, muted: boolean) {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    if (banner === "VALID") {
      navigator.vibrate(80);
    } else if (banner === "ALREADY_SCANNED") {
      navigator.vibrate([70, 50, 70]);
    } else {
      navigator.vibrate([160, 60, 160]);
    }
  }

  if (muted || typeof window === "undefined") return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const beep = (freq: number, startOffset: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = banner === "VALID" ? "sine" : "triangle";
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.18, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration);
    };

    if (banner === "VALID") {
      beep(880, 0, 0.12);
      beep(1174, 0.1, 0.14);
    } else if (banner === "ALREADY_SCANNED") {
      beep(520, 0, 0.12);
      beep(520, 0.16, 0.12);
    } else {
      beep(220, 0, 0.25);
    }
  } catch {
    // Ignore audio context autoplay restrictions
  }
}

function bannerMeta(
  banner: ScanBanner,
  firstScannedAt: string | null,
  labels: DocumentLabels,
): {
  label: string;
  subtext: string;
  classes: string;
} {
  switch (banner) {
    case "VALID":
      return {
        label: "VALID",
        subtext: labels.scannerValidDetail,
        classes: "border-emerald-300 bg-emerald-600 text-white",
      };
    case "ALREADY_SCANNED":
      return {
        label: "ALREADY SCANNED",
        subtext: firstScannedAt
          ? `First checked in at ${formatDateTime(firstScannedAt)}`
          : "Attendance was already recorded earlier.",
        classes: "border-amber-300 bg-amber-500 text-slate-950",
      };
    case "REVOKED":
      return {
        label: "REVOKED",
        subtext: labels.scannerRevokedDetail,
        classes: "border-red-300 bg-red-600 text-white",
      };
    case "WRONG_EVENT":
      return {
        label: "WRONG EVENT",
        subtext: `This ${labels.singularLower} belongs to a different event in your organization.`,
        classes: "border-orange-300 bg-orange-600 text-white",
      };
    default:
      return {
        label: "NOT FOUND",
        subtext: labels.scannerNotFoundDetail,
        classes: "border-slate-300 bg-slate-800 text-white",
      };
  }
}

export default function ScannerClient({
  event,
  orgName,
  backHref,
  backLabel,
}: {
  event: {
    id: string;
    title: string;
    slug: string;
    identifierLabel: string;
    documentType?: DocumentType;
    documentLabels?: DocumentLabelOverrides;
  };
  orgName: string;
  backHref: string;
  backLabel: string;
}) {
  const eventId = event.id;
  const [mode, setMode] = useState<ScanMode>("check_in");
  const [muted, setMuted] = useState(false);
  const [manualCode, setManualCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<ScanApiResponse | null>(null);

  // Camera state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [cameraStatus, setCameraStatus] = useState<
    "starting" | "active" | "denied" | "unsupported" | "error"
  >("starting");
  const [cameraNote, setCameraNote] = useState<string | null>(null);

  // Repeat-scan debounce state
  const lastScannedRef = useRef<{ code: string; atMs: number }>({
    code: "",
    atMs: 0,
  });
  const inFlightRef = useRef<boolean>(false);

  const submitScan = useCallback(
    async (rawCode: string, source: "camera" | "manual") => {
      const clean = rawCode.trim();
      if (!clean || inFlightRef.current) return;

      const now = Date.now();
      if (
        source === "camera" &&
        lastScannedRef.current.code === clean &&
        now - lastScannedRef.current.atMs < DEBOUNCE_REPEAT_MS
      ) {
        return;
      }

      lastScannedRef.current = { code: clean, atMs: now };
      inFlightRef.current = true;
      setSubmitting(true);
      setApiError(null);

      try {
        const res = await fetch(`/api/dashboard/events/${eventId}/scan`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: clean, mode }),
        });

        const data = (await res.json().catch(() => ({}))) as Partial<
          ScanApiResponse & { error?: string }
        >;

        if (!res.ok || !data.banner) {
          setApiError(data.error || "Could not process scan.");
          return;
        }

        const fullResult: ScanApiResponse = {
          banner: data.banner,
          mode: data.mode ?? mode,
          firstScannedAt: data.firstScannedAt ?? null,
          card: data.card ?? null,
        };
        setLastResult(fullResult);
        playFeedback(fullResult.banner, muted);
        return true;
      } catch {
        setApiError("Network error while verifying scan.");
        return false;
      } finally {
        inFlightRef.current = false;
        setSubmitting(false);
      }
    },
    [eventId, mode, muted],
  );

  // Start rear camera and keep it open continuously
  useEffect(() => {
    let cancelled = false;
    let pollTimer: number | null = null;

    async function startCamera() {
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices?.getUserMedia
      ) {
        setCameraStatus("unsupported");
        setCameraNote(
          "Camera access is unavailable in this browser. Use the manual serial input below.",
        );
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraStatus("active");

        if (typeof window !== "undefined" && window.BarcodeDetector) {
          const detector = new window.BarcodeDetector({ formats: ["qr_code"] });
          pollTimer = window.setInterval(async () => {
            const video = videoRef.current;
            if (!video || video.readyState < 2 || inFlightRef.current) return;
            try {
              const barcodes = await detector.detect(video);
              const first = barcodes.find((b) => b.rawValue)?.rawValue;
              if (first) {
                void submitScan(first, "camera");
              }
            } catch {
              // Ignore transient frame decode errors
            }
          }, 280);
        } else {
          setCameraNote(
            "Live QR auto-detection is not supported in this browser; camera is open for visual inspection and you can enter the serial below.",
          );
        }
      } catch (err) {
        const name = err instanceof Error ? err.name : "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          setCameraStatus("denied");
          setCameraNote(
            "Camera permission was denied. Enable camera access in your browser site settings and reload, or type the serial below.",
          );
        } else {
          setCameraStatus("error");
          setCameraNote(
            "Could not open the camera on this device. Use the manual serial input below.",
          );
        }
      }
    }

    void startCamera();

    return () => {
      cancelled = true;
      if (pollTimer !== null) window.clearInterval(pollTimer);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [submitScan]);

  async function handleManualSubmit(e: FormEvent) {
    e.preventDefault();
    const ok = await submitScan(manualCode, "manual");
    if (ok) {
      setManualCode("");
    }
  }

  const docLabels = getDocumentLabels(event.documentType, event.documentLabels);
  const bannerInfo = lastResult
    ? bannerMeta(lastResult.banner, lastResult.firstScannedAt, docLabels)
    : null;

  return (
    <div className="mx-auto max-w-2xl space-y-5 px-4 py-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href={backHref}
            className="text-xs font-semibold text-indigo-600 hover:underline"
          >
            {backLabel}
          </Link>
          <h1 className="mt-1 text-lg font-bold text-slate-900 sm:text-xl">
            {event.title}
          </h1>
          <p className="text-xs text-slate-500">
            {orgName} · {docLabels.scannerHeaderTitle}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setMuted((m) => !m)}
          className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          {muted ? "🔇 Sound Off" : "🔊 Beep On"}
        </button>
      </header>

      {/* Mode Switcher */}
      <div
        role="radiogroup"
        aria-label="Scanner mode"
        className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-2xs"
      >
        <button
          type="button"
          role="radio"
          aria-checked={mode === "verify"}
          onClick={() => setMode("verify")}
          className={`rounded-xl px-3 py-2.5 text-xs font-bold transition ${
            mode === "verify"
              ? "bg-indigo-600 text-white shadow-xs"
              : "text-slate-700 hover:bg-slate-100"
          }`}
        >
          Verify (Read-Only)
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={mode === "check_in"}
          onClick={() => setMode("check_in")}
          className={`rounded-xl px-3 py-2.5 text-xs font-bold transition ${
            mode === "check_in"
              ? "bg-emerald-600 text-white shadow-xs"
              : "text-slate-700 hover:bg-slate-100"
          }`}
        >
          Check-In (Record Attendance)
        </button>
      </div>

      {/* Live Camera Viewport (stays open continuously) */}
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-950 shadow-xs">
        <div className="relative aspect-[4/3] w-full bg-slate-950">
          <video
            ref={videoRef}
            playsInline
            muted
            className={`h-full w-full object-cover ${
              cameraStatus === "active" ? "opacity-100" : "opacity-0"
            }`}
          />

          {cameraStatus === "active" && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="h-44 w-44 rounded-2xl border-2 border-emerald-400/90 shadow-[0_0_0_9999px_rgba(2,6,23,0.4)]" />
            </div>
          )}

          {cameraStatus !== "active" && (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-white">
              <p className="text-sm font-bold">
                {cameraStatus === "starting"
                  ? "Starting camera…"
                  : cameraStatus === "denied"
                    ? "Camera Permission Denied"
                    : "Camera Unavailable"}
              </p>
              {cameraNote && (
                <p className="mt-2 max-w-sm text-xs leading-relaxed text-slate-300">
                  {cameraNote}
                </p>
              )}
            </div>
          )}
        </div>
        {cameraStatus === "active" && cameraNote && (
          <p className="bg-slate-900 px-4 py-2 text-[11px] text-amber-300">
            {cameraNote}
          </p>
        )}
      </section>

      {/* Manual Serial / Code Fallback */}
      <form
        onSubmit={handleManualSubmit}
        className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs sm:flex-row sm:items-end"
      >
        <div className="flex-1">
          <Input
            label="Manual Serial or Verify Code"
            placeholder="e.g. CERT-7K3M-9QXA"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            disabled={submitting}
          />
        </div>
        <Button type="submit" loading={submitting} className="sm:mb-0.5">
          {mode === "check_in" ? "Check In" : "Verify"}
        </Button>
      </form>

      {apiError && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700"
        >
          {apiError}
        </div>
      )}

      {/* Single-Person Result Card */}
      {lastResult && bannerInfo && (
        <section
          aria-live="polite"
          className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
        >
          <div className={`px-5 py-4 ${bannerInfo.classes}`}>
            <p className="text-xl font-black tracking-wider">
              {bannerInfo.label}
            </p>
            <p className="mt-0.5 text-xs font-medium opacity-95">
              {bannerInfo.subtext}
            </p>
          </div>

          {lastResult.card ? (
            <dl className="grid grid-cols-2 gap-4 p-5 text-xs">
              <div>
                <dt className="font-semibold text-slate-500">Full Name</dt>
                <dd className="mt-0.5 text-sm font-bold text-slate-900">
                  {lastResult.card.name}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-slate-500">
                  {event.identifierLabel}
                </dt>
                <dd className="mt-0.5 font-mono text-sm font-bold text-slate-900">
                  {lastResult.card.identifier}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-slate-500">
                  {docLabels.scannerTypeFieldLabel}
                </dt>
                <dd className="mt-0.5 font-semibold text-slate-900">
                  {lastResult.card.certificateType}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-slate-500">Serial</dt>
                <dd className="mt-0.5 font-mono font-bold text-indigo-700">
                  {lastResult.card.serialNumber ?? lastResult.card.verifyCode}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-slate-500">Registered</dt>
                <dd className="mt-0.5 font-bold text-emerald-700">
                  {lastResult.card.registered ? "Yes" : "No"}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-slate-500">Downloaded</dt>
                <dd className="mt-0.5 font-semibold text-slate-900">
                  {lastResult.card.downloaded
                    ? `Yes (${formatDateTime(lastResult.card.downloadedAt)})`
                    : "No"}
                </dd>
              </div>
            </dl>
          ) : (
            <div className="p-5 text-xs text-slate-600">
              Registered: <strong>No</strong> · Downloaded: <strong>No</strong>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
