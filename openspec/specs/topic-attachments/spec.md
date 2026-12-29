# topic-attachments Specification

## Purpose
TBD - created by archiving change add-topic-attachments. Update Purpose after archive.

## Requirements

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

### Requirement: Extraction supports text and PDF; other types are rejected

Extraction SHALL decode `text/*` files directly, SHALL extract text from PDF files, SHALL extract plain text from DOCX files, and SHALL read XLSX files as rows. A file whose content type has no extractor SHALL be rejected at upload with an error, and no attachment SHALL be stored for it.

A `text/*` file SHALL be decoded by its declared or sniffed character set, not always as UTF-8. Excel's plain CSV export is Windows-1252, and decoding it as UTF-8 turns every accented character into a replacement character.

An uploaded `text/html` file SHALL be converted to Markdown before extraction. HTML passes the `text/` wildcard and decodes to tag soup, so an uploaded page would otherwise be summarized worse than the same page added as a URL.

The gate `isSupportedAttachmentType`, the extractor `extractText`, and the picker's `FILE_PICKER_ACCEPT` SHALL admit the same set of types. Widening the gate alone stores bytes and starts a workflow for a file that then fails; adding an extractor alone rejects a readable file at upload; widening the picker alone offers a file the boundary rejects.

#### Scenario: Text and markdown are decoded

- **WHEN** a `text/plain` or `text/markdown` file is ingested
- **THEN** its bytes are decoded to text and passed to context generation

#### Scenario: PDF text is extracted

- **WHEN** an `application/pdf` file is ingested
- **THEN** its text content is extracted and passed to context generation

#### Scenario: A DOCX is extracted as plain text

- **WHEN** a `.docx` file is ingested
- **THEN** its text content is extracted and passed to context generation

#### Scenario: An XLSX is read as rows

- **WHEN** an `.xlsx` file is ingested
- **THEN** its sheets are read as rows and passed to the table text

#### Scenario: A Windows-1252 CSV decodes without replacement characters

- **WHEN** a CSV exported by Excel in Windows-1252 is ingested
- **THEN** its accented characters decode correctly and no replacement characters appear in its context

#### Scenario: Uploaded HTML extracts as text, not tags

- **WHEN** a `text/html` file is ingested
- **THEN** its extracted text carries no HTML tags

#### Scenario: Unsupported type is rejected

- **WHEN** a file whose content type has no extractor is ingested
- **THEN** ingestion fails with an error and no attachment row is created

### Requirement: Upload validates input at the trust boundary

Ingesting an attachment SHALL, before storing it or running the model, reject a file larger than a bounded maximum size and reject an upload whose Topic does not exist, so a hostile, oversized, or misaddressed upload cannot consume storage or inference cost.

The boundary SHALL NOT trust the browser's reported content type alone. When the reported type is empty or is not one the gate knows, the type SHALL be resolved from the filename extension. A browser reports CSV as `application/vnd.ms-excel` on Windows with Excel installed, and reports the long OOXML types as `application/octet-stream` or the empty string, so a picker-offered file would otherwise be rejected as unsupported.

The boundary SHALL resolve one canonical content type and use it for storage, for extraction, and for the stored file's headers, so the three never disagree about one file.

#### Scenario: Oversized file is rejected before storage

- **WHEN** a file exceeding the maximum size is ingested
- **THEN** ingestion fails with an error, nothing is written to object storage, and the model is not called

#### Scenario: Upload to a nonexistent topic is rejected before storage

- **WHEN** an attachment is ingested for a topic id that does not exist
- **THEN** ingestion fails with an error before any object is stored or the model is called

#### Scenario: A misreported CSV is accepted by its extension

- **WHEN** a `.csv` file arrives reported as `application/vnd.ms-excel`
- **THEN** it is resolved to the canonical CSV type and accepted

#### Scenario: A typeless DOCX is accepted by its extension

- **WHEN** a `.docx` file arrives reported as `application/octet-stream` or with an empty type
- **THEN** it is resolved to the canonical DOCX type and accepted

### Requirement: A Topic's scan context includes its attachments' contexts

A Scan SHALL treat a Topic's effective context as the Topic's own `context` together with the `context` of each of the
Topic's **`ready`** attachments. A `pending` or `failed` attachment SHALL contribute no context, so a scan never reads a
half-built or empty context as though it were real. A Topic with no `ready` attachments SHALL use its own `context` alone.

The score prompt and the scan summary SHALL read the Topic's name and effective context up to 24,000 characters, enough
for the prompt and one attachment at full length. The relevance gate SHALL embed the first 8,000 characters of that
text. A Finding's context hash SHALL cover the 24,000-character text, so an edit past the first 8,000 characters reviews
the Topic's Findings again, and a context of 8,000 characters or fewer keeps the hash it had.

#### Scenario: Attachment context feeds the scan context

- **WHEN** a Topic has a `ready` attachment and a `pending` one and is scanned
- **THEN** the effective context contains the Topic's `context` and the `ready` attachment's `context`, and nothing from
  the `pending` one

#### Scenario: No attachments leaves context unchanged

- **WHEN** a Topic has no `ready` attachments
- **THEN** the effective context is exactly the Topic's own `context`

#### Scenario: The score prompt reads past the embedding's limit

- **WHEN** a Topic's prompt and attachments run to 20,000 characters and a Scan scores a Resource
- **THEN** the score prompt includes all 20,000 characters, and the relevance gate embeds the first 8,000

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

### Requirement: Context is generated once by the processing workflow

An attachment's context SHALL be generated after upload by the durable processing workflow, exactly once, not
synchronously in the request. The workflow SHALL persist the context to the attachment's `context` column and set
`status` = `ready`. A Scan SHALL read the stored context of `ready` attachments and SHALL NOT re-extract or re-run the
model over the raw file.

Because that one generated context is merged into every later Scan for the Topic, it SHALL be readable and editable by
the Topic's owner, and a saved edit SHALL replace the stored context that later Scans read. An edit SHALL NOT trigger
regeneration — the edit is the correction.

#### Scenario: Context is produced and stored at upload

- **WHEN** an attachment is ingested and its processing workflow finishes
- **THEN** its file's text is extracted and turned into a context once, as written or summarized, and that context is
  written to the attachment's `context` column as its `status` becomes `ready`

#### Scenario: Scans read the stored context, not the raw file

- **WHEN** a Topic with a `ready` attachment is scanned
- **THEN** the scan reads the persisted context and does not re-open, re-extract, or re-run the model over the raw file

#### Scenario: An owner's edit becomes the context later Scans read

- **WHEN** the owner edits a `ready` attachment's context and saves
- **THEN** the stored `context` is replaced by the edited text, no regeneration runs, and the Topic's next Scan builds
  its effective context from the edited text

### Requirement: A failed attachment leaves no orphan and never feeds a scan

Ingestion and processing fail in two different places, and each cleans up after itself. Ingestion SHALL record the
attachment's key as pending before uploading, with a grace period, and SHALL clear the pending row in the transaction
that inserts the attachment row. If the synchronous half fails, whether storing the bytes, inserting the row, or
starting the workflow, ingestion SHALL leave no attachment row and SHALL delete the stored object through
`deleteStoredObject`, and a delete that fails leaves the key pending for the sweep. If processing fails, whether
extraction, summarization, or the merge, the workflow SHALL set the
attachment's `status` = `failed`, record the reason in `error`, and record the object's key as pending in that same
transaction, then delete the stored object through `deleteStoredObject`, and the failure stays visible to the owner as
a `failed` row. Either way
no orphaned object remains once the sweep has run, and a `failed` attachment SHALL never contribute context to a Scan.

#### Scenario: A failure leaves no attachment

- **WHEN** storing the file, inserting the row, or starting the workflow fails during synchronous ingestion
- **THEN** no attachment row remains and the Topic's scan context is unaffected

#### Scenario: A failure after storage deletes the stored object

- **WHEN** synchronous ingestion fails after the file was written to object storage, or the processing workflow fails
- **THEN** the stored object is deleted through `deleteStoredObject`, and a delete that fails leaves the key pending for
  the sweep

#### Scenario: A processing failure marks the attachment failed and deletes the object

- **WHEN** extraction, summarization, or the merge throws in the workflow
- **THEN** the attachment's `status` becomes `failed` with the reason in `error`, its key is recorded as pending in the
  same transaction, its stored object is deleted, and no scan reads its context

#### Scenario: Scanner-flagged text fails the attachment with a visible reason

- **WHEN** an attachment's extracted text holds what the removed scanner would have flagged
- **THEN** no scanner runs, the attachment is not failed for its content, and its context is generated

#### Scenario: A failed attachment is excluded from scans

- **WHEN** a Topic has only a `failed` attachment
- **THEN** its context is not part of the Topic's effective scan context

#### Scenario: A crash between the upload and the insert

- **WHEN** the api dies after storing the bytes and before inserting the row
- **THEN** the key is pending, and the sweep deletes the object after the grace period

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

### Requirement: Processing chunks a long document and merges bounded parallel summaries

The processing workflow SHALL extract the stored file's full text, split it into at most `MAX_CHUNKS` chunks, summarize
each chunk in a parallel activity, and merge the chunk summaries into one context string bounded by
`MAX_ATTACHMENT_CONTEXT_CHARS`. It SHALL record `char_count` (the extracted text length) and `chunk_count` (the number
of chunks) on the attachment. The workflow SHALL be durable: an interrupted run resumes instead of stranding a
half-processed attachment.

Extraction is limited to `MAX_PROCESS_CHARS`, and a document longer than that is cut there. That cut SHALL be marked in
the extracted text, naming the full length, so a truncated document is summarized as a prefix instead of as the whole.
`char_count` SHALL record the full extracted length, not the length after the cut.

This requirement SHALL apply only to a document longer than `MAX_ATTACHMENT_CONTEXT_CHARS`. A shorter document is stored
as written, and a table file is written as table text. Neither is summarized, and each records a `chunk_count` of 0.

#### Scenario: A long document is chunked, summarized in parallel, and merged

- **WHEN** the workflow processes an attachment whose extracted text is longer than `MAX_ATTACHMENT_CONTEXT_CHARS`
- **THEN** the text is split into at most `MAX_CHUNKS` chunks, each is summarized in its own activity, and the summaries
  are merged into one context bounded by `MAX_ATTACHMENT_CONTEXT_CHARS`

#### Scenario: Fan-out is bounded

- **WHEN** an extracted document would split into more than `MAX_CHUNKS` chunks
- **THEN** no more than `MAX_CHUNKS` chunks are summarized

#### Scenario: A truncated document says so

- **WHEN** a document longer than `MAX_PROCESS_CHARS` is processed
- **THEN** its extracted text includes a marker naming the full length, and `char_count` records that full length

#### Scenario: Counts are recorded

- **WHEN** processing finishes
- **THEN** the attachment's `char_count` and `chunk_count` reflect the extracted length and the number of chunks

### Requirement: A pending attachment's origin url is not a live link

An attachment whose processing has not finished SHALL NOT render its origin url as a clickable link. Its processing may
still fail, and a failed attachment's url is not one the product offers. A pending attachment SHALL read as its label
with a processing marker, and become a link only once it is ready.

#### Scenario: A pending url attachment

- **WHEN** a Topic carrying a url attachment that is still processing is viewed
- **THEN** its url renders as plain text with a processing marker rather than as a link

#### Scenario: A ready url attachment

- **WHEN** the same attachment has finished processing
- **THEN** its url renders as a link to the origin page, as before

### Requirement: An extraction that yields no text fails

An attachment whose extraction produces empty or whitespace-only text SHALL be marked failed with a reason naming that the file held no readable text. It SHALL NOT be marked ready.

An empty extraction currently produces no chunks, an empty merged summary, and a `ready` attachment with an empty context, so a scanned PDF with no text layer, an image-only DOCX, and a chart-only XLSX all look processed and contribute nothing to a Scan.

#### Scenario: A scanned PDF with no text layer fails

- **WHEN** an attachment's extraction yields empty or whitespace-only text
- **THEN** the attachment's status is `failed` with a reason naming that no readable text was found, and its context is not set to empty

#### Scenario: A chart-only workbook fails

- **WHEN** an XLSX whose sheets hold no cell text is processed
- **THEN** the attachment is failed with that same reason instead of going ready

### Requirement: The chat picker offers only what the chat path accepts

The chat composers' accept list SHALL NOT be derived from the Topic picker's list. Each SHALL state the types its own
path accepts, so widening one never makes the other offer a file it rejects. The web and mobile chat pickers SHALL read
one shared chat accept list, and the web and mobile Topic pickers SHALL read one shared Topic accept list.

Every type the chat picker offers SHALL be a type the chat attachment path accepts.

#### Scenario: Widening the topic picker does not widen chat

- **WHEN** the Topic picker's accept list gains a type the chat path does not accept
- **THEN** the chat composers do not offer that type

#### Scenario: The chat picker offers nothing it will reject

- **WHEN** each type in the chat picker's accept list is posted to the chat attachment path
- **THEN** each is accepted

#### Scenario: Both clients offer the same chat types

- **WHEN** the shared chat accept list gains or loses a type
- **THEN** the web file input and the mobile document picker offer the same change

### Requirement: A short document is stored as written

The processing workflow SHALL store a document's extracted text as its context, with no model call, if the
extracted text is at most `MAX_ATTACHMENT_CONTEXT_CHARS` characters, which SHALL be 20,000. The stored text SHALL be
limited to that length. Only a document whose extracted text is longer SHALL be
chunked and summarized. The same limit SHALL bound the merged summaries of a long document, a table file's whole
table text with its headings and its omitted-rows line, and an owner's edit to any attachment's context. The worker
SHALL read it from the shared contract, so the worker never stores a context that the owner can't save after an edit.

#### Scenario: A list of names reaches the scan exactly

- **WHEN** a text file listing 40 names, well under 20,000 characters, is processed
- **THEN** its stored context is the file's text with every name in it, no model is called, and its `chunk_count` is 0

#### Scenario: A long document is still summarized

- **WHEN** a document whose extracted text is longer than 20,000 characters is processed
- **THEN** it is chunked and summarized, and its merged summaries are limited to 20,000 characters

#### Scenario: An owner can save an edit to a full-length context

- **WHEN** the owner edits a 20,000-character context and saves it
- **THEN** the edit is accepted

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

### Requirement: A url fetch failure is reported by its cause

A url attachment's fetch SHALL turn only a host rejection, a response the page's host answered with an error status,
into an `AttachmentValidationError` naming the url, which the api responds to with a 400 that tells the owner the page
could not be read. Any other failure, a missing `FIRECRAWL_API_KEY`, a network error, or a fault inside the fetch
itself, SHALL be rethrown unchanged, so the api reports a server error and the fault is logged as the app's own, never
shown to the owner as a problem with their url.

#### Scenario: A host that refuses the page is the owner's to see

- **WHEN** the page's host answers the fetch with an error status
- **THEN** ingestion fails with an `AttachmentValidationError` naming the url, nothing is stored, and the api responds
  400 saying the page could not be read

#### Scenario: An infrastructure fault is rethrown

- **WHEN** the fetch fails because `FIRECRAWL_API_KEY` is unset or the network is down
- **THEN** the original error is rethrown unchanged, nothing is stored, and the api responds with a server error instead
  of a 400 that names the owner's url

### Requirement: A zipped document that declares too large an unpacked size is rejected before it is opened

Before a Word file or a workbook is opened, in a Topic attachment and in a chat attachment alike, its zip directory
SHALL be read, and a file whose declared unpacked size is past a bound far above a real document's SHALL be rejected
without being unpacked. A Topic attachment so rejected SHALL be marked failed, and a chat attachment so rejected
SHALL reject its chat turn or its chat room post in words, as an unreadable file does.

#### Scenario: A zip with other bytes before it is read from its end

- **WHEN** a Word file whose zip has other bytes before it, which a reader of Word files still opens, declares a huge
  unpacked size
- **THEN** its directory is found from the end of the file, and the file is rejected without being unpacked

#### Scenario: A directory that does not hold every entry it declares is rejected

- **WHEN** a zip's end record declares more entries than its directory holds
- **THEN** the file is rejected as one that cannot be read, so no declared size goes unread

#### Scenario: A small file that declares a huge unpacked size is rejected

- **WHEN** a 1 MB workbook whose zip directory declares several gigabytes unpacked is attached to a Topic
- **THEN** no entry is unpacked, the attachment is marked failed, and its owner sees that Carl couldn't read the file

#### Scenario: A real document is opened

- **WHEN** a 5 MB Word file whose declared unpacked size is a real document's is attached
- **THEN** it is opened and extracted as before

#### Scenario: A chat attachment gets the same check

- **WHEN** a user attaches a Word file that declares a huge unpacked size to a chat turn
- **THEN** the chat turn is rejected in words instead of being sent without the file, and no entry is unpacked

### Requirement: A Topic attachment is extracted in a child process with a memory limit

The worker SHALL extract a Topic attachment's text in a child process with a memory limit, never in the process that
runs its other activities. A file whose extraction passes the limit SHALL end its child process alone: that
attachment SHALL be marked failed, and every Scan, recording, and render the worker is running SHALL go on.

#### Scenario: A file past the memory limit fails alone

- **GIVEN** a worker that is running a Scan and extracting another owner's attachment
- **WHEN** one attachment's extraction passes the child process's memory limit
- **THEN** that attachment is marked failed after its attempts, the Scan finishes, and the other owner's attachment
  turns ready

#### Scenario: An honest file's context is unchanged

- **WHEN** a Word file, a PDF, and a workbook within the limits are each attached
- **THEN** each one's stored context is the context the in-process extraction produced

### Requirement: An attachment upload shares the tool caller limit

A Topic attachment upload, a file or a url, SHALL share the tool caller limit the chat turns and the MCP routes use,
so a burst of uploads from one caller is rejected with a 429 before anything is stored or fetched.

#### Scenario: A burst of uploads is rejected past the limit

- **WHEN** one user sends more attachment uploads in a minute than the tool caller limit allows
- **THEN** the uploads past the limit are rejected with a 429, nothing is stored for them, and no page is fetched

### Requirement: Describe only supplied attachment evidence
Attachment notes SHALL preserve useful details without assigning made-up parts, ranges or totals to a file.

#### Scenario: The document arrives in slices
- **WHEN** a slice contains a partial entry or no explicit range
- **THEN** the notes omit the incomplete entry and any implied range
