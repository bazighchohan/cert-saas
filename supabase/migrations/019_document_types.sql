-- Prompt A: Document types and per-event wording overrides
-- Adds document_type ('certificate' | 'entry_pass' | 'ticket' | 'custom')
-- and document_labels (jsonb overrides editable by the owner in Event Settings).

ALTER TABLE public.events
  ADD COLUMN IF NOT EXISTS document_type text NOT NULL DEFAULT 'certificate'
    CHECK (document_type IN ('certificate', 'entry_pass', 'ticket', 'custom')),
  ADD COLUMN IF NOT EXISTS document_labels jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.events.document_type IS
  'Controls default user-facing wording and behavior (certificate, entry_pass, ticket, custom).';

COMMENT ON COLUMN public.events.document_labels IS
  'Optional per-event overrides for user-facing document wording (singular, plural, downloadButton, portalHeading, verifyValidBadge).';
