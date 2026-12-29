# SPDX-License-Identifier: Apache-2.0
"""Export the original, text-only LumaSync artwork for each native shell."""
import io
import json
from pathlib import Path
import struct
import sys
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
MASTER = ROOT / "App/web/lumasync.svg"
DRAWABLE = ROOT / "App/android/res/drawable"
# Title bars, taskbars and Start tiles at 100–400% display scaling.
WINDOWS = (16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 128, 256)
MAC = (16, 32, 128, 256, 512)
SVG = "http://www.w3.org/2000/svg"
ET.register_namespace("", SVG)


def layers():
    doc = ET.parse(MASTER).getroot()
    return doc, {node.get("id"): node for node in doc.iter() if node.get("id")}


def image(size, platform):
    # Keep the Android and Linux contract checks free of raster dependencies.
    try:
        import resvg_py
        from PIL import Image
    except ModuleNotFoundError as error:
        raise SystemExit("Install the icon tools with python -m pip install -r scripts/requirements-icons.txt") from error

    doc, ids = layers()
    if platform == "dark":
        doc.remove(ids["tile"])  # iOS supplies the dark material.
    elif platform in ("ios", "tinted"):
        tile = ids["tile"]
        del tile.attrib["clip-path"]
        tile.remove(tile[-1])  # iOS masks the full-bleed image, including iPad.
    else:
        margin = 1 if size == 16 else round(size * (.098 if platform == "mac" else .035))
        if size <= 32:
            # Preserve the optical separation of the blades from the light.
            doc.remove(ids["facets"])
            ids["tile"][-1].set("stroke-width", str(1300 / size))
        size -= 2 * margin
    width = size * (4 if size < 256 else 2)
    raw = resvg_py.svg_to_bytes(svg_string=ET.tostring(doc, encoding="unicode"),
                                width=width, height=width, skip_system_fonts=True)
    icon = Image.open(io.BytesIO(raw)).resize((size, size), Image.Resampling.LANCZOS)
    if platform == "ios":
        return icon.convert("RGB")
    if platform == "dark":
        return icon
    if platform == "tinted":
        return icon.convert("L").convert("RGB")
    canvas = Image.new("RGBA", (size + margin * 2,) * 2)
    canvas.paste(icon, (margin, margin))
    return canvas


def apple(catalog):
    iconset = catalog / "AppIcon.appiconset"
    iconset.mkdir(exist_ok=True, parents=True)
    info = {"info": {"author": "xcode", "version": 1}}
    images = []
    for style, name in (("ios", "iOS.png"), ("dark", "Dark.png"), ("tinted", "Tinted.png")):
        item = {"idiom": "universal", "platform": "ios", "size": "1024x1024", "filename": name}
        if style != "ios":
            item["appearances"] = [{"appearance": "luminosity", "value": style}]
        image(1024, style).save(iconset / name)
        images.append(item)
    for point in MAC:
        for scale in (1, 2):
            name = f"Mac-{point}@{scale}x.png"
            image(point * scale, "mac").save(iconset / name)
            images.append({"idiom": "mac", "size": f"{point}x{point}",
                           "scale": f"{scale}x", "filename": name})
    (catalog / "Contents.json").write_text(json.dumps(info), encoding="utf-8")
    (iconset / "Contents.json").write_text(json.dumps(dict(info, images=images)), encoding="utf-8")


def windows(path):
    # Write individually rasterized frames instead of rescaling a single bitmap.
    directory = bytearray(struct.pack("<HHH", 0, 1, len(WINDOWS)))
    data = bytearray()
    for size in WINDOWS:
        stream = io.BytesIO()
        image(size, "windows").save(stream, "PNG")
        png = stream.getvalue()
        offset = 6 + 16 * len(WINDOWS) + len(data)
        directory.extend(struct.pack("<BBBBHHII", size % 256, size % 256, 0, 0, 1, 32, len(png), offset))
        data.extend(png)
    path.write_bytes(directory + data)


def android():
    """The 72dp launcher aperture sits in a 108dp adaptive layer, without a baked mask."""
    _, ids = layers()
    artwork = list(ids["glyph"]) + list(ids["facets"])
    silhouette = "".join(path.get("d") for path in ids["glyph"])
    for name, viewport, dp in (("mark", 1560, 108), ("mark_mono", 1560, 108), ("ic_stat_lumasync", 800, 24)):
        inset = (viewport - 1000) // 2
        lines = [
            "<!-- Generated from App/web/lumasync.svg by scripts/icon.py. -->",
            '<vector xmlns:android="http://schemas.android.com/apk/res/android"',
            '    xmlns:aapt="http://schemas.android.com/aapt"',
            f'    android:width="{dp}dp" android:height="{dp}dp"',
            f'    android:viewportWidth="{viewport}" android:viewportHeight="{viewport}">',
            f'    <group android:translateX="{inset}" android:translateY="{inset}">',
        ]
        if name != "mark":
            lines.append(f'        <path android:fillColor="#FFFFFF" android:pathData="{silhouette}"/>')
        else:
            for path in artwork:
                gradient = ids[path.get("fill")[5:-1]]
                x1, y1, x2, y2 = (gradient.attrib[key] for key in ("x1", "y1", "x2", "y2"))
                lines.extend([
                    f'        <path android:pathData="{path.get("d")}">',
                    '            <aapt:attr name="android:fillColor">',
                    f'                <gradient android:startX="{x1}" android:startY="{y1}"',
                    f'                    android:endX="{x2}" android:endY="{y2}">',
                ])
                for stop in gradient:
                    alpha = round(255 * float(stop.get("stop-opacity", "1")))
                    color = f'#{alpha:02x}' + stop.attrib["stop-color"][1:]
                    offset = stop.get("offset", "0")
                    lines.append(f'                    <item android:offset="{offset}" android:color="{color}"/>')
                lines.extend(["                </gradient>", "            </aapt:attr>", "        </path>"])
        lines.extend(["    </group>", "</vector>", ""])
        yield DRAWABLE / f"{name}.xml", "\n".join(lines)


def check_android():
    for path, expected in android():
        if path.read_text(encoding="utf-8") != expected:
            raise SystemExit(f"Stale {path.name}. Run python3 scripts/icon.py --android")


if __name__ == "__main__":
    if sys.argv[1:] == ["--android"]:
        for destination, xml in android():
            destination.write_text(xml, encoding="utf-8")
    elif sys.argv[1:] == ["--check"]:
        check_android()
    elif not sys.argv[1:]:
        apple(ROOT / "App/apple/Generated/Assets.xcassets")
    else:
        raise SystemExit("Usage: python3 scripts/icon.py [--android | --check]")
