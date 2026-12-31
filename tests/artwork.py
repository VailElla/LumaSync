# SPDX-License-Identifier: Apache-2.0
"""Local icon export check and light/dark contact sheet. Run on a Mac."""
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import icon


def exports(folder):
    icon.check_android()
    _, mono = icon.layers("tinted")
    mask = ET.parse(icon.WEB / "lumasync-mask.svg").getroot()
    assert len(mask) == 1 and mask[0].get("id") == "symbol"
    assert [p.get("d") for p in mask[0][0]] == [p.get("d") for p in mono["optical-ring"]]
    for attr in ("cx", "cy", "r"):
        assert mask[0][1].get(attr) == mono["luminous-core"].get(attr)
    for file, text in icon.android():
        root = ET.fromstring(text)
        assert root.tag == ("shape" if file.stem == "mark_background" else "vector"), file
    # The adaptive foreground must fit in the 66 dp safe circle on a 108 dp layer.
    for resource_dir, name in (("drawable", "mark"), ("drawable-night", "mark"), ("drawable", "mark_mono")):
        vector = ET.parse(icon.RES / resource_dir / f"{name}.xml").getroot()
        ns = "{http://schemas.android.com/apk/res/android}"
        viewport = float(vector.get(ns + "viewportWidth"))
        offset = float(vector[0].get(ns + "translateX"))
        assert offset + 512 == viewport / 2
        assert vector[0].get(ns + "translateY") == str(int(offset))
        stroke = float(vector[0][0].get(ns + "strokeWidth"))
        assert (274 * 2 + stroke) * 108 / viewport <= 66
        assert vector[0][1].get(ns + "pathData").startswith("M376 512a136 136")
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
    assert [im.mode for im in ios] == ["RGB"] * 3
    assert [item.get("appearances", []) for item in items[:3]] == [
        [], [{"appearance": "luminosity", "value": "dark"}],
        [{"appearance": "luminosity", "value": "tinted"}]]
    assert ios[0].getpixel((512, 100))[0] > 230
    assert ios[1].getpixel((512, 100))[0] < 60
    composer = folder / "AppIcon.icon"
    variants = json.loads((composer / "icon.json").read_text())["groups"][0]["layers"]
    for index, style in enumerate(icon.MASTERS):
        visible = [layer for layer in variants if layer["opacity-specializations"][index]["value"]]
        assert len(visible) == 1 and visible[0]["name"] == style
        with Image.open(composer / "Assets" / visible[0]["image-name"]) as layer:
            assert layer.tobytes() == ios[index].tobytes()
    assert ios[2].convert("L").convert("RGB").tobytes() == ios[2].tobytes()
    mac = [Image.open(app / f"Mac-{n}@{scale}x.png").copy() for n in icon.MAC for scale in (1, 2)]
    groups = []
    for style in ("light", "dark"):
        windows = folder / f"LumaSync-{style}.ico"
        icon.windows(windows, style)
        with Image.open(windows) as ico:
            assert sorted(ico.ico.sizes()) == [(n, n) for n in icon.WINDOWS]
            frames = [ico.ico.getimage((n, n)).copy() for n in icon.WINDOWS]
        for frame in frames:
            assert frame.getpixel((0, 0))[-1] < 24
            assert frame.getpixel((frame.width // 2, frame.height // 2))[-1] == 255
            assert (frame.getpixel((frame.width // 2, 2))[0] > 150) == (style == "light")
        groups.append(frames)
    mac_dark = [icon.image(frame.width, "dark", mac=True) for frame in mac]
    return ios, mac, mac_dark, *groups


def proof(exports, path):
    ios, mac, mac_dark, light, dark = exports
    canvas = Image.new("RGB", (1536, 900))
    draw = ImageDraw.Draw(canvas)
    for origin, background, ink in [(0, "#ecf1f7", "#182c44"), (450, "#101724", "#eaf2ff")]:
        draw.rectangle((0, origin, canvas.width, origin + 449), fill=background)
        rows = ios, mac_dark if origin else mac, dark if origin else light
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


def check_catalogs(mac, ios):
    # actool can emit a valid ICNS while silently omitting appearance layers.
    def catalog(path):
        return json.loads(subprocess.check_output(["xcrun", "assetutil", "--info", path.resolve()]))

    images = catalog(ios)
    for idiom in ("phone", "pad"):
        names = {item.get("Appearance", "UIAppearanceAny"): item["RenditionName"] for item in images
                 if item.get("AssetType") == "Icon Image" and item.get("Idiom") == idiom
                 and item.get("Name") == "AppIcon" and item.get("PixelWidth") == 1024}
        assert names == {"UIAppearanceAny": "iOS.png", "UIAppearanceDark": "Dark.png",
                         "ISAppearanceTintable": "Tinted.png"}, (idiom, names)
    assets = catalog(mac)
    expected = {"NSAppearanceNameAqua": "light", "NSAppearanceNameDarkAqua": "dark",
                "ISAppearanceTintable": "tinted"}
    for item in assets:
        if item.get("AssetType") != "IconGroup" or item.get("Appearance") not in expected:
            continue
        style = expected.pop(item["Appearance"])
        active = [layer["Name"] for layer in item["Layers"] if layer["LayerOpacity"]]
        assert active == [f"AppIcon_Assets/{style}"], active
    assert not expected, expected


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Artwork checks require Python assertions. Disable Python optimization.")
    if len(sys.argv) == 4 and sys.argv[1] == "--catalogs":
        check_catalogs(Path(sys.argv[2]), Path(sys.argv[3]))
        sys.exit(0)
    if len(sys.argv) != 1:
        raise SystemExit("Usage: python3 tests/artwork.py [--catalogs MAC_ASSETS IOS_ASSETS]")
    with TemporaryDirectory() as folder:
        proof(exports(Path(folder)), ROOT / ".build/visual/icons.png")
