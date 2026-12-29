# SPDX-License-Identifier: Apache-2.0
"""Local icon export check and light/dark contact sheet. Run on a Mac."""
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import icon


def exports(folder):
    icon.check_android()
    for file, text in icon.android():
        root = ET.fromstring(text)
        assert root.tag == "vector", file
    # The adaptive foreground must fit in the 66 dp safe circle on a 108 dp layer.
    mark = icon.image(1024, "dark")
    mask = Image.new("L", mark.size)
    radius = 512 * (1560 / 1000) * (66 / 108)
    ImageDraw.Draw(mask).ellipse((512-radius, 512-radius, 512+radius, 512+radius), fill=255)
    assert mark.getchannel("A").getbbox() is not None
    assert not Image.composite(Image.new("L", mark.size), mark.getchannel("A"), mask).getbbox()

    catalog = folder / "Assets.xcassets"
    icon.apple(catalog)
    app = catalog / "AppIcon.appiconset"
    items = json.loads((app / "Contents.json").read_text())["images"]
    assert len(items) == 13
    for item in items:
        side = int(item["size"].split("x")[0]) * int(item.get("scale", "1x")[0])
        with Image.open(app / item["filename"]) as frame:
            assert frame.size == (side, side)
            if item["idiom"] == "mac":
                assert frame.getpixel((0, 0))[-1] == 0
                assert frame.getpixel((side // 2, side // 2))[-1] > 215
    ios = [Image.open(app / name).copy() for name in ("iOS.png", "Dark.png", "Tinted.png")]
    assert [im.mode for im in ios] == ["RGB", "RGBA", "RGB"]
    assert ios[1].getchannel("A").getextrema() == (0, 255)
    assert ios[2].convert("L").convert("RGB").tobytes() == ios[2].tobytes()
    mac = [Image.open(app / f"Mac-{n}@{scale}x.png").copy() for n in icon.MAC for scale in (1, 2)]
    windows = folder / "LumaSync.ico"
    icon.windows(windows)
    with Image.open(windows) as ico:
        assert sorted(ico.ico.sizes()) == [(n, n) for n in icon.WINDOWS]
        frames = [ico.ico.getimage((n, n)).copy() for n in icon.WINDOWS]
    for image in frames:
        assert image.getpixel((0, 0))[-1] < 16
        assert image.convert("L").getextrema()[1] >= 205
    return ios, mac, frames


def proof(rows, path):
    canvas = Image.new("RGB", (1536, 900))
    draw = ImageDraw.Draw(canvas)
    for origin, background, ink in [(0, "#ecf1f7", "#182c44"), (450, "#101724", "#eaf2ff")]:
        draw.rectangle((0, origin, canvas.width, origin + 449), fill=background)
        for index, (title, images) in enumerate(zip(("iOS + iPadOS", "macOS", "Windows"), rows)):
            y = origin + 75 + index * 148
            draw.text((34, y - 12), title, ink, ImageFont.load_default(22))
            x = 244
            for column, frame in enumerate(images):
                image = frame.convert("RGBA")
                image.thumbnail((112, 112), Image.Resampling.LANCZOS)
                label = str(frame.width) if index == 2 else f"{icon.MAC[column // 2]} pt / {column % 2 + 1}x"
                if index == 0:
                    label = ("Default", "Dark", "Tinted")[column]
                    if label == "Dark":
                        draw.rectangle((x, y - 64, x + 111, y + 47), fill="#22252a")
                canvas.paste(image, (x, y - image.height // 2 - 8), image)
                draw.text((x + image.width // 2, y + 54), label, ink,
                          ImageFont.load_default(14), anchor="mt")
                x += (166 if index == 0 else 128) if index < 2 else max(54, image.width + 24)
    path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(path)
    print(path)


if __name__ == "__main__":
    with TemporaryDirectory() as folder:
        proof(exports(Path(folder)), ROOT / ".build/visual/icons.png")
