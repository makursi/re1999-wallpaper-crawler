# Bounded downloads

## The question

The owner's Run asks the Gallery list what exists, downloads what is missing,
and reads the Run report to know whether the copy is good. Three of the
download's promises were not kept. A response that trickles — a small chunk
inside every idle window — never trips the HTTP client's per-chunk idle timers
and can hold a batch, and the Run, open before its report. Only a 403 is
retried, so a reset connection, a 503, a download that never finished or a
response that is not an image fails the file for the whole Run, and the report
cannot tell "try again" from "do not bother". A 200 is committed under a
Wallpaper's name without being looked at, so an error page or a truncated JPEG
becomes permanent through the content-hash skip. A fourth problem follows from
the last two: failures are grouped by HTTP status, so every failure with no
status — a network error, a timeout, a body that is not an image — is invisible
in the grouped view the runbook reads. Spec #176 asks these as one question and
splits the work across tickets #178–#181; this note is the decision tree for the
whole spec.

## Settled

- **Every download has a deadline derived from its own size** (#179). The budget
  is a pure function of the declared length:
  `clamp(declaredLength / MIN_RATE, FLOOR, CEILING)`, with `MIN_RATE` 25 KB/s,
  `FLOOR` 60 s and `CEILING` 10 min; a response that declares no length (a
  chunked response) gets a flat 5 min cap. A 2 MB Wallpaper therefore gets about
  80 s and an 8 MB one about 5.5 min. The numbers are constants with a reason,
  not configuration, and `src/core/download/download-budget.ts` owns them. One
  attempt has one budget. Two phases share one abort controller: the header
  phase, which has no length yet, is bounded by the 60 s floor; once the response
  arrives the body timer is re-armed to what remains of
  `downloadBudgetMs(declaredLength)` counted from the attempt's start, so the
  header wait is spent from the same budget rather than added to it. The body
  phase is the one a slow drip cannot survive. An abort is the failure and is
  classified `timeout`, not `network`.
- **Four transient classes get one more attempt, and only those** (#180): a 403
  (whose branch escalates to the full browser headers), any 5xx (the whole class,
  not four named statuses), a rejected request (class `network`) and a timeout.
  At most two attempts per download. No other 4xx including 404 and 410, a body
  that is not an image and a failed write are not retried — the next Run is their
  retry. There is no delay between attempts:
  the retry's value is "this time the connection held", not "the server
  recovered after a wait", and a Run of a thousand files cannot afford to
  sleep. `retried` keeps its meaning — a second attempt was made — and a 403 on
  the second attempt is not retried again. One retry rule with a per-class
  header policy: the 403 branch escalates as part of it, not as a second
  mechanism. A failed outcome after the retry carries `retried: true` whatever
  its class.
- **A download is committed only if it is an image** (#181). The head names the
  format: JPEG `FF D8 FF`, PNG `89 50 4E 47`, GIF `47 49 46 38`, and WebP
  `52 49 46 46` with `WEBP` at offset 8 — the formats the Wallpaper-file
  extension list already accepts. The tail confirms the bytes are not cut
  short, with tolerance so a valid image carrying trailing bytes is not refused
  for ever: JPEG's end-of-image marker within the last 512 bytes; PNG's `IEND`
  chunk within the last 64; GIF's `0x3B` trailer within the last 64; WebP's RIFF
  length field equal to the actual length minus eight. A refusal is a failed
  download with class `not-an-image`; the atomic write is never called, so the
  Mirror keeps what it held and the next Run tries again. The extension is not
  compared with the format: the file name is the Wallpaper's identity, and a
  `.jpg` that holds a PNG is odd, not broken. The check runs at write time, on
  bytes already in memory: `src/core/download/image-check.ts` holds the head
  table and the tail rules, and `downloadFile` runs it between reading the body
  and calling the injected write, so a refusal throws before the atomic write.
  Run over the real Mirror, the implemented check refused none of the 1095
  image files. No image library and no second runtime enter the program: a
  four-byte table and byte searches need none, and on the measured Mirror a full
  Pillow decode of all 1095 files (2.34 GB) took 2.31 s while a head-and-tail
  pass in Node took 133 ms and also catches truncation, which the head alone
  cannot.
- **A failure says what kind it was** (#178). A failed download outcome carries
  a class from the five-value union: `http` (it had a status), `network` (the
  request rejected), `timeout` (the deadline aborted it), `not-an-image` (the
  bytes failed the check) and `write` (the commit failed after the bytes were in
  hand, other than the image check's refusal). The union declares all five; #178
  produced `http` and `network`, #179 added `timeout`, #181 added `not-an-image`,
  and the review of spec #176 split the failed write out of `network` as `write`.
  The report's failure entries carry the class; the Run-log reader accepts a log
  written before the class existed by making it optional, and still produces a
  verdict for that log. The grouped failure view
  groups by status when a failure has one and by class when it does not, so a
  rejected request is countable: an entry is `{ status, count }` for an
  HTTP-status failure and `{ class, count }` for a class-only failure, and the
  reader tolerates an old log whose groups are `{ status, count }` only. Everything
  else in the report keeps its meaning: no new defect class, no new top-level
  report key, and `emptyFiles`, `persistentFailures`, `statusHistogram` and the
  Mirror gap are unchanged — with one consequence worth naming: an empty body is
  now refused as `not-an-image` before the write, so `emptyFiles` can no longer
  come from a current Run and only an old log carries it. The per-file warn line
  carries the class beside the status and the reason.
- **The retry's name changes** (#180). The glossary's `403 retry` is now
  `Transient retry`: one more attempt after a transient failure, with 403 the
  case that escalates the headers. The runbook reads the rescued-retry and
  persistent-failure numbers under the new name and the wider classes.
- **What is deliberately not a knob.** There is no configuration key for the
  deadline, the rate, the retry count or the retry budget. A knob moves the
  decision into every user's environment file and out of the Run's config
  snapshot, and these numbers describe the program's own policy rather than the
  owner's setup.
- **The worst case is stated.** A pathological CDN can cost two budgets per
  file, because of the retry: each attempt spends at most one budget, and its
  header wait is counted against that budget rather than added to it. Both
  attempts timing out therefore costs at most two budgets — up to 20 minutes at
  the ten-minute ceiling, and two one-minute floors when the header itself
  stalls. With four downloads in flight that is a slow Run, not a lost one — and
  the report now says `timeout` when it happens.
- **Records and no ADR.** This note and the `HISTORY.md` entry carry the
  decision; the glossary's `Download outcome` states the class (#178) and
  `Transient retry` replaced `403 retry` (#180). The change is narrow and cheap
  to reverse, which is the case the repository's ADR bar exempts.

## Open

- **The presence rule.** A Wallpaper still counts as present when its file is
  non-empty; this spec does not make presence mean "a decodable image". A file
  a previous version wrote and cut short is still trusted. What would settle it
  is an owner decision that reading every existing file on each Run is worth
  the cost; the fallback is the current non-empty-file rule (#172).
- **Checking files already on disk.** The write-time head-and-tail check closes
  the hole for new downloads only. Reading the head of every existing file when
  the Mirror is compared is the deeper, open half of this question and belongs
  with presence. What would settle it is the cost and benefit of a per-file
  read on the first real need; the fallback is today's check-on-write only.
- **The false-reject risk.** The tail rule's tolerance windows could refuse a
  valid image, and a refused download is tried again on every later Run. The
  class and the runbook's instruction — fetch the URL by hand, look at it, and
  decide whether the check or the file is wrong — are the mitigation. What
  would settle it is the first real `not-an-image` failure checked by hand; the
  fallback is to keep the windows and treat an unexplained refusal as evidence
  rather than widen them on a guess.

## Rejected

- **A flat cap for every download** — the review's first suggestion. A 2 MB
  Wallpaper on a link below 7 KB/s would be refused for ever by a flat
  five-minute cap; that is a slow link, not a broken one. The budget has to be
  derived from the response's own size so a legitimate slow download completes
  while a stalled one fails.
- **A header budget followed by a full body budget.** That let one attempt spend
  up to 15 minutes — five for the header plus ten for the body — so the stated
  "two budgets per download" understated what the code could spend. One attempt
  has one budget: the header uses the 60 s floor and the body timer receives the
  remainder counted from the attempt's start, which makes the two-budget worst
  case true.
- **A head-only image check.** The head is what the review asked for and it is
  not enough: a truncated JPEG's first four bytes are perfectly valid, so the
  file would be committed, skipped for ever and counted as present — the one
  hole the atomic write left open. The tail rule closes it at the cost of a
  byte search over a buffer already in memory.
- **A Python/Pillow decode inside the program.** Pillow, numpy, OpenCV and PyAV
  are installed on the machine, and a full decode of the Mirror is fast, but the
  program's prerequisite is Node and pnpm, the check runs on bytes already in
  memory, and the measured difference is 2.31 s against 133 ms for the same
  answer on this corpus. Python is useful for auditing the Mirror; it is not
  useful inside the program.
- **Any image library, or a second runtime.** A four-byte table and byte
  searches need no dependency and no second runtime; a library would add a
  prerequisite for a check that reads a buffer it already has.
- **A configuration key for the deadline, the rate, the retry count or the
  retry budget.** It moves the decision into every user's environment file and
  out of the Run's config snapshot; the numbers describe the program's own
  policy rather than the owner's setup.
- **A delay (backoff) between attempts, or a retry budget larger than one.** The
  retry's value is "this time the connection held", not "the server recovered
  after a wait"; a Run of a thousand files cannot afford to sleep. At most two
  attempts per download.
- **Retrying a permanent failure** — any other 4xx including 404 and 410, a body
  that is not an image, or a failed write. These fail the download once; the
  next Run is their retry.
- **Streaming the body.** The payload remains one buffer; the deadline is
  enforced with an abort, not with a progress loop.
- **Comparing the file extension with the format.** The file name is the
  Wallpaper's identity; a `.jpg` that holds a PNG is odd, not broken, and a
  name-based rejection would be a false refusal waiting to happen.
- **A new defect class or a new top-level report key for the failure class.**
  The failure entries already seat the data; adding a defect class or a report
  block would change the shape every reader and the history depend on. The
  grouped view gains a class-shaped group without a new report key.
- **Making the class required in the reader.** That would make every log written
  before #178 unreadable — the history must keep producing verdicts. The class
  is optional in the schema and the old status-only groups still parse.
- **A second retry mechanism beside the 403 one, keeping the old `403 retry`
  name.** #180 widens the retry to four transient classes; a 403-only name and
  a separate mechanism would describe a narrower rule than the code has. One
  rule with a per-class header policy, and the glossary follows the wider name.
- **Bounding the Gallery list request in this spec.** It stays as it is; this
  question is the download's deadline, retry, image check and failure report.
- **Folding the other two review items in** — the run service's three untested
  paths and the refusal of a second Run on one data directory. They are their
  own spec, not branches of this question.
