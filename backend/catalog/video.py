import re

from django.http import FileResponse, HttpResponse, StreamingHttpResponse


def byte_range(header, size):
    """Return an inclusive range for a single MP4 seek request."""
    match = re.fullmatch(r"bytes=([0-9]{0,20})-([0-9]{0,20})", header.strip(), re.I)
    if not match:
        return None
    first, last = match.groups()
    if first:
        start = int(first)
        end = min(int(last), size - 1) if last else size - 1
    else:
        start = max(0, size - int(last or 0))
        end = size - 1
    return (start, end) if start <= end else None


class VideoRange:
    """Bound reads even when the server supports sending entire files."""

    def __init__(self, path, start, length):
        self.file = path.open("rb")
        self.start = start
        self.length = length

    def __iter__(self):
        self.file.seek(self.start)
        remaining = self.length
        while remaining:
            chunk = self.file.read(min(remaining, 64 * 1024))
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk

    def close(self):
        self.file.close()


def video_response(request, path):
    size = path.stat().st_size
    headers = {
        "Accept-Ranges": "bytes",
        "Content-Disposition": 'inline; filename="video.mp4"',
        "Content-Length": str(size),
    }
    if request.method == "HEAD":
        return HttpResponse(content_type="video/mp4", headers=headers)

    header = request.headers.get("Range")
    if header is None or "If-Range" in request.headers:
        return FileResponse(path.open("rb"), content_type="video/mp4", headers=headers)

    bounds = byte_range(header, size)
    if bounds is None:
        return HttpResponse(status=416, headers={"Accept-Ranges": "bytes", "Content-Range": f"bytes */{size}"})

    start, end = bounds
    length = end - start + 1
    headers["Content-Range"] = f"bytes {start}-{end}/{size}"
    headers["Content-Length"] = str(length)
    return StreamingHttpResponse(
        VideoRange(path, start, length), status=206, content_type="video/mp4", headers=headers
    )
