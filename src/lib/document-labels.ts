/**
 * Central document-type labels and wording registry.
 * Maps each event's `document_type` (plus optional per-event overrides) to all
 * user-facing wording across the student portal, verify page, scanner,
 * dashboard, emails, and PDF metadata.
 */

export const DOCUMENT_TYPES = [
  "certificate",
  "entry_pass",
  "ticket",
  "custom",
] as const;

export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export interface DocumentLabelOverrides {
  /** Capitalized singular noun, e.g. "Badge" or "VIP Pass" */
  singular?: string;
  /** Capitalized plural noun, e.g. "Badges" or "VIP Passes" */
  plural?: string;
  /** Primary download button label, e.g. "Download your badge" */
  downloadButton?: string;
  /** Public portal page subtitle/heading suffix */
  portalSubtitle?: string;
  /** Public /verify authentic badge label */
  verifyValidBadge?: string;
}

export interface DocumentLabels {
  type: DocumentType;
  typeDisplayName: string;
  singular: string;
  singularLower: string;
  plural: string;
  pluralLower: string;
  supportsPng: boolean;
  defaultDownloadLimit: number | null;

  // Student portal (/e/[slug])
  portalTitleSuffix: string;
  portalDescription: (orgName: string) => string;
  portalNotAvailableTitle: string;
  portalNotAvailableBody: (eventTitle: string) => string;
  portalUnavailableBody: (eventTitle: string) => string;
  portalExpiredBody: (eventTitle: string) => string;
  portalLookupButton: string;
  portalLookupNotFoundError: string;
  portalDownloadButton: string;
  portalDownloadPngButton: string;
  portalDownloadSuccessPdf: string;
  portalDownloadSuccessPng: string;
  portalDownloadError: string;
  portalRevokedError: string;
  portalPreviewFallback: string;
  portalFilenamePrefix: string;

  // Public verification page (/verify/[code])
  verifyPageTitle: string;
  verifyValidBadge: string;
  verifyRevokedBadge: string;
  verifyRevokedBody: string;
  verifyNotFoundTitle: string;
  verifyNotFoundBodyPrefix: string;
  verifyTypeRowLabel: string;

  // Scanner (/dashboard/events/[eventId]/scan)
  scannerHeaderTitle: string;
  scannerTypeFieldLabel: string;
  scannerValidDetail: string;
  scannerRevokedDetail: string;
  scannerNotFoundDetail: string;

  // Dashboard (overview, tabs, settings, verifications, downloads)
  typeColumnLabel: string;
  typesCountCaption: string;
  quotaUnitLabel: string;
  topUpButtonLabel: string;
  releaseButtonLabel: string;
  releaseToggleLabel: string;
  releaseToggleHelp: (slug: string) => string;
  releasedToast: string;
  pausedToast: string;
  revocationSectionTitle: string;
  revocationSectionHelp: string;
  revokeActionLabel: string;
  restoreActionLabel: string;
  revokeModalTitle: string;
  restoreModalTitle: string;

  // Email subjects
  emailSubjectIssued: (eventTitle: string) => string;
  emailSubjectRevoked: (eventTitle: string) => string;
  emailSubjectOrgApproved: (orgName: string) => string;

  // PDF metadata
  pdfSubject: (eventTitle: string) => string;
  pdfTitle: (eventOrTypeTitle: string, recipientName: string) => string;
  pdfKeywords: (eventTitle: string, typeLabel: string) => string[];
}

export const DOCUMENT_TYPE_OPTIONS: Array<{
  value: DocumentType;
  label: string;
  description: string;
}> = [
  {
    value: "certificate",
    label: "Certificate",
    description:
      "Academic, workshop, or event certificates (default 1 download, PDF output).",
  },
  {
    value: "entry_pass",
    label: "Entry Pass",
    description:
      "Event entry passes (default unlimited downloads, 'Download your pass', PDF + PNG output).",
  },
  {
    value: "ticket",
    label: "Ticket",
    description:
      "Event admission tickets with QR gate check-in and verification.",
  },
  {
    value: "custom",
    label: "Custom Document",
    description:
      "Any custom issued document (badge, credential, voucher) with custom wording.",
  },
];

interface BaseWording {
  typeDisplayName: string;
  singular: string;
  plural: string;
  downloadButton: string;
  portalTitleSuffix: string;
  verifyValidBadge: string;
  filenamePrefix: string;
  supportsPng: boolean;
  defaultDownloadLimit: number | null;
}

const BASE_BY_TYPE: Record<DocumentType, BaseWording> = {
  certificate: {
    typeDisplayName: "Certificate",
    singular: "Certificate",
    plural: "Certificates",
    downloadButton: "Download PDF Certificate",
    portalTitleSuffix: "E-Certificate Portal",
    verifyValidBadge: "Verified Authentic Certificate",
    filenamePrefix: "certificate",
    supportsPng: false,
    defaultDownloadLimit: 1,
  },
  entry_pass: {
    typeDisplayName: "Entry Pass",
    singular: "Entry Pass",
    plural: "Entry Passes",
    downloadButton: "Download your pass",
    portalTitleSuffix: "Entry Pass Portal",
    verifyValidBadge: "Verified Valid Entry Pass",
    filenamePrefix: "entry-pass",
    supportsPng: true,
    defaultDownloadLimit: null,
  },
  ticket: {
    typeDisplayName: "Ticket",
    singular: "Ticket",
    plural: "Tickets",
    downloadButton: "Download your ticket",
    portalTitleSuffix: "Ticket Portal",
    verifyValidBadge: "Verified Valid Ticket",
    filenamePrefix: "ticket",
    supportsPng: false,
    defaultDownloadLimit: null,
  },
  custom: {
    typeDisplayName: "Custom Document",
    singular: "Document",
    plural: "Documents",
    downloadButton: "Download your document",
    portalTitleSuffix: "Document Portal",
    verifyValidBadge: "Verified Authentic Document",
    filenamePrefix: "document",
    supportsPng: false,
    defaultDownloadLimit: 1,
  },
};

export function normalizeDocumentType(raw: unknown): DocumentType {
  if (
    raw === "certificate" ||
    raw === "entry_pass" ||
    raw === "ticket" ||
    raw === "custom"
  ) {
    return raw;
  }
  return "certificate";
}

function cleanOverrideText(raw: unknown, maxLen: number): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().replace(/\s+/g, " ").slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : undefined;
}

export function sanitizeDocumentLabelOverrides(
  raw: unknown,
): DocumentLabelOverrides {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const obj = raw as Record<string, unknown>;
  const out: DocumentLabelOverrides = {};
  const singular = cleanOverrideText(obj.singular, 40);
  const plural = cleanOverrideText(obj.plural, 40);
  const downloadButton = cleanOverrideText(obj.downloadButton, 60);
  const portalSubtitle = cleanOverrideText(obj.portalSubtitle, 80);
  const verifyValidBadge = cleanOverrideText(obj.verifyValidBadge, 80);

  if (singular) out.singular = singular;
  if (plural) out.plural = plural;
  if (downloadButton) out.downloadButton = downloadButton;
  if (portalSubtitle) out.portalSubtitle = portalSubtitle;
  if (verifyValidBadge) out.verifyValidBadge = verifyValidBadge;
  return out;
}

export function defaultDownloadLimitForDocumentType(
  docType: DocumentType,
): number | null {
  return BASE_BY_TYPE[docType].defaultDownloadLimit;
}

export function supportsPngOutput(docType: DocumentType): boolean {
  return BASE_BY_TYPE[docType].supportsPng;
}

/**
 * Resolves all user-facing labels for an event's `document_type` with optional
 * owner-configured overrides.
 */
export function getDocumentLabels(
  rawType?: unknown,
  rawOverrides?: unknown,
): DocumentLabels {
  const type = normalizeDocumentType(rawType);
  const base = BASE_BY_TYPE[type];
  const overrides = sanitizeDocumentLabelOverrides(rawOverrides);

  const singular = overrides.singular ?? base.singular;
  const plural = overrides.plural ?? base.plural;
  const singularLower = singular.toLowerCase();
  const pluralLower = plural.toLowerCase();

  const downloadButton =
    overrides.downloadButton ??
    (overrides.singular ? `Download your ${singularLower}` : base.downloadButton);
  const portalTitleSuffix =
    overrides.portalSubtitle ??
    (overrides.singular ? `${singular} Portal` : base.portalTitleSuffix);
  const verifyValidBadge =
    overrides.verifyValidBadge ??
    (overrides.singular
      ? `Verified Authentic ${singular}`
      : base.verifyValidBadge);

  const filenamePrefix =
    singularLower.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") ||
    base.filenamePrefix;

  return {
    type,
    typeDisplayName: base.typeDisplayName,
    singular,
    singularLower,
    plural,
    pluralLower,
    supportsPng: base.supportsPng,
    defaultDownloadLimit: base.defaultDownloadLimit,

    // Student portal
    portalTitleSuffix,
    portalDescription: (orgName: string) =>
      `Download your official ${singularLower} from ${orgName}.`,
    portalNotAvailableTitle: `${plural} are not available yet`,
    portalNotAvailableBody: (eventTitle: string) =>
      `${plural} for ${eventTitle} have not been released yet. Please check back later.`,
    portalUnavailableBody: (eventTitle: string) =>
      `${plural} for ${eventTitle} are currently unavailable because the issuing organization's account is suspended.`,
    portalExpiredBody: (eventTitle: string) =>
      `The public ${singularLower} download period for ${eventTitle} has ended.`,
    portalLookupButton: `Find my ${singularLower}`,
    portalLookupNotFoundError: `We couldn't find a matching ${singularLower} record. Please double-check your details and try again.`,
    portalDownloadButton: downloadButton,
    portalDownloadPngButton: `Download ${singular} PNG`,
    portalDownloadSuccessPdf: `Your ${singularLower} PDF has been downloaded.`,
    portalDownloadSuccessPng: `Your ${singularLower} PNG has been downloaded.`,
    portalDownloadError: `Could not download your ${singularLower}. Please try again.`,
    portalRevokedError: `This ${singularLower} has been revoked by the organizer and cannot be downloaded.`,
    portalPreviewFallback: `Preview ready — click Download below to save your ${singularLower}.`,
    portalFilenamePrefix: filenamePrefix,

    // Verify page
    verifyPageTitle: `${singular} Verification`,
    verifyValidBadge,
    verifyRevokedBadge: "REVOKED",
    verifyRevokedBody: `This ${singularLower} has been revoked by the issuing organization and is no longer valid.`,
    verifyNotFoundTitle: `${singular} Not Found`,
    verifyNotFoundBodyPrefix: `No active verified ${singularLower} matches code`,
    verifyTypeRowLabel: `${singular} Type`,

    // Scanner
    scannerHeaderTitle: `${singular} Scanner & Check-In`,
    scannerTypeFieldLabel: `${singular} Type`,
    scannerValidDetail: `Valid ${singularLower} verified.`,
    scannerRevokedDetail: `This ${singularLower} has been revoked.`,
    scannerNotFoundDetail: `No matching ${singularLower} found.`,

    // Dashboard
    typeColumnLabel: `${singular} Type`,
    typesCountCaption: `${singular} type(s)`,
    quotaUnitLabel: pluralLower,
    topUpButtonLabel: `+ Top up ${pluralLower}`,
    releaseButtonLabel: `Release ${plural}`,
    releaseToggleLabel: `Release ${pluralLower} to attendees`,
    releaseToggleHelp: (slug: string) =>
      `When enabled, attendees visiting /e/${slug} can look up and download their ${pluralLower}. When disabled, the page displays a "Coming Soon" message.`,
    releasedToast: `${plural} released! Public downloads are now enabled.`,
    pausedToast: `${plural} set to Draft (downloads paused).`,
    revocationSectionTitle: `${singular} Revocation & Restore`,
    revocationSectionHelp: `Revoked ${pluralLower} are immediately blocked from downloading and display as REVOKED on public verification and scanner checks.`,
    revokeActionLabel: `Revoke ${singular}`,
    restoreActionLabel: `Restore ${singular}`,
    revokeModalTitle: `Revoke ${singular}`,
    restoreModalTitle: `Restore ${singular}`,

    // Email subjects
    emailSubjectIssued: (eventTitle: string) =>
      `Your ${singularLower} for ${eventTitle} is ready`,
    emailSubjectRevoked: (eventTitle: string) =>
      `Update regarding your ${singularLower} for ${eventTitle}`,
    emailSubjectOrgApproved: (orgName: string) =>
      `${orgName} is approved — start issuing ${pluralLower}`,

    // PDF metadata
    pdfSubject: (eventTitle: string) => `${eventTitle} — ${singular}`,
    pdfTitle: (eventOrTypeTitle: string, recipientName: string) =>
      [eventOrTypeTitle.trim() || singular, recipientName.trim()]
        .filter(Boolean)
        .join(" – "),
    pdfKeywords: (eventTitle: string, typeLabel: string) => [
      singular,
      typeLabel,
      eventTitle,
    ],
  };
}
