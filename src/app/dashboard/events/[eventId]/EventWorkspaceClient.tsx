"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Button,
  Input,
  Modal,
  useToast,
} from "@/components/ui";
import {
  deleteEventAction,
  deleteEventDataAction,
  updateEventOverviewAction,
  updateEventSettingsAction,
} from "@/app/dashboard/events/actions";
import type { TemplateSampleAttendee } from "@/lib/certificates/fields";
import type { EventDetail } from "@/lib/dashboard-data";
import {
  defaultDownloadLimitForDocumentType,
  DOCUMENT_TYPE_OPTIONS,
  getDocumentLabels,
  type DocumentType,
} from "@/lib/document-labels";
import { validateEventSlug } from "@/lib/event-validation";
import { formatExpiryCountdown } from "@/lib/pricing";
import AttendeesTabClient from "./AttendeesTabClient";
import BulkDownloadModal from "./BulkDownloadModal";
import DownloadsTabClient from "./DownloadsTabClient";
import EventScannersCard, {
  type EventScannerMember,
} from "./EventScannersCard";
import TemplateTabClient from "./TemplateTabClient";
import VerificationsTabClient from "./VerificationsTabClient";

export type { EventScannerMember };

export type EventTab =
  | "overview"
  | "template"
  | "attendees"
  | "downloads"
  | "verifications"
  | "settings";

const TABS: Array<{ id: EventTab; label: string; icon: string }> = [
  { id: "overview", label: "Overview", icon: "📋" },
  { id: "template", label: "Template", icon: "🎨" },
  { id: "attendees", label: "Attendees", icon: "👥" },
  { id: "downloads", label: "Downloads", icon: "📥" },
  { id: "verifications", label: "Verifications", icon: "🛡️" },
  { id: "settings", label: "Settings", icon: "⚙️" },
];

const IDENTIFIER_PRESETS = [
  "Registration number",
  "Roll No",
  "Student ID",
  "CNIC",
  "Member ID",
  "Email",
  "Employee ID",
];

export default function EventWorkspaceClient({
  event,
  initialTab = "overview",
  orgSlug,
  canManageStaff = false,
  canBulkDownload = false,
  eventScanners = [],
  sampleAttendees = [],
}: {
  event: EventDetail;
  initialTab?: EventTab;
  orgSlug?: string;
  canManageStaff?: boolean;
  canBulkDownload?: boolean;
  eventScanners?: EventScannerMember[];
  sampleAttendees?: TemplateSampleAttendee[];
}) {
  const router = useRouter();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<EventTab>(initialTab);
  const [bulkModalOpen, setBulkModalOpen] = useState(false);

  // Overview form state
  const [title, setTitle] = useState(event.title);
  const [subtitle, setSubtitle] = useState(event.subtitle || "");
  const [slug, setSlug] = useState(event.slug);
  const [eventDate, setEventDate] = useState(event.eventDate || "");
  const [contactEmail, setContactEmail] = useState(event.contactEmail || "");
  const [contactPhone, setContactPhone] = useState(event.contactPhone || "");
  const [savingOverview, setSavingOverview] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);

  // Settings tab state
  const [released, setReleased] = useState(event.released);
  const [identifierLabel, setIdentifierLabel] = useState(event.identifierLabel);
  const [uppercaseIdentifiers, setUppercaseIdentifiers] = useState(
    event.uppercaseIdentifiers,
  );
  const [requireNameMatch, setRequireNameMatch] = useState(
    event.requireNameMatch,
  );
  const [downloadLimit, setDownloadLimit] = useState<number | null>(
    event.downloadLimit === 1 || event.downloadLimit === 3
      ? event.downloadLimit
      : null,
  );
  const [showQr, setShowQr] = useState<boolean>(event.showQr);
  const [qrPosition, setQrPosition] = useState<
    "bottom-right" | "bottom-left" | "top-right" | "top-left" | "custom"
  >(event.qrPosition);
  const [documentType, setDocumentType] = useState<DocumentType>(
    event.documentType,
  );
  const [labelSingular, setLabelSingular] = useState(
    event.documentLabels.singular ?? "",
  );
  const [labelPlural, setLabelPlural] = useState(
    event.documentLabels.plural ?? "",
  );
  const [labelDownloadButton, setLabelDownloadButton] = useState(
    event.documentLabels.downloadButton ?? "",
  );
  const [labelVerifyBadge, setLabelVerifyBadge] = useState(
    event.documentLabels.verifyValidBadge ?? "",
  );
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  const docLabels = getDocumentLabels(documentType, {
    singular: labelSingular,
    plural: labelPlural,
    downloadButton: labelDownloadButton,
    verifyValidBadge: labelVerifyBadge,
  });

  // Delete confirmation modal state
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [confirmSlug, setConfirmSlug] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Purge event data confirmation modal state
  const [purgeModalOpen, setPurgeModalOpen] = useState(false);
  const [confirmPurgeSlug, setConfirmPurgeSlug] = useState("");
  const [purging, setPurging] = useState(false);
  const [purgeError, setPurgeError] = useState<string | null>(null);

  async function handleConfirmPurgeData(e: FormEvent) {
    e.preventDefault();
    setPurgeError(null);
    setPurging(true);
    try {
      const res = await deleteEventDataAction({
        eventId: event.id,
        confirmSlug: confirmPurgeSlug,
      });
      if (res.error) {
        setPurgeError(res.error);
        return;
      }
      setReleased(false);
      setPurgeModalOpen(false);
      setConfirmPurgeSlug("");
      showToast(
        "Deleted all attendees, template files, and download logs for this event.",
        "success",
      );
      router.refresh();
    } catch {
      setPurgeError("Failed to delete event data.");
    } finally {
      setPurging(false);
    }
  }

  const liveSlugCheck = validateEventSlug(slug);

  async function handleSaveOverview(e: FormEvent) {
    e.preventDefault();
    setOverviewError(null);

    if (!liveSlugCheck.valid) {
      setOverviewError(liveSlugCheck.error || "Invalid slug.");
      return;
    }

    setSavingOverview(true);
    try {
      const res = await updateEventOverviewAction({
        eventId: event.id,
        title,
        subtitle,
        slug: liveSlugCheck.slug,
        eventDate,
        contactEmail,
        contactPhone,
      });

      if (res.error) {
        setOverviewError(res.error);
        showToast(res.error, "error");
        return;
      }

      if (res.slug) setSlug(res.slug);
      showToast("Event details saved.", "success");
      router.refresh();
    } catch {
      const msg = "Failed to save event details.";
      setOverviewError(msg);
      showToast(msg, "error");
    } finally {
      setSavingOverview(false);
    }
  }

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    setSettingsError(null);

    const trimmedLabel = identifierLabel.trim();
    if (!trimmedLabel) {
      setSettingsError("Identifier label is required.");
      return;
    }

    setSavingSettings(true);
    try {
      const res = await updateEventSettingsAction({
        eventId: event.id,
        released,
        identifierLabel: trimmedLabel,
        uppercaseIdentifiers,
        requireNameMatch,
        downloadLimit,
        showQr,
        qrPosition,
        documentType,
        documentLabels: {
          singular: labelSingular,
          plural: labelPlural,
          downloadButton: labelDownloadButton,
          verifyValidBadge: labelVerifyBadge,
        },
      });

      if (res.error) {
        setSettingsError(res.error);
        showToast(res.error, "error");
        return;
      }

      showToast("Event settings updated.", "success");
      router.refresh();
    } catch {
      const msg = "Failed to save event settings.";
      setSettingsError(msg);
      showToast(msg, "error");
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleQuickReleaseToggle(nextReleased: boolean) {
    setReleased(nextReleased);
    setSavingSettings(true);
    try {
      const res = await updateEventSettingsAction({
        eventId: event.id,
        released: nextReleased,
        identifierLabel: identifierLabel.trim() || event.identifierLabel,
        uppercaseIdentifiers,
        requireNameMatch,
        downloadLimit,
        showQr,
        qrPosition,
      });

      if (res.error) {
        setReleased(!nextReleased);
        showToast(res.error, "error");
        return;
      }

      showToast(
        nextReleased ? docLabels.releasedToast : docLabels.pausedToast,
        "success",
      );
      router.refresh();
    } catch {
      setReleased(!nextReleased);
      showToast("Failed to update release status.", "error");
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleConfirmDelete(e: FormEvent) {
    e.preventDefault();
    setDeleteError(null);

    if (confirmSlug.trim().toLowerCase() !== event.slug) {
      setDeleteError(`Please type "${event.slug}" exactly to confirm.`);
      return;
    }

    setDeleting(true);
    try {
      const res = await deleteEventAction({
        eventId: event.id,
        confirmSlug,
      });

      if (res.error) {
        setDeleteError(res.error);
        showToast(res.error, "error");
        return;
      }

      showToast(`Deleted event "${event.title}".`, "success");
      setDeleteModalOpen(false);
      router.push("/dashboard");
      router.refresh();
    } catch {
      const msg = "Failed to delete event.";
      setDeleteError(msg);
      showToast(msg, "error");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Top breadcrumb + Event header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            href="/dashboard"
            className="text-xs font-semibold text-indigo-600 hover:text-indigo-500"
          >
            ← Back to Events
          </Link>
          <div className="mt-1 flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
              {event.title}
            </h1>
            <span
              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                released
                  ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                  : "bg-amber-50 text-amber-700 ring-1 ring-amber-200"
              }`}
            >
              {released ? "Released" : "Draft"}
            </span>
          </div>
          {event.subtitle && (
            <p className="mt-0.5 text-sm text-slate-600">{event.subtitle}</p>
          )}
          <p className="mt-1 text-xs text-slate-500">
            Public portal:{" "}
            <Link
              href={`/e/${event.slug}`}
              target="_blank"
              className="rounded bg-slate-100 px-1.5 py-0.5 font-mono font-semibold text-indigo-600 hover:bg-indigo-50 hover:underline"
            >
              /e/{event.slug} ↗
            </Link>
            {event.eventDate ? ` · Event date: ${event.eventDate}` : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600">
            <strong className="text-slate-900">
              {event.certificatesIssuedCount} / {event.maxCertificates}{" "}
              {docLabels.quotaUnitLabel}
            </strong>
            {event.purchaseExpiresAt && (
              <span className="text-slate-500">
                {" "}
                · {formatExpiryCountdown(event.purchaseExpiresAt).label}
              </span>
            )}
          </span>
          <Link
            href={`/dashboard/billing?topupEventId=${event.id}`}
            className="rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
          >
            {docLabels.topUpButtonLabel}
          </Link>
          {canBulkDownload && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setBulkModalOpen(true)}
            >
              📦 Bulk Download {docLabels.plural}
            </Button>
          )}
          <Button
            variant={released ? "secondary" : "primary"}
            size="sm"
            loading={savingSettings}
            onClick={() => handleQuickReleaseToggle(!released)}
          >
            {released ? "Pause Downloads" : docLabels.releaseButtonLabel}
          </Button>
        </div>
      </div>

      {/* Tab bar */}
      <div className="border-b border-slate-200">
        <nav className="-mb-px flex space-x-2 overflow-x-auto" aria-label="Event sections">
          {TABS.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 border-b-2 px-4 py-3 text-xs font-semibold whitespace-nowrap transition sm:text-sm ${
                  active
                    ? "border-indigo-600 text-indigo-600"
                    : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800"
                }`}
              >
                <span aria-hidden="true">{tab.icon}</span>
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* 1. OVERVIEW TAB */}
      {activeTab === "overview" && (
        <div className="space-y-6">
          {/* Quick stats */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Attendees
              </p>
              <p className="mt-2 text-2xl font-bold text-slate-900">
                {event.attendeeCount}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Lookup by {event.identifierLabel}
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Downloaded
              </p>
              <p className="mt-2 text-2xl font-bold text-slate-900">
                {event.certificatesDownloadedCount} /{" "}
                {event.certificatesIssuedCount}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {docLabels.plural} claimed
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Templates
              </p>
              <p className="mt-2 text-2xl font-bold text-slate-900">
                {event.certificateTypesCount}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {docLabels.typesCountCaption}
              </p>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Download Limit
              </p>
              <p className="mt-2 text-2xl font-bold text-slate-900">
                {event.downloadLimit === null
                  ? "Unlimited"
                  : `${event.downloadLimit}×`}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {requireNameMatch
                  ? "Identifier + Name required"
                  : "Identifier lookup only"}
              </p>
            </div>
          </div>

          {canManageStaff && orgSlug && (
            <EventScannersCard
              eventId={event.id}
              eventTitle={event.title}
              orgSlug={orgSlug}
              scanners={eventScanners}
            />
          )}

          {/* Edit event details form */}
          <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
            <div className="mb-6">
              <h2 className="text-base font-bold text-slate-900">
                Event Details
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Shown on the public certificate download page (/e/{event.slug}).
              </p>
            </div>

            <form
              onSubmit={handleSaveOverview}
              className="max-w-2xl space-y-4"
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Input
                  id="overview-title"
                  label="Event title *"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                  minLength={2}
                  maxLength={200}
                  disabled={savingOverview}
                />
                <Input
                  id="overview-subtitle"
                  label="Subtitle"
                  value={subtitle}
                  onChange={(e) => setSubtitle(e.target.value)}
                  maxLength={300}
                  disabled={savingOverview}
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Input
                  id="overview-slug"
                  label="Public URL slug *"
                  value={slug}
                  onChange={(e) =>
                    setSlug(e.target.value.toLowerCase().replace(/\s+/g, "-"))
                  }
                  required
                  minLength={2}
                  maxLength={80}
                  disabled={savingOverview}
                  error={!liveSlugCheck.valid ? liveSlugCheck.error : null}
                  hint={`Public link: /e/${slug || "event-slug"}`}
                />
                <Input
                  id="overview-date"
                  type="date"
                  label="Event date"
                  value={eventDate}
                  onChange={(e) => setEventDate(e.target.value)}
                  disabled={savingOverview}
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Input
                  id="overview-email"
                  type="email"
                  label="Organizer contact email"
                  placeholder="events@org.edu"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  disabled={savingOverview}
                />
                <Input
                  id="overview-phone"
                  type="tel"
                  label="Organizer contact phone"
                  placeholder="+92 300 0000000"
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  maxLength={40}
                  disabled={savingOverview}
                />
              </div>

              {overviewError && (
                <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
                  {overviewError}
                </p>
              )}

              <div className="pt-2">
                <Button
                  type="submit"
                  loading={savingOverview}
                  disabled={!liveSlugCheck.valid}
                >
                  Save Event Details
                </Button>
              </div>
            </form>
          </section>
        </div>
      )}

      {/* 2. TEMPLATE TAB */}
      {activeTab === "template" && (
        <TemplateTabClient
          eventId={event.id}
          initialTypes={event.certificateTypes}
          maxTypesPerEvent={event.maxCertificateTypesPerEvent}
          planName={event.packageLabel}
          identifierLabel={event.identifierLabel}
          sampleAttendees={sampleAttendees}
        />
      )}

      {/* 3. ATTENDEES TAB */}
      {activeTab === "attendees" && (
        <AttendeesTabClient
          eventId={event.id}
          identifierLabel={event.identifierLabel}
          uppercaseIdentifiers={uppercaseIdentifiers}
          certificateTypes={event.certificateTypes}
          initialPlanName={event.packageLabel}
          initialMaxCertificates={event.maxCertificates}
        />
      )}

      {/* 4. DOWNLOADS TAB */}
      {activeTab === "downloads" && (
        <DownloadsTabClient
          eventId={event.id}
          identifierLabel={event.identifierLabel}
          certificateTypes={event.certificateTypes}
        />
      )}

      {/* 5. VERIFICATIONS TAB */}
      {activeTab === "verifications" && (
        <VerificationsTabClient
          eventId={event.id}
          identifierLabel={event.identifierLabel}
          documentType={documentType}
          documentLabels={{
            singular: labelSingular,
            plural: labelPlural,
            downloadButton: labelDownloadButton,
            verifyValidBadge: labelVerifyBadge,
          }}
        />
      )}

      {/* 6. SETTINGS TAB */}
      {activeTab === "settings" && (
        <div className="space-y-8">
          <form onSubmit={handleSaveSettings} className="space-y-6">
            {/* Release toggle & Verification settings */}
            <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
              <h2 className="text-base font-bold text-slate-900">
                Portal & Verification Settings
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Control how attendees look up and download their certificates on{" "}
                <code className="font-mono text-slate-700">
                  /e/{event.slug}
                </code>
                .
              </p>

              <div className="mt-6 max-w-2xl space-y-6">
                {/* Released Toggle */}
                <div className="flex items-start justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                  <div>
                    <label
                      htmlFor="setting-released"
                      className="text-sm font-bold text-slate-900"
                    >
                      {docLabels.releaseToggleLabel}
                    </label>
                    <p className="mt-0.5 text-xs text-slate-600">
                      {docLabels.releaseToggleHelp(event.slug)}
                    </p>
                  </div>
                  <input
                    id="setting-released"
                    type="checkbox"
                    checked={released}
                    onChange={(e) => setReleased(e.target.checked)}
                    disabled={savingSettings}
                    className="mt-1 h-5 w-5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                  />
                </div>

                {/* Attendee Lookup & Verification Card */}
                <div className="space-y-5 rounded-2xl border border-slate-200 bg-slate-50/70 p-5">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Attendee Lookup &amp; Verification
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Configure what attendees enter on{" "}
                      <code className="font-mono text-slate-700">
                        /e/{event.slug}
                      </code>{" "}
                      to locate and verify their {docLabels.singularLower}.
                    </p>
                  </div>

                  {/* Identifier Field Label */}
                  <div>
                    <Input
                      id="setting-identifier-label"
                      label="Identifier field label *"
                      value={identifierLabel}
                      onChange={(e) => setIdentifierLabel(e.target.value)}
                      required
                      minLength={1}
                      maxLength={60}
                      disabled={savingSettings}
                      hint="The field label shown on the public download form (e.g., Registration number, Roll No, Student ID, CNIC)."
                    />
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      <span className="text-[11px] text-slate-500">Presets:</span>
                      {IDENTIFIER_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setIdentifierLabel(preset)}
                          className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                            identifierLabel === preset
                              ? "border-indigo-300 bg-indigo-50 text-indigo-700"
                              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                          }`}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Lookup Requirement: 2-option radio/card selector */}
                  <fieldset disabled={savingSettings} className="space-y-2.5">
                    <legend className="text-xs font-bold uppercase tracking-wide text-slate-700">
                      Lookup requirement
                    </legend>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label
                        htmlFor="setting-lookup-id-only"
                        className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition ${
                          !requireNameMatch
                            ? "border-indigo-600 bg-white ring-2 ring-indigo-500/20"
                            : "border-slate-200 bg-white/80 hover:border-slate-300"
                        }`}
                      >
                        <input
                          id="setting-lookup-id-only"
                          name="requireNameMatch"
                          type="radio"
                          checked={!requireNameMatch}
                          onChange={() => setRequireNameMatch(false)}
                          className="mt-0.5 h-4 w-4 border-slate-300 text-indigo-600 focus:ring-indigo-500"
                        />
                        <div className="min-w-0">
                          <span className="block text-sm font-bold text-slate-900">
                            Identifier only
                          </span>
                          <span className="mt-1 block text-xs leading-relaxed text-slate-600">
                            Attendee only enters their{" "}
                            <strong>{identifierLabel || "identifier"}</strong> to find
                            and download their {docLabels.singularLower}.
                          </span>
                        </div>
                      </label>

                      <label
                        htmlFor="setting-lookup-id-and-name"
                        className={`flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition ${
                          requireNameMatch
                            ? "border-indigo-600 bg-white ring-2 ring-indigo-500/20"
                            : "border-slate-200 bg-white/80 hover:border-slate-300"
                        }`}
                      >
                        <input
                          id="setting-lookup-id-and-name"
                          name="requireNameMatch"
                          type="radio"
                          checked={requireNameMatch}
                          onChange={() => setRequireNameMatch(true)}
                          className="mt-0.5 h-4 w-4 border-slate-300 text-indigo-600 focus:ring-indigo-500"
                        />
                        <div className="min-w-0">
                          <span className="block text-sm font-bold text-slate-900">
                            Identifier + Full Name
                          </span>
                          <span className="mt-1 block text-xs leading-relaxed text-slate-600">
                            Attendee must enter BOTH their{" "}
                            <strong>{identifierLabel || "identifier"}</strong> and
                            their Full Name (case-insensitive match) to verify
                            identity before downloading.
                          </span>
                        </div>
                      </label>
                    </div>
                  </fieldset>

                  {/* Auto-uppercase identifiers */}
                  <label className="flex cursor-pointer items-center gap-2.5 border-t border-slate-200/80 pt-3.5 text-xs text-slate-700">
                    <input
                      id="setting-uppercase-identifiers"
                      type="checkbox"
                      checked={uppercaseIdentifiers}
                      onChange={(e) => setUppercaseIdentifiers(e.target.checked)}
                      disabled={savingSettings}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>
                      <strong>Auto-uppercase identifiers</strong> (recommended for roll
                      numbers &amp; IDs; uncheck if case matters)
                    </span>
                  </label>
                </div>

                {/* Document Type & Per-Event Label Overrides */}
                <div className="space-y-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                  <div>
                    <label
                      htmlFor="setting-document-type"
                      className="text-sm font-bold text-slate-900"
                    >
                      Document type &amp; wording
                    </label>
                    <p className="mt-0.5 text-xs text-slate-600">
                      Controls all user-facing wording across the attendee portal, verification page, scanner, and PDF metadata. Entry passes default to unlimited downloads and offer PNG + PDF output.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {DOCUMENT_TYPE_OPTIONS.map((opt) => {
                      const active = documentType === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          disabled={savingSettings}
                          onClick={() => {
                            setDocumentType(opt.value);
                            if (opt.value === "entry_pass") {
                              setDownloadLimit(
                                defaultDownloadLimitForDocumentType("entry_pass"),
                              );
                            }
                          }}
                          className={`rounded-xl border px-3 py-2 text-left text-xs font-semibold transition ${
                            active
                              ? "border-indigo-600 bg-indigo-50 text-indigo-800 ring-2 ring-indigo-500/20"
                              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
                    <Input
                      id="setting-label-singular"
                      label="Custom singular label (optional)"
                      placeholder={docLabels.singular}
                      value={labelSingular}
                      onChange={(e) => setLabelSingular(e.target.value)}
                      maxLength={40}
                      disabled={savingSettings}
                    />
                    <Input
                      id="setting-label-plural"
                      label="Custom plural label (optional)"
                      placeholder={docLabels.plural}
                      value={labelPlural}
                      onChange={(e) => setLabelPlural(e.target.value)}
                      maxLength={40}
                      disabled={savingSettings}
                    />
                    <Input
                      id="setting-label-download-btn"
                      label="Custom download button text (optional)"
                      placeholder={docLabels.portalDownloadButton}
                      value={labelDownloadButton}
                      onChange={(e) => setLabelDownloadButton(e.target.value)}
                      maxLength={60}
                      disabled={savingSettings}
                    />
                    <Input
                      id="setting-label-verify-badge"
                      label="Custom /verify badge text (optional)"
                      placeholder={docLabels.verifyValidBadge}
                      value={labelVerifyBadge}
                      onChange={(e) => setLabelVerifyBadge(e.target.value)}
                      maxLength={80}
                      disabled={savingSettings}
                    />
                  </div>
                </div>

                {/* Download limit selector (1, 3, unlimited) */}
                <div>
                  <label className="mb-1.5 block text-sm font-medium text-slate-700">
                    Download limit per {docLabels.singularLower}
                  </label>
                  <div className="grid grid-cols-3 gap-3">
                    {(
                      [
                        { value: 1, label: "1 download", sub: "Strict single download" },
                        { value: 3, label: "3 downloads", sub: "Allows re-download" },
                        { value: null, label: "Unlimited", sub: "No per-attendee cap" },
                      ] as const
                    ).map((opt) => {
                      const selected = downloadLimit === opt.value;
                      return (
                        <button
                          key={String(opt.value)}
                          type="button"
                          onClick={() => setDownloadLimit(opt.value)}
                          disabled={savingSettings}
                          className={`rounded-xl border p-3 text-left transition ${
                            selected
                              ? "border-indigo-600 bg-indigo-50/70 ring-2 ring-indigo-500/20"
                              : "border-slate-200 bg-white hover:bg-slate-50"
                          }`}
                        >
                          <p className="text-xs font-bold text-slate-900 sm:text-sm">
                            {opt.label}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {opt.sub}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* QR Code & Verification Stamp Settings */}
                <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <label
                        htmlFor="setting-show-qr"
                        className="text-sm font-bold text-slate-900"
                      >
                        Stamp verification QR code on certificates
                      </label>
                      <p className="mt-0.5 text-xs text-slate-600">
                        Stamps a crisp vector QR code and short verification code linking to{" "}
                        <code className="font-mono">/verify/&#123;code&#125;</code> onto each generated PDF.
                      </p>
                    </div>
                    <input
                      id="setting-show-qr"
                      type="checkbox"
                      checked={showQr}
                      onChange={(e) => setShowQr(e.target.checked)}
                      disabled={savingSettings}
                      className="mt-1 h-5 w-5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                  </div>

                  {showQr && (
                    <div className="pt-2">
                      <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                        QR code corner position
                      </label>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {(
                          [
                            { id: "bottom-right", label: "Bottom Right" },
                            { id: "bottom-left", label: "Bottom Left" },
                            { id: "top-right", label: "Top Right" },
                            { id: "top-left", label: "Top Left" },
                          ] as const
                        ).map((pos) => (
                          <button
                            key={pos.id}
                            type="button"
                            onClick={() => setQrPosition(pos.id)}
                            disabled={savingSettings}
                            className={`rounded-lg border px-2.5 py-2 text-xs font-semibold transition ${
                              qrPosition === pos.id
                                ? "border-indigo-600 bg-indigo-50 text-indigo-700"
                                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            {pos.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                {settingsError && (
                  <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
                    {settingsError}
                  </p>
                )}

                <div className="pt-2">
                  <Button type="submit" loading={savingSettings}>
                    Save Event Settings
                  </Button>
                </div>
              </div>
            </section>
          </form>

          {/* Danger Zone: Delete Event Data / Delete Event with typed confirmation */}
          <section className="space-y-5 rounded-2xl border border-red-200 bg-white p-6 shadow-xs sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-red-100 pb-5">
              <div>
                <h2 className="text-base font-bold text-red-700">
                  Delete This Event&apos;s Data
                </h2>
                <p className="mt-1 max-w-xl text-xs text-slate-600">
                  Removes all <strong>{event.attendeeCount}</strong> attendee(s),
                  issued certificates, uploaded template files, and download
                  logs for <strong>{event.title}</strong> while keeping the
                  event shell and URL slug intact.
                </p>
              </div>
              <Button
                variant="danger"
                onClick={() => {
                  setConfirmPurgeSlug("");
                  setPurgeError(null);
                  setPurgeModalOpen(true);
                }}
              >
                Delete this event&apos;s data
              </Button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-red-700">
                  Delete Entire Event
                </h2>
                <p className="mt-1 max-w-xl text-xs text-slate-600">
                  Permanently deletes <strong>{event.title}</strong>, including
                  its URL slug, all attendees, issued certificates, uploaded
                  template files, and download logs. This action cannot be
                  undone.
                </p>
              </div>
              <Button
                variant="danger"
                onClick={() => {
                  setConfirmSlug("");
                  setDeleteError(null);
                  setDeleteModalOpen(true);
                }}
              >
                Delete Event
              </Button>
            </div>
          </section>
        </div>
      )}

      {/* Typed confirmation modal: Delete this event's data */}
      <Modal
        open={purgeModalOpen}
        onClose={() => !purging && setPurgeModalOpen(false)}
        title="Delete this event's data?"
        description="Removes all attendees, issued certificates, template files, and download logs."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleConfirmPurgeData} className="space-y-4">
          <p className="text-xs leading-relaxed text-slate-600">
            To permanently erase all attendees, files, and logs for{" "}
            <strong className="text-slate-900">{event.title}</strong>, type the
            event slug{" "}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono font-bold text-slate-900">
              {event.slug}
            </code>{" "}
            below:
          </p>

          <Input
            id="confirm-purge-slug"
            placeholder={event.slug}
            value={confirmPurgeSlug}
            onChange={(e) => setConfirmPurgeSlug(e.target.value)}
            autoFocus
            required
            disabled={purging}
            error={purgeError}
          />

          <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 pt-3">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setPurgeModalOpen(false)}
              disabled={purging}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="danger"
              size="sm"
              loading={purging}
              disabled={confirmPurgeSlug.trim().toLowerCase() !== event.slug}
            >
              Delete Event Data
            </Button>
          </div>
        </form>
      </Modal>

      {/* Typed confirmation delete modal */}
      <Modal
        open={deleteModalOpen}
        onClose={() => !deleting && setDeleteModalOpen(false)}
        title="Delete event permanently?"
        description="This will remove the event, all attendees, template files, and download logs."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleConfirmDelete} className="space-y-4">
          <p className="text-xs leading-relaxed text-slate-600">
            To confirm deletion of{" "}
            <strong className="text-slate-900">{event.title}</strong>, please type the event slug{" "}
            <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono font-bold text-slate-900">
              {event.slug}
            </code>{" "}
            below:
          </p>

          <Input
            id="confirm-delete-slug"
            placeholder={event.slug}
            value={confirmSlug}
            onChange={(e) => setConfirmSlug(e.target.value)}
            autoFocus
            required
            disabled={deleting}
            error={deleteError}
          />

          <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 pt-3">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setDeleteModalOpen(false)}
              disabled={deleting}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="danger"
              size="sm"
              loading={deleting}
              disabled={confirmSlug.trim().toLowerCase() !== event.slug}
            >
              Permanently Delete Event
            </Button>
          </div>
        </form>
      </Modal>

      {/* Bulk Download ZIP Modal (gated by certificates.bulk_download) */}
      {canBulkDownload && (
        <BulkDownloadModal
          open={bulkModalOpen}
          onClose={() => setBulkModalOpen(false)}
          eventId={event.id}
          identifierLabel={event.identifierLabel}
          certificateTypes={event.certificateTypes}
          docLabels={docLabels}
        />
      )}
    </div>
  );
}
