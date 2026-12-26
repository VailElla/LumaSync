"""Generate LumaSync's two-beam launcher artwork without image dependencies."""
import json
import math
from pathlib import Path
import struct
import zlib


def chunk(tag, data):
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))


def image(size, platform):
    """Apple applies the iOS mask. The two desktops need their own transparent margin."""
    inset = {"ios": 0, "mac": .10, "windows": .035}[platform]
    pixels = 108 / (size * (1 - 2 * inset))
    masked = platform != "ios"
    rows = []
    for y in range(size):
        row = bytearray([0])
        v = (y + .5 - size / 2) * pixels + 54
        for x in range(size):
            u = (x + .5 - size / 2) * pixels + 54
            if masked:
                corner = math.hypot(max(0, abs(u - 54) - 30), max(0, abs(v - 54) - 30))
                alpha = min(1, max(0, .5 + (24 - corner) / pixels))
            # Same slanted beams as the Android drawable. Smooth the edge over one pixel.
            distance = min(
                max(abs(u + (v - 27) * 15 / 54 - 52.5) - 8.5, abs(v - 54) - 27),
                max(abs(u + (v - 48) * 9 / 33 - 72.5) - 8.5, abs(v - 64.5) - 16.5),
            )
            ink = min(1, max(0, .5 - distance / pixels))
            t = min(1, max(0, (u + v) / 216))
            for start, end, dark in ((216, 151, 23), (255, 232, 29), (150, 167, 32)):
                row.append(round((start + t * (end - start)) * (1 - ink) + dark * ink))
            if masked:
                row.append(round(255 * alpha))
        rows.append(row)
    header = struct.pack(">2I5B", size, size, 8, 6 if masked else 2, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(b"".join(rows))) + chunk(b"IEND", b""))


def apple(catalog):
    iconset = catalog / "AppIcon.appiconset"
    iconset.mkdir(exist_ok=True, parents=True)
    info = {"info": {"author": "xcode", "version": 1}}
    images = [{"idiom": "universal", "platform": "ios", "size": "1024x1024", "filename": "iOS.png"}]
    (iconset / "iOS.png").write_bytes(image(1024, "ios"))
    for point in (16, 32, 128, 256, 512):
        for scale in (1, 2):
            name = f"Mac-{point}@{scale}x.png"
            (iconset / name).write_bytes(image(point * scale, "mac"))
            images.append({"idiom": "mac", "size": f"{point}x{point}",
                           "scale": f"{scale}x", "filename": name})
    (catalog / "Contents.json").write_text(json.dumps(info), encoding="utf-8")
    (iconset / "Contents.json").write_text(json.dumps(dict(info, images=images)), encoding="utf-8")


def windows(path):
    sizes = (16, 24, 32, 48, 64, 128, 256)
    directory = bytearray(struct.pack("<HHH", 0, 1, len(sizes)))
    data = bytearray()
    for size in sizes:
        png = image(size, "windows")
        offset = 6 + 16 * len(sizes) + len(data)
        directory.extend(struct.pack("<BBBBHHII", size % 256, size % 256, 0, 0, 1, 32, len(png), offset))
        data.extend(png)
    path.write_bytes(directory + data)


if __name__ == "__main__":
    apple(Path(__file__).resolve().parents[1] / "App/apple/Generated/Assets.xcassets")
