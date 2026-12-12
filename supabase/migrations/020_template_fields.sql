-- Prompt B: Multi-field template editor
-- Stores draggable template fields (name, identifier, serial, qr, custom text)
-- as a JSONB list per certificate type, migrating existing name & QR settings.

ALTER TABLE public.certificate_types
  ADD COLUMN IF NOT EXISTS fields jsonb;

-- Backfill existing certificate_types rows from legacy name_* and qr_* columns.
UPDATE public.certificate_types
SET fields = jsonb_build_array(
  jsonb_build_object(
    'id', 'field-name',
    'kind', 'name',
    'label', 'Attendee Name',
    'enabled', true,
    'xPt', COALESCE(
      CASE WHEN name_x <= 1 THEN round((COALESCE(page_width_pt, 843.75) * name_x)::numeric, 2) ELSE name_x END,
      421.88
    ),
    'yPt', COALESCE(
      CASE WHEN name_y <= 1 THEN round((COALESCE(page_height_pt, 597.75) * (1 - name_y))::numeric, 2) ELSE name_y END,
      265
    ),
    'maxWidthPt', COALESCE(
      CASE WHEN max_name_width <= 1 THEN round((COALESCE(page_width_pt, 843.75) * max_name_width)::numeric, 2) ELSE max_name_width END,
      464
    ),
    'font', COALESCE(name_font, 'times'),
    'bold', COALESCE(name_bold, true),
    'sizePt', COALESCE(name_size, 34),
    'color', COALESCE(name_color, '#0B2A4F'),
    'align', COALESCE(name_align, 'center')
  ),
  jsonb_build_object(
    'id', 'field-identifier',
    'kind', 'identifier',
    'label', 'Identifier',
    'enabled', false,
    'xPt', round((COALESCE(page_width_pt, 843.75) * 0.5)::numeric, 2),
    'yPt', round((COALESCE(page_height_pt, 597.75) * 0.34)::numeric, 2),
    'maxWidthPt', 260,
    'font', 'lato',
    'bold', false,
    'sizePt', 14,
    'color', '#334155',
    'align', 'center'
  ),
  jsonb_build_object(
    'id', 'field-serial',
    'kind', 'serial',
    'label', 'Serial Number',
    'enabled', false,
    'xPt', 110,
    'yPt', 42,
    'maxWidthPt', 180,
    'font', 'lato',
    'bold', true,
    'sizePt', 10,
    'color', '#475569',
    'align', 'left'
  ),
  jsonb_build_object(
    'id', 'field-qr',
    'kind', 'qr',
    'label', 'Verification QR',
    'enabled', COALESCE(show_qr, true),
    'xPt', CASE
      WHEN qr_position = 'custom' AND qr_x IS NOT NULL THEN qr_x
      WHEN qr_position IN ('bottom-left', 'top-left') THEN 26
      ELSE GREATEST(26, COALESCE(page_width_pt, 843.75) - GREATEST(57, COALESCE(qr_size, 64)) - 26)
    END,
    'yPt', CASE
      WHEN qr_position = 'custom' AND qr_y IS NOT NULL THEN qr_y
      WHEN qr_position IN ('top-left', 'top-right') THEN GREATEST(26, COALESCE(page_height_pt, 597.75) - GREATEST(57, COALESCE(qr_size, 64)) - 26)
      ELSE 26
    END,
    'sizePt', GREATEST(57, LEAST(180, COALESCE(qr_size, 64)))
  )
)
WHERE fields IS NULL;

COMMENT ON COLUMN public.certificate_types.fields IS
  'Ordered list of draggable template fields (name, identifier, serial, qr, custom) in PDF points (bottom-left origin).';
