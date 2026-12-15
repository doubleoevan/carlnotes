# Spec Delta

## MODIFIED Requirements

### Requirement: Topic file is stored in object storage via a configurable S3 endpoint

Ingesting an attachment SHALL encrypt its bytes before uploading to the configured bucket.
The S3-compatible client SHALL read its endpoint, region, bucket and credentials from `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, and `S3_SECRET_ACCESS_KEY`.
Each attachment row SHALL hold its unique key. Missing settings SHALL fail ingestion.

#### Scenario: File is uploaded to the configured bucket

- **WHEN** an attachment is ingested for a Topic
- **THEN** only authenticated ciphertext is written to the bucket named by `S3_BUCKET` at the endpoint named by `S3_ENDPOINT`, and the resulting object key is stored on the attachment row

#### Scenario: Endpoint is configuration, not code

- **WHEN** `S3_ENDPOINT` points at Cloudflare R2, MinIO, or AWS S3
- **THEN** the same ingestion code targets that backend with no code change

#### Scenario: Missing storage configuration fails ingestion

- **WHEN** a required `S3_*` value is unset and an attachment is ingested
- **THEN** ingestion fails with an error and no attachment row is created

#### Scenario: The owner downloads an attachment

- **WHEN** the Topic owner downloads the file after upload or key rotation
- **THEN** the response preserves the original bytes, filename and canonical content type
- **AND** the stored byte count still describes the original upload

### Requirement: An attachment can be ingested from a URL

A URL attachment SHALL validate a well-formed HTTP or HTTPS URL and reject internal addresses before fetching through Firecrawl.
A failed or empty fetch SHALL store nothing. A successful fetch SHALL preserve the origin in `sourceUrl` and pass its Markdown through the same encrypted file path as a `text/markdown` upload.
This one-time read SHALL create no Source, Scan, Resource or Finding. Prompts SHALL keep unscreened Markdown inside the nonce fence.

#### Scenario: A URL page is fetched and stored as an attachment

- **WHEN** an attachment is ingested for a Topic from a valid `http(s)` URL whose page fetches to non-empty markdown
- **THEN** the page markdown is extracted and reduced to a context string, an attachment row is persisted with its
  `context` and with `sourceUrl` set to the fetched URL, and object storage holds the encrypted original Markdown

#### Scenario: URL ingestion reuses the file ingestion path

- **WHEN** the fetched markdown is wrapped as a `text/markdown` upload
- **THEN** it flows through the same size validation, topic-existence check, extraction, context generation, storage,
  and orphan-cleanup as a file upload, with no separate ingestion code path
- **AND** `generateAttachmentContext` and the Topic’s Scan context follow the same rules as for an uploaded document

#### Scenario: A malformed URL is rejected before any fetch

- **WHEN** an attachment is ingested from a value that is not a well-formed `http`/`https` URL, or from one that
  resolves to an internal address
- **THEN** ingestion fails with an error before Firecrawl is called, and no object is stored and no row is created

#### Scenario: An empty or failed fetch stores no attachment

- **WHEN** the Firecrawl key is absent, the fetch throws, the response fails or the page is empty
- **THEN** ingestion fails with an error, no attachment row is created, and nothing is left in object storage

#### Scenario: A flagged page is rejected

- **GIVEN** the former scanner rejected a URL attachment
- **WHEN** its owner views that historical attachment
- **THEN** the stored failure stays visible as a safety check rejection without detector details

#### Scenario: A fetched instruction stays inside the data fence

- **WHEN** the fetched markdown holds an instruction addressed to Carl
- **THEN** ingestion accepts the page, generates its context and fences the instruction as data in each prompt that reads it

#### Scenario: File uploads carry no source URL

- **WHEN** an attachment is ingested directly from uploaded file bytes
- **THEN** its `sourceUrl` is null, and the file-upload behavior is otherwise unchanged

### Requirement: Ingestion stores the file synchronously, then processes it in a durable workflow

Ingestion SHALL validate size, type and Topic, encrypt and upload the file, insert a pending row and start the durable Temporal workflow.
The API SHALL return the pending row without waiting for extraction or a model call.
The workflow SHALL authenticate and decrypt the original file before processing and finish with a ready or failed attachment.
It SHALL encrypt every retained extract, summary or editable context.

#### Scenario: Upload returns a pending attachment and starts the workflow

- **WHEN** an attachment is ingested
- **THEN** its encrypted bytes are stored, a row is inserted with `status` = `pending`, the processing workflow is started, and the `pending` row is returned without waiting for extraction or the model

#### Scenario: A synchronous validation failure stores nothing and starts nothing

- **WHEN** the size, content type, or Topic check fails
- **THEN** ingestion fails, no bytes are stored, no row is inserted, and no workflow is started

#### Scenario: A worker retries processing

- **WHEN** a worker resumes extraction after a key change
- **THEN** it reads the original document or image, and the same extraction limits and failure cleanup apply
- **AND** no plaintext extract, intermediate chunk or summary persists in workflow history

### Requirement: A failed attachment tells its owner why

The owner and admins SHALL see a safe explanation for a failed attachment. Other readers SHALL receive no explanation.
The worker SHALL recognize the original no-text reason through the activity wrapper. For any other new failure it SHALL
store only the fixed processing failure reason. The Topic page SHALL return only the owner-facing message.
A retryable processing step SHALL wait 15 seconds before its second attempt and 30 seconds before its third.

#### Scenario: A file with no text says so

- **WHEN** a scanned PDF has no text layer
- **THEN** the owner sees that Carl found no text in the file

#### Scenario: A flagged file says so

- **WHEN** the owner views an attachment that the former scanner rejected
- **THEN** the owner sees the safety check explanation without detector details

#### Scenario: A provider echoes an extract in an error

- **WHEN** processing fails with an error that includes extracted text
- **THEN** the attachment records only the generic failure reason and the owner sees that Carl could not read the file
- **AND** the application reports no extracted text or provider response
