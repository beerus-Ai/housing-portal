# Photo carousels: requests and notices (attachments API)

Residents can attach up to 6 photos to a work request, and the committee can attach up to 6 photos to a broadcast notice.
Both apps show them as a swipeable carousel; tapping a photo opens a full-screen viewer with zoom.
Node (`app.js`) and Java (`backend/`) implement the same contract; `public/api.js` documents the client side.
Tests: `test/attachments.test.js` (Node), `AttachmentApiTest` (Java).

## Storage

Table `attachments(id, entity, entity_id, file, position, created_at)`:

- `entity` is `request` or `notice` (CHECK constraint); `entity_id` is the parent's id; `position` is the carousel order (0-based).
- `file` is the stored name in the upload folder (`UPLOAD_DIR` / `portal.upload-dir`), a random UUID plus `.jpg`, `.png` or `.webp`.
- Node creates the table in `db.js`; Java adds it with Flyway `V4__attachments.sql`.
- Backward compatibility: `requests.photo` still holds the **first** photo, so `GET /api/requests/:id/photo`, `has_photo`,
  the Flutter app and older clients keep working. A request with only `requests.photo` (from before this change)
  shows that one photo in `photos`.

## Upload rules (same for every file)

- Up to **6** photos per request or notice. 7 or more: `400 {"error": "Up to 6 photos"}`.
- JPEG, PNG or WebP only (declared type), at most 5 MB each, and the file signature (magic bytes) must match.
- If **any** file is refused, the whole upload is refused (400) and **no** file from it is kept on disk.
  The same happens when the text fields are invalid, and when the duplicate guard answers
  `200 {id, duplicate: true}` (the duplicate's photos are deleted).

## Endpoints

| Method and path | Who | Notes |
| --- | --- | --- |
| `POST /api/requests` | residents (`request.create`) | multipart: `category`, `title`, `description`, `photos` (0-6 files). The old single `photo` field still works and counts toward the 6. JSON without photos still works. |
| `GET /api/requests`, `GET /api/requests/:id` | as before | each request gains `photos: ["/api/requests/12/photos/0", ...]` (`[]` when none). `has_photo` stays. |
| `GET /api/requests/:id/photos/:n` | anyone who can see the request | same rule as the request: owner, anyone in the same flat, assigned staff, the committee. Others get 404; signed out 401. |
| `GET /api/requests/:id/photo` | as above | unchanged: the first photo. |
| `POST /api/notices` | committee | JSON `{title, body}` as before, or multipart with `title`, `body` and up to 6 `photos`. 201 `{id, telegram_sent}`. |
| `GET /api/notices` | anyone who can read notices | each notice gains `photos: ["/api/notices/7/photos/0", ...]`. |
| `GET /api/notices/:id/photos/:n` | anyone who can read notices | same checks as the list (feature switch `notices` and the `notice.read` permission). Guards, staff and IT cannot read notices, so they get 403. |
| `DELETE /api/notices/:id` | committee | also deletes the notice's attachment rows and photo files. |

Photo responses are `Cache-Control: private, max-age=3600` with the image's content type. A missing index is 404.

## Audit

The existing entries carry the count: request `created` detail `plumbing: Tap leaking (3 photos)`; notice `posted`
detail `Diwali lights (3 photos)`; notice `deleted` likewise. No count is added when there are no photos.

## Client (`public/common.js`)

- `HP.photoPicker(key, opts)` renders a multi-file picker (thumbnails with remove buttons, max 6, 5 MB each, type check
  before upload). The chosen files live in memory, not in the file input, so a live redraw keeps them;
  `HP.photoPicks(key)` returns `File[]`, `HP.clearPhotos(key)` empties it. Previews are `data:` URLs (the CSP allows
  `data:` images, not `blob:`).
- `HP.carousel(urls, { label, alt })`: horizontal scroll-snap carousel (native swipe), previous/next buttons, dots,
  arrow keys, lazy images, "Photo 2 of 4" labels.
- `HP.lightbox` (opened by tapping a carousel photo): `role="dialog"`, focus kept inside, Esc or the close button,
  page scroll locked; previous/next, zoom in/out/reset buttons, mouse wheel zoom, double-click or double-tap for 2x,
  pinch zoom (pointer events), drag to pan when zoomed, swipe between photos when not zoomed, zoom resets on each photo.
  Motion is removed under `prefers-reduced-motion`.
- `API.notices.createWithPhotos(body, files)` posts a multipart notice; `API.requests.photosUrl(id, n)` and
  `API.notices.photoUrl(id, n)` build photo URLs.

All handlers are attached from JavaScript (strict CSP, no inline handlers) using `data-pp*` and `data-cz*` attributes,
so they do not need entries in the apps' `ACT` tables.

## Where it shows

- Web: Raise a request (photo picker), request detail (carousel, folded section open by default), Broadcast form
  (picker), notice board and the committee's "On the board" list (carousel per notice), notice rows (small first-photo
  thumbnail), resident home "For you" (thumbnail on a new notice).
- Mobile (`/m/`): New request (picker), request detail (carousel), notices (carousel per notice), post a notice
  (picker), home "Notices" row (photo card with the first photo).
- Not yet: the Flutter and React apps do not use `photos` (they keep showing the first photo through `has_photo` and
  `/photo`); job update photos (`job_updates.photo`) stay single.
